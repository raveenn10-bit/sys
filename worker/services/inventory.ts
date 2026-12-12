import type { D1DatabaseLike } from '../types';
import { generateId, mulQtyPriceCents } from './money';

export interface FifoAllocation {
  batchId: string | null;
  qtyMilli: number;
  unitCostCents: number;
  totalCostCents: number;
}

/**
 * Ensures a branch_inventory row exists for (branchId, productId, variantId).
 */
export async function ensureBranchInventoryRow(
  db: D1DatabaseLike,
  branchId: string,
  productId: string,
  variantId: string | null = null
): Promise<string> {
  const existing = await db
    .prepare(
      `SELECT id FROM branch_inventory
       WHERE branch_id = ? AND product_id = ? AND (variant_id IS ? OR variant_id = ?)`
    )
    .bind(branchId, productId, variantId, variantId)
    .first<{ id: string }>();

  if (existing) return existing.id;
  const id = generateId('binv');
  await db
    .prepare(
      `INSERT INTO branch_inventory (id, branch_id, product_id, variant_id, on_hand_milli, opened_bulk_milli, reserved_milli, in_transit_milli)
       VALUES (?, ?, ?, ?, 0, 0, 0, 0)`
    )
    .bind(id, branchId, productId, variantId)
    .run();
  return id;
}

/**
 * Atomically deducts stock from branch_inventory using conditional UPDATE
 * (`WHERE on_hand_milli >= ?`) to prevent negative stock and concurrent overselling,
 * and allocates exact FIFO batch costs.
 */
export async function deductStockWithFifo(
  db: D1DatabaseLike,
  params: {
    branchId: string;
    productId: string;
    variantId?: string | null;
    qtyBaseMilli: number;
    movementType: 'SALE' | 'TRANSFER_OUT' | 'PURCHASE_RETURN' | 'ADJUSTMENT_OUT' | 'DAMAGE' | 'WASTAGE';
    referenceType: string;
    referenceId: string;
    notes?: string;
    userId: string;
  }
): Promise<{ totalCogsCents: number; avgUnitCostCents: number; allocations: FifoAllocation[] }> {
  const variantId = params.variantId ?? null;
  if (params.qtyBaseMilli <= 0) {
    throw new Error('Deduction quantity must be greater than zero');
  }

  // Atomic conditional guard prevents negative stock under concurrency
  const updateRes = await db
    .prepare(
      `UPDATE branch_inventory
       SET on_hand_milli = on_hand_milli - ?,
           updated_at = datetime('now')
       WHERE branch_id = ? AND product_id = ? AND (variant_id IS ? OR variant_id = ?)
         AND on_hand_milli >= ?`
    )
    .bind(params.qtyBaseMilli, params.branchId, params.productId, variantId, variantId, params.qtyBaseMilli)
    .run();

  if (updateRes.meta.changes === 0) {
    const current = await db
      .prepare(
        `SELECT on_hand_milli FROM branch_inventory
         WHERE branch_id = ? AND product_id = ? AND (variant_id IS ? OR variant_id = ?)`
      )
      .bind(params.branchId, params.productId, variantId, variantId)
      .first<{ on_hand_milli: number }>();
    const available = current ? current.on_hand_milli / 1000 : 0;
    const requested = params.qtyBaseMilli / 1000;
    throw new Error(`INSUFFICIENT_STOCK: Requested ${requested}, but only ${available} available in branch`);
  }

  // Allocate from oldest FIFO batches with remaining_qty_milli > 0
  const batchesRes = await db
    .prepare(
      `SELECT id, unit_cost_cents, remaining_qty_milli
       FROM inventory_batches
       WHERE branch_id = ? AND product_id = ? AND (variant_id IS ? OR variant_id = ?)
         AND remaining_qty_milli > 0
       ORDER BY received_at ASC, id ASC`
    )
    .bind(params.branchId, params.productId, variantId, variantId)
    .all<{ id: string; unit_cost_cents: number; remaining_qty_milli: number }>();

  let remainingToAllocate = params.qtyBaseMilli;
  let totalCogsCents = 0;
  const allocations: FifoAllocation[] = [];

  for (const batch of batchesRes.results) {
    if (remainingToAllocate <= 0) break;
    const takeMilli = Math.min(remainingToAllocate, batch.remaining_qty_milli);
    const batchCostCents = mulQtyPriceCents(takeMilli, batch.unit_cost_cents);

    await db
      .prepare(`UPDATE inventory_batches SET remaining_qty_milli = remaining_qty_milli - ? WHERE id = ?`)
      .bind(takeMilli, batch.id)
      .run();

    await db
      .prepare(
        `INSERT INTO stock_movements (
          id, branch_id, product_id, variant_id, batch_id, movement_type,
          qty_delta_milli, unit_cost_cents, total_cost_cents, reference_type, reference_id, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        generateId('smv'),
        params.branchId,
        params.productId,
        variantId,
        batch.id,
        params.movementType,
        -takeMilli,
        batch.unit_cost_cents,
        batchCostCents,
        params.referenceType,
        params.referenceId,
        params.notes ?? null,
        params.userId
      )
      .run();

    allocations.push({
      batchId: batch.id,
      qtyMilli: takeMilli,
      unitCostCents: batch.unit_cost_cents,
      totalCostCents: batchCostCents,
    });
    totalCogsCents += batchCostCents;
    remainingToAllocate -= takeMilli;
  }

  // Fallback if stock existed without explicit batch rows (use product default_cost_cents)
  if (remainingToAllocate > 0) {
    const prod = await db
      .prepare(`SELECT default_cost_cents FROM products WHERE id = ?`)
      .bind(params.productId)
      .first<{ default_cost_cents: number }>();
    const fallbackUnitCost = prod?.default_cost_cents ?? 0;
    const fallbackCost = mulQtyPriceCents(remainingToAllocate, fallbackUnitCost);

    await db
      .prepare(
        `INSERT INTO stock_movements (
          id, branch_id, product_id, variant_id, batch_id, movement_type,
          qty_delta_milli, unit_cost_cents, total_cost_cents, reference_type, reference_id, notes, created_by
        ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        generateId('smv'),
        params.branchId,
        params.productId,
        variantId,
        params.movementType,
        -remainingToAllocate,
        fallbackUnitCost,
        fallbackCost,
        params.referenceType,
        params.referenceId,
        params.notes ?? null,
        params.userId
      )
      .run();

    allocations.push({
      batchId: null,
      qtyMilli: remainingToAllocate,
      unitCostCents: fallbackUnitCost,
      totalCostCents: fallbackCost,
    });
    totalCogsCents += fallbackCost;
  }

  const avgUnitCostCents =
    params.qtyBaseMilli > 0 ? Math.round((totalCogsCents * 1000) / params.qtyBaseMilli) : 0;

  return { totalCogsCents, avgUnitCostCents, allocations };
}

/**
 * Adds stock to branch_inventory and creates a preserved-cost FIFO batch.
 */
export async function addStockBatch(
  db: D1DatabaseLike,
  params: {
    branchId: string;
    productId: string;
    variantId?: string | null;
    qtyBaseMilli: number;
    unitCostCents: number;
    batchNumber: string;
    supplierId?: string | null;
    purchaseInvoiceId?: string | null;
    expiryDate?: string | null;
    movementType: 'OPENING' | 'PURCHASE' | 'SALE_RETURN' | 'TRANSFER_IN' | 'ADJUSTMENT_IN';
    referenceType: string;
    referenceId: string;
    notes?: string;
    userId: string;
  }
): Promise<string> {
  const variantId = params.variantId ?? null;
  if (params.qtyBaseMilli <= 0) {
    throw new Error('Addition quantity must be greater than zero');
  }

  await ensureBranchInventoryRow(db, params.branchId, params.productId, variantId);

  const batchId = generateId('bat');
  const totalCostCents = mulQtyPriceCents(params.qtyBaseMilli, params.unitCostCents);

  await db
    .prepare(
      `UPDATE branch_inventory
       SET on_hand_milli = on_hand_milli + ?,
           updated_at = datetime('now')
       WHERE branch_id = ? AND product_id = ? AND (variant_id IS ? OR variant_id = ?)`
    )
    .bind(params.qtyBaseMilli, params.branchId, params.productId, variantId, variantId)
    .run();

  await db
    .prepare(
      `INSERT INTO inventory_batches (
        id, branch_id, product_id, variant_id, batch_number, supplier_id, purchase_invoice_id,
        unit_cost_cents, initial_qty_milli, remaining_qty_milli, expiry_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      batchId,
      params.branchId,
      params.productId,
      variantId,
      params.batchNumber,
      params.supplierId ?? null,
      params.purchaseInvoiceId ?? null,
      params.unitCostCents,
      params.qtyBaseMilli,
      params.qtyBaseMilli,
      params.expiryDate ?? null
    )
    .run();

  await db
    .prepare(
      `INSERT INTO stock_movements (
        id, branch_id, product_id, variant_id, batch_id, movement_type,
        qty_delta_milli, unit_cost_cents, total_cost_cents, reference_type, reference_id, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('smv'),
      params.branchId,
      params.productId,
      variantId,
      batchId,
      params.movementType,
      params.qtyBaseMilli,
      params.unitCostCents,
      totalCostCents,
      params.referenceType,
      params.referenceId,
      params.notes ?? null,
      params.userId
    )
    .run();

  return batchId;
}
