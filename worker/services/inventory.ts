import type { D1DatabaseLike, D1PreparedStatementLike } from '../types';
import { generateId, mulQtyPriceCents } from './money';

/**
 * Stock engine. Every change is planned as a small, FIXED number of statements (rows travel as one
 * JSON parameter) that the caller commits with db.batch() together with its own rows. So a bill,
 * transfer or import is saved completely or not at all, and never runs into the D1 per-request query limit.
 * CHECK (… >= 0) on branch_inventory / inventory_batches aborts the whole batch if another till sold
 * the same stock in the meantime; withStockRetry() then re-plans from fresh numbers.
 */
export interface StockOutLine {
  productId: string;
  variantId?: string | null;
  qtyBaseMilli: number;
}
export interface StockInLine extends StockOutLine {
  unitCostCents: number;
  batchNumber: string;
  supplierId?: string | null;
  purchaseInvoiceId?: string | null;
  expiryDate?: string | null;
}
interface Meta<T extends string> {
  movementType: T;
  referenceType: string;
  referenceId: string;
  notes?: string | null;
  userId: string;
}
type OutType = 'SALE' | 'TRANSFER_OUT' | 'PURCHASE_RETURN' | 'ADJUSTMENT_OUT' | 'DAMAGE' | 'WASTAGE' | 'STOCK_COUNT';
type InType = 'OPENING' | 'PURCHASE' | 'SALE_RETURN' | 'TRANSFER_IN' | 'ADJUSTMENT_IN' | 'STOCK_COUNT';

const keyOf = (productId: unknown, variantId: unknown) => `${productId}|${variantId ?? ''}`;

export class StockError extends Error {}

export function isConstraintError(err: unknown, kind: 'CHECK' | 'UNIQUE' | 'FOREIGN KEY'): boolean {
  return String(err instanceof Error ? err.message : err).toUpperCase().includes(`${kind} CONSTRAINT`);
}

export async function withStockRetry<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts || !isConstraintError(err, 'CHECK')) throw err;
    }
  }
}

function movementsStmt(db: D1DatabaseLike, branchId: string, rows: unknown[], meta: Meta<string>): D1PreparedStatementLike {
  return db
    .prepare(
      `INSERT INTO stock_movements (id, branch_id, product_id, variant_id, batch_id, movement_type,
         qty_delta_milli, unit_cost_cents, total_cost_cents, reference_type, reference_id, notes, created_by)
       SELECT json_extract(j.value,'$.id'), ?2, json_extract(j.value,'$.p'), json_extract(j.value,'$.v'), json_extract(j.value,'$.b'), ?3,
         json_extract(j.value,'$.q'), json_extract(j.value,'$.u'), json_extract(j.value,'$.t'), ?4, ?5, ?6, ?7
       FROM json_each(?1) j`
    )
    .bind(JSON.stringify(rows), branchId, meta.movementType, meta.referenceType, meta.referenceId, meta.notes ?? null, meta.userId);
}

/** Plans a FIFO deduction for several lines. Throws StockError when there is not enough stock. */
export async function planStockOut(
  db: D1DatabaseLike,
  branchId: string,
  lines: StockOutLine[],
  meta: Meta<OutType>
): Promise<{ statements: D1PreparedStatementLike[]; costs: Array<{ totalCogsCents: number; avgUnitCostCents: number }> }> {
  if (lines.some((l) => l.qtyBaseMilli <= 0)) throw new StockError('Deduction quantity must be greater than zero');
  const ids = JSON.stringify([...new Set(lines.map((l) => l.productId))]);
  const [inv, bat, prods] = await Promise.all([
    db
      .prepare(`SELECT id, product_id, variant_id, on_hand_milli FROM branch_inventory WHERE branch_id = ? AND product_id IN (SELECT value FROM json_each(?))`)
      .bind(branchId, ids)
      .all<{ id: string; product_id: string; variant_id: string | null; on_hand_milli: number }>(),
    db
      .prepare(
        `SELECT id, product_id, variant_id, unit_cost_cents, remaining_qty_milli FROM inventory_batches
         WHERE branch_id = ? AND product_id IN (SELECT value FROM json_each(?)) AND remaining_qty_milli > 0
         ORDER BY received_at ASC, rowid ASC`
      )
      .bind(branchId, ids)
      .all<{ id: string; product_id: string; variant_id: string | null; unit_cost_cents: number; remaining_qty_milli: number }>(),
    db
      .prepare(`SELECT id, name, default_cost_cents FROM products WHERE id IN (SELECT value FROM json_each(?))`)
      .bind(ids)
      .all<{ id: string; name: string; default_cost_cents: number }>(),
  ]);

  const product = new Map(prods.results.map((p) => [p.id, p]));
  const stock = new Map(inv.results.map((r) => [keyOf(r.product_id, r.variant_id), { id: r.id, left: Number(r.on_hand_milli), used: 0 }]));
  const batches = bat.results.map((b) => ({ ...b, left: Number(b.remaining_qty_milli), used: 0 }));
  const moves: unknown[] = [];
  const costs: Array<{ totalCogsCents: number; avgUnitCostCents: number }> = [];

  for (const line of lines) {
    const key = keyOf(line.productId, line.variantId);
    const row = stock.get(key);
    if (!row || row.left < line.qtyBaseMilli) {
      throw new StockError(
        `INSUFFICIENT_STOCK: ${product.get(line.productId)?.name ?? line.productId} — requested ${line.qtyBaseMilli / 1000}, only ${(row?.left ?? 0) / 1000} available in branch`
      );
    }
    row.left -= line.qtyBaseMilli;
    row.used += line.qtyBaseMilli;

    let remaining = line.qtyBaseMilli;
    let cogs = 0;
    const move = (batchId: string | null, qty: number, unitCost: number) => {
      const total = mulQtyPriceCents(qty, unitCost);
      cogs += total;
      moves.push({ id: generateId('smv'), p: line.productId, v: line.variantId ?? null, b: batchId, q: -qty, u: unitCost, t: total });
    };
    for (const b of batches) {
      if (remaining <= 0) break;
      if (b.left <= 0 || keyOf(b.product_id, b.variant_id) !== key) continue;
      const take = Math.min(remaining, b.left);
      b.left -= take;
      b.used += take;
      remaining -= take;
      move(b.id, take, Number(b.unit_cost_cents));
    }
    // Stock that has no batch row falls back to the product's default cost
    if (remaining > 0) move(null, remaining, Number(product.get(line.productId)?.default_cost_cents ?? 0));
    costs.push({ totalCogsCents: cogs, avgUnitCostCents: Math.round((cogs * 1000) / line.qtyBaseMilli) });
  }

  const invRows = JSON.stringify([...stock.values()].filter((s) => s.used > 0).map((s) => ({ id: s.id, q: s.used })));
  const batRows = JSON.stringify(batches.filter((b) => b.used > 0).map((b) => ({ id: b.id, q: b.used })));
  const used = (table: string) =>
    `(SELECT json_extract(j.value,'$.q') FROM json_each(?1) j WHERE json_extract(j.value,'$.id') = ${table}.id)`;
  const inList = `id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`;

  return {
    costs,
    statements: [
      db
        .prepare(
          `UPDATE branch_inventory SET on_hand_milli = on_hand_milli - ${used('branch_inventory')},
             opened_bulk_milli = MAX(0, MIN(opened_bulk_milli, on_hand_milli - ${used('branch_inventory')})),
             updated_at = datetime('now') WHERE ${inList}`
        )
        .bind(invRows),
      db.prepare(`UPDATE inventory_batches SET remaining_qty_milli = remaining_qty_milli - ${used('inventory_batches')} WHERE ${inList}`).bind(batRows),
      movementsStmt(db, branchId, moves, meta),
    ],
  };
}

/** Plans stock additions (one cost-preserving FIFO batch per line). */
export function planStockIn(db: D1DatabaseLike, branchId: string, lines: StockInLine[], meta: Meta<InType>): D1PreparedStatementLike[] {
  if (lines.some((l) => l.qtyBaseMilli <= 0)) throw new StockError('Addition quantity must be greater than zero');
  const totals = new Map<string, { id: string; p: string; v: string | null; q: number }>();
  const rows = lines.map((l) => {
    const key = keyOf(l.productId, l.variantId);
    const t = totals.get(key) ?? { id: generateId('binv'), p: l.productId, v: l.variantId ?? null, q: 0 };
    t.q += l.qtyBaseMilli;
    totals.set(key, t);
    return {
      id: generateId('smv'), b: generateId('bat'), p: l.productId, v: l.variantId ?? null, q: l.qtyBaseMilli, u: l.unitCostCents,
      t: mulQtyPriceCents(l.qtyBaseMilli, l.unitCostCents), n: l.batchNumber, s: l.supplierId ?? null, i: l.purchaseInvoiceId ?? null, e: l.expiryDate ?? null,
    };
  });
  const totalsJson = JSON.stringify([...totals.values()]);
  const match = `json_extract(j.value,'$.p') = branch_inventory.product_id AND json_extract(j.value,'$.v') IS branch_inventory.variant_id`;
  return [
    ensureInventoryRowsStmt(db, branchId, [...totals.values()]),
    db
      .prepare(
        `UPDATE branch_inventory SET on_hand_milli = on_hand_milli + (SELECT json_extract(j.value,'$.q') FROM json_each(?1) j WHERE ${match}),
           updated_at = datetime('now')
         WHERE branch_id = ?2 AND product_id IN (SELECT json_extract(value,'$.p') FROM json_each(?1)) AND EXISTS (SELECT 1 FROM json_each(?1) j WHERE ${match})`
      )
      .bind(totalsJson, branchId),
    db
      .prepare(
        `INSERT INTO inventory_batches (id, branch_id, product_id, variant_id, batch_number, supplier_id, purchase_invoice_id,
           unit_cost_cents, initial_qty_milli, remaining_qty_milli, expiry_date)
         SELECT json_extract(j.value,'$.b'), ?2, json_extract(j.value,'$.p'), json_extract(j.value,'$.v'), json_extract(j.value,'$.n'),
           json_extract(j.value,'$.s'), json_extract(j.value,'$.i'), json_extract(j.value,'$.u'), json_extract(j.value,'$.q'), json_extract(j.value,'$.q'),
           json_extract(j.value,'$.e') FROM json_each(?1) j`
      )
      .bind(JSON.stringify(rows), branchId),
    movementsStmt(db, branchId, rows, meta),
  ];
}

export function ensureInventoryRowsStmt(db: D1DatabaseLike, branchId: string, rows: Array<{ id: string; p: string; v: string | null }>): D1PreparedStatementLike {
  return db
    .prepare(
      `INSERT INTO branch_inventory (id, branch_id, product_id, variant_id, on_hand_milli)
       SELECT json_extract(j.value,'$.id'), ?2, json_extract(j.value,'$.p'), json_extract(j.value,'$.v'), 0 FROM json_each(?1) j
       WHERE NOT EXISTS (SELECT 1 FROM branch_inventory b WHERE b.branch_id = ?2 AND b.product_id = json_extract(j.value,'$.p')
         AND b.variant_id IS json_extract(j.value,'$.v'))`
    )
    .bind(JSON.stringify(rows), branchId);
}
