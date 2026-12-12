import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { addStockBatch, deductStockWithFifo, ensureBranchInventoryRow } from '../services/inventory';
import { generateId } from '../services/money';

export const transferRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
transferRoutes.use('*', requireAuth);

transferRoutes.get('/', requirePermission('transfers', 'view'), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);
  const ph = scoped.branchIds.map(() => '?').join(',');

  const transfers = await c.env.DB.prepare(
    `SELECT st.*, sb.name AS source_branch_name, db.name AS destination_branch_name, u.full_name AS requested_by_name
     FROM stock_transfers st
     JOIN branches sb ON sb.id = st.source_branch_id
     JOIN branches db ON db.id = st.destination_branch_id
     LEFT JOIN users u ON u.id = st.requested_by
     WHERE st.source_branch_id IN (${ph}) OR st.destination_branch_id IN (${ph})
     ORDER BY st.created_at DESC LIMIT 100`
  )
    .bind(...scoped.branchIds, ...scoped.branchIds)
    .all<Record<string, unknown>>();

  const items = await c.env.DB.prepare(
    `SELECT sti.*, p.name AS product_name, p.sku, u.code AS base_unit_code
     FROM stock_transfer_items sti
     JOIN products p ON p.id = sti.product_id
     JOIN units u ON u.id = p.base_unit_id`
  ).all<Record<string, unknown>>();

  const byTransfer = new Map<string, Record<string, unknown>[]>();
  for (const it of items.results) {
    const tid = String(it.transfer_id);
    const arr = byTransfer.get(tid) ?? [];
    arr.push(it);
    byTransfer.set(tid, arr);
  }

  return c.json({
    transfers: transfers.results.map((t) => ({
      ...t,
      items: byTransfer.get(String(t.id)) ?? [],
    })),
  });
});

transferRoutes.post('/', requirePermission('transfers', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      source_branch_id: z.string().min(1),
      destination_branch_id: z.string().min(1),
      notes: z.string().optional(),
      idempotency_key: z.string().optional(),
      items: z
        .array(
          z.object({
            product_id: z.string().min(1),
            requested_qty_milli: z.number().int().positive(),
          })
        )
        .min(1),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid transfer request' }, 400);

  const d = parsed.data;
  if (d.source_branch_id === d.destination_branch_id) {
    return c.json({ error: 'Source and destination branches must be different' }, 400);
  }
  const check = assertBranchAccess(user, d.source_branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  if (d.idempotency_key) {
    const dup = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE idempotency_key = ?`)
      .bind(d.idempotency_key)
      .first();
    if (dup) return c.json({ transfer: dup, idempotent_replay: true }, 200);
  }

  const id = generateId('trf');
  const transferNumber = `TRF-${new Date().getFullYear()}-${Date.now().toString().slice(-5)}`;
  await c.env.DB.prepare(
    `INSERT INTO stock_transfers (id, transfer_number, source_branch_id, destination_branch_id, status, notes, idempotency_key, requested_by)
     VALUES (?, ?, ?, ?, 'REQUESTED', ?, ?, ?)`
  )
    .bind(id, transferNumber, d.source_branch_id, d.destination_branch_id, d.notes ?? null, d.idempotency_key ?? null, user.id)
    .run();

  for (const item of d.items) {
    await c.env.DB.prepare(
      `INSERT INTO stock_transfer_items (id, transfer_id, product_id, requested_qty_milli) VALUES (?, ?, ?, ?)`
    )
      .bind(generateId('trfi'), id, item.product_id, item.requested_qty_milli)
      .run();
  }

  const created = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE id = ?`).bind(id).first();
  return c.json({ transfer: created }, 201);
});

transferRoutes.post('/:id/approve', requirePermission('transfers', 'approve'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') || '';
  const upd = await c.env.DB.prepare(
    `UPDATE stock_transfers SET status = 'APPROVED', approved_by = ?, updated_at = datetime('now')
     WHERE id = ? AND status IN ('DRAFT', 'REQUESTED')`
  )
    .bind(user.id, id)
    .run();
  if (upd.meta.changes === 0) return c.json({ error: 'Transfer cannot be approved from current status' }, 409);
  return c.json({ success: true, status: 'APPROVED' });
});

// Dispatch: Deducts source stock atomically via FIFO, preserves batch cost, and increments destination in_transit_milli
transferRoutes.post('/:id/dispatch', requirePermission('transfers', 'approve'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') || '';

  const trf = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
  if (!trf) return c.json({ error: 'Transfer not found' }, 404);
  if (trf.status !== 'APPROVED') {
    return c.json({ error: `Transfer must be APPROVED before dispatch (current: ${trf.status})` }, 409);
  }

  const check = assertBranchAccess(user, String(trf.source_branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);

  const items = await c.env.DB.prepare(`SELECT * FROM stock_transfer_items WHERE transfer_id = ?`)
    .bind(id)
    .all<Record<string, unknown>>();

  for (const item of items.results) {
    const qty = Number(item.requested_qty_milli);
    const fifo = await deductStockWithFifo(c.env.DB, {
      branchId: String(trf.source_branch_id),
      productId: String(item.product_id),
      qtyBaseMilli: qty,
      movementType: 'TRANSFER_OUT',
      referenceType: 'STOCK_TRANSFER',
      referenceId: id,
      notes: `Dispatched ${trf.transfer_number}`,
      userId: user.id,
    });

    await c.env.DB.prepare(
      `UPDATE stock_transfer_items SET dispatched_qty_milli = ?, preserved_unit_cost_cents = ? WHERE id = ?`
    )
      .bind(qty, fifo.avgUnitCostCents, item.id)
      .run();

    // Track in-transit stock at destination branch without adding to available on_hand yet
    await ensureBranchInventoryRow(c.env.DB, String(trf.destination_branch_id), String(item.product_id));
    await c.env.DB.prepare(
      `UPDATE branch_inventory SET in_transit_milli = in_transit_milli + ?, updated_at = datetime('now')
       WHERE branch_id = ? AND product_id = ?`
    )
      .bind(qty, trf.destination_branch_id, item.product_id)
      .run();
  }

  await c.env.DB.prepare(
    `UPDATE stock_transfers SET status = 'IN_TRANSIT', dispatched_by = ?, dispatched_at = datetime('now'), updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(user.id, id)
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: String(trf.source_branch_id),
    userId: user.id,
    action: 'DISPATCH_TRANSFER',
    entityType: 'STOCK_TRANSFER',
    entityId: id,
  });

  return c.json({ success: true, status: 'IN_TRANSIT' });
});

// Receive (Supports Partial Receiving & Damaged Goods During Transfer, prevents duplicate receiving)
transferRoutes.post('/:id/receive', requirePermission('transfers', 'edit'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') || '';
  const body = z
    .object({
      items: z
        .array(
          z.object({
            transfer_item_id: z.string().min(1),
            received_qty_milli: z.number().int().min(0),
            damaged_qty_milli: z.number().int().min(0).default(0),
            discrepancy_notes: z.string().optional(),
          })
        )
        .min(1),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid receive payload' }, 400);

  const trf = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE id = ?`)
    .bind(id)
    .first<Record<string, unknown>>();
  if (!trf) return c.json({ error: 'Transfer not found' }, 404);
  if (!['IN_TRANSIT', 'DISPATCHED', 'PARTIALLY_RECEIVED'].includes(String(trf.status))) {
    return c.json({ error: `Cannot receive transfer in status ${trf.status}` }, 409);
  }

  const check = assertBranchAccess(user, String(trf.destination_branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);

  for (const r of body.data.items) {
    const item = await c.env.DB.prepare(`SELECT * FROM stock_transfer_items WHERE id = ? AND transfer_id = ?`)
      .bind(r.transfer_item_id, id)
      .first<Record<string, unknown>>();
    if (!item) return c.json({ error: 'Transfer item not found' }, 404);

    const alreadyProcessed = Number(item.received_qty_milli) + Number(item.damaged_qty_milli);
    const dispatched = Number(item.dispatched_qty_milli);
    const deltaTotal = r.received_qty_milli + r.damaged_qty_milli;
    if (alreadyProcessed + deltaTotal > dispatched) {
      return c.json({ error: 'Received + damaged quantity exceeds dispatched quantity (duplicate receive blocked)' }, 409);
    }

    if (r.received_qty_milli > 0) {
      await addStockBatch(c.env.DB, {
        branchId: String(trf.destination_branch_id),
        productId: String(item.product_id),
        qtyBaseMilli: r.received_qty_milli,
        unitCostCents: Number(item.preserved_unit_cost_cents),
        batchNumber: `TRF-${trf.transfer_number}`,
        movementType: 'TRANSFER_IN',
        referenceType: 'STOCK_TRANSFER',
        referenceId: id,
        notes: `Received from transfer ${trf.transfer_number} (batch cost preserved)`,
        userId: user.id,
      });
    }

    // Reduce in-transit balance
    if (deltaTotal > 0) {
      await c.env.DB.prepare(
        `UPDATE branch_inventory SET in_transit_milli = MAX(0, in_transit_milli - ?), updated_at = datetime('now')
         WHERE branch_id = ? AND product_id = ?`
      )
        .bind(deltaTotal, trf.destination_branch_id, item.product_id)
        .run();
    }

    await c.env.DB.prepare(
      `UPDATE stock_transfer_items
       SET received_qty_milli = received_qty_milli + ?,
           damaged_qty_milli = damaged_qty_milli + ?,
           discrepancy_notes = COALESCE(?, discrepancy_notes)
       WHERE id = ?`
    )
      .bind(r.received_qty_milli, r.damaged_qty_milli, r.discrepancy_notes ?? null, item.id)
      .run();
  }

  // Determine whether all items are fully accounted for
  const updatedItems = await c.env.DB.prepare(`SELECT * FROM stock_transfer_items WHERE transfer_id = ?`)
    .bind(id)
    .all<{ dispatched_qty_milli: number; received_qty_milli: number; damaged_qty_milli: number }>();

  const allComplete = updatedItems.results.every(
    (it) => it.received_qty_milli + it.damaged_qty_milli >= it.dispatched_qty_milli
  );
  const nextStatus = allComplete ? 'RECEIVED' : 'PARTIALLY_RECEIVED';

  await c.env.DB.prepare(
    `UPDATE stock_transfers SET status = ?, received_by = ?, received_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
  )
    .bind(nextStatus, user.id, id)
    .run();

  return c.json({ success: true, status: nextStatus });
});
