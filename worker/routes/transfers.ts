import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { StockError, ensureInventoryRowsStmt, isConstraintError, planStockIn, planStockOut, withStockRetry } from '../services/inventory';
import { docNumber, generateId } from '../services/money';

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
     JOIN units u ON u.id = p.base_unit_id WHERE sti.transfer_id IN (SELECT value FROM json_each(?))`
  ).bind(JSON.stringify(transfers.results.map((t) => t.id))).all<Record<string, unknown>>();

  if (!user.can_view_cost_and_profit) for (const it of items.results) delete it.preserved_unit_cost_cents;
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
        .min(1)
        .max(25),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid transfer request' }, 400);

  const d = parsed.data;
  if (d.source_branch_id === d.destination_branch_id) {
    return c.json({ error: 'Source and destination branches must be different' }, 400);
  }
  // Either side may ask for stock; only the source branch can approve and send it
  const check = assertBranchAccess(user, d.source_branch_id);
  if (!check.ok && !assertBranchAccess(user, d.destination_branch_id).ok) return c.json({ error: check.message }, 403);

  if (d.idempotency_key) {
    const dup = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE idempotency_key = ?`)
      .bind(d.idempotency_key)
      .first();
    if (dup) return c.json({ transfer: dup, idempotent_replay: true }, 200);
  }

  const id = generateId('trf');
  const db = c.env.DB;
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO stock_transfers (id, transfer_number, source_branch_id, destination_branch_id, status, notes, idempotency_key, requested_by) VALUES (?, ?, ?, ?, 'REQUESTED', ?, ?, ?)`
        )
        .bind(id, docNumber('TRF'), d.source_branch_id, d.destination_branch_id, d.notes ?? null, d.idempotency_key ?? null, user.id),
      ...d.items.map((item) =>
        db.prepare(`INSERT INTO stock_transfer_items (id, transfer_id, product_id, requested_qty_milli) VALUES (?, ?, ?, ?)`).bind(generateId('trfi'), id, item.product_id, item.requested_qty_milli)
      ),
      auditStatement(db, { businessId: user.business_id, branchId: d.source_branch_id, userId: user.id, action: 'REQUEST_TRANSFER', entityType: 'STOCK_TRANSFER', entityId: id }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'FOREIGN KEY')) return c.json({ error: 'Unknown branch or product' }, 400);
    throw err;
  }

  const created = await c.env.DB.prepare(`SELECT * FROM stock_transfers WHERE id = ?`).bind(id).first();
  return c.json({ transfer: created }, 201);
});

// Approve or cancel, before anything has left the source branch
for (const [path, next, from] of [['approve', 'APPROVED', ['DRAFT', 'REQUESTED']], ['cancel', 'CANCELLED', ['DRAFT', 'REQUESTED', 'APPROVED']]] as const) {
  transferRoutes.post(`/:id/${path}`, requirePermission('transfers', 'approve'), async (c) => {
    const user = c.get('user');
    const id = c.req.param('id') || '';
    const trf = await c.env.DB.prepare(`SELECT source_branch_id FROM stock_transfers WHERE id = ?`).bind(id).first<{ source_branch_id: string }>();
    if (!trf) return c.json({ error: 'Transfer not found' }, 404);
    const check = assertBranchAccess(user, trf.source_branch_id);
    if (!check.ok) return c.json({ error: check.message }, 403);
    const upd = await c.env.DB.prepare(
      `UPDATE stock_transfers SET status = ?1, approved_by = ?2, updated_at = datetime('now') WHERE id = ?3 AND status IN (SELECT value FROM json_each(?4))`
    )
      .bind(next, user.id, id, JSON.stringify(from))
      .run();
    if (upd.meta.changes === 0) return c.json({ error: `Transfer cannot be ${next.toLowerCase()} from its current status` }, 409);
    await recordAuditLog(c.env.DB, { businessId: user.business_id, branchId: trf.source_branch_id, userId: user.id, action: `${next}_TRANSFER`, entityType: 'STOCK_TRANSFER', entityId: id });
    return c.json({ success: true, status: next });
  });
}

const x = (k: string) => `json_extract(j.value,'$.${k}')`;

// Dispatch: takes the stock out of the source branch (FIFO) and shows it as in transit at the destination, all or nothing
transferRoutes.post('/:id/dispatch', requirePermission('transfers', 'approve'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const id = c.req.param('id') || '';
  try {
    const result = await withStockRetry(async () => {
      const trf = await db.prepare(`SELECT * FROM stock_transfers WHERE id = ?`).bind(id).first<Record<string, unknown>>();
      if (!trf) return { status: 404 as const, body: { error: 'Transfer not found' } };
      const check = assertBranchAccess(user, String(trf.source_branch_id));
      if (!check.ok) return { status: 403 as const, body: { error: check.message } };
      if (trf.status !== 'APPROVED') return { status: 409 as const, body: { error: `Transfer must be APPROVED before dispatch (current: ${trf.status})` } };

      const items = await db.prepare(`SELECT id, product_id, requested_qty_milli FROM stock_transfer_items WHERE transfer_id = ? ORDER BY rowid`).bind(id).all<{ id: string; product_id: string; requested_qty_milli: number }>();
      const stock = await planStockOut(
        db,
        String(trf.source_branch_id),
        items.results.map((i) => ({ productId: i.product_id, qtyBaseMilli: Number(i.requested_qty_milli) })),
        { movementType: 'TRANSFER_OUT', referenceType: 'STOCK_TRANSFER', referenceId: id, notes: `Dispatched ${trf.transfer_number}`, userId: user.id }
      );
      const dest = new Map<string, { id: string; p: string; v: null; q: number }>();
      for (const i of items.results) {
        const t = dest.get(i.product_id) ?? { id: generateId('binv'), p: i.product_id, v: null, q: 0 };
        t.q += Number(i.requested_qty_milli);
        dest.set(i.product_id, t);
      }
      await db.batch([
        // An invalid status aborts the batch if someone else dispatched it a moment ago
        db
          .prepare(
            `UPDATE stock_transfers SET status = CASE WHEN status = 'APPROVED' THEN 'IN_TRANSIT' ELSE 'STALE' END, dispatched_by = ?, dispatched_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
          )
          .bind(user.id, id),
        ...stock.statements,
        db
          .prepare(
            `UPDATE stock_transfer_items SET dispatched_qty_milli = requested_qty_milli, preserved_unit_cost_cents = (SELECT ${x('u')} FROM json_each(?1) j WHERE ${x('id')} = stock_transfer_items.id) WHERE transfer_id = ?2`
          )
          .bind(JSON.stringify(items.results.map((i, n) => ({ id: i.id, u: stock.costs[n].avgUnitCostCents }))), id),
        ensureInventoryRowsStmt(db, String(trf.destination_branch_id), [...dest.values()]),
        db
          .prepare(
            `UPDATE branch_inventory SET in_transit_milli = in_transit_milli + (SELECT ${x('q')} FROM json_each(?1) j WHERE ${x('p')} = branch_inventory.product_id), updated_at = datetime('now')
             WHERE branch_id = ?2 AND variant_id IS NULL AND product_id IN (SELECT json_extract(value,'$.p') FROM json_each(?1))`
          )
          .bind(JSON.stringify([...dest.values()]), trf.destination_branch_id),
        auditStatement(db, { businessId: user.business_id, branchId: String(trf.source_branch_id), userId: user.id, action: 'DISPATCH_TRANSFER', entityType: 'STOCK_TRANSFER', entityId: id }),
      ]);
      return { status: 200 as const, body: { success: true, status: 'IN_TRANSIT' } };
    });
    return c.json(result.body, result.status);
  } catch (err) {
    if (err instanceof StockError) return c.json({ error: err.message }, 409);
    throw err;
  }
});

// Receive, in one or several parts, with damaged goods recorded separately
transferRoutes.post('/:id/receive', requirePermission('transfers', 'edit'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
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
        .min(1)
        .max(25)
        .refine((a) => new Set(a.map((i) => i.transfer_item_id)).size === a.length),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid receive payload' }, 400);

  const [trf, itemsRes] = await Promise.all([
    db.prepare(`SELECT * FROM stock_transfers WHERE id = ?`).bind(id).first<Record<string, unknown>>(),
    db.prepare(`SELECT * FROM stock_transfer_items WHERE transfer_id = ?`).bind(id).all<Record<string, unknown>>(),
  ]);
  if (!trf) return c.json({ error: 'Transfer not found' }, 404);
  const check = assertBranchAccess(user, String(trf.destination_branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);
  if (!['IN_TRANSIT', 'DISPATCHED', 'PARTIALLY_RECEIVED'].includes(String(trf.status))) return c.json({ error: `Cannot receive transfer in status ${trf.status}` }, 409);

  const byId = new Map(itemsRes.results.map((i) => [String(i.id), i]));
  const work: Array<{ id: string; p: string; r: number; d: number; n: string | null; u: number }> = [];
  for (const r of body.data.items) {
    const item = byId.get(r.transfer_item_id);
    if (!item) return c.json({ error: 'Transfer item not found' }, 404);
    if (Number(item.received_qty_milli) + Number(item.damaged_qty_milli) + r.received_qty_milli + r.damaged_qty_milli > Number(item.dispatched_qty_milli)) {
      return c.json({ error: 'Received + damaged quantity exceeds dispatched quantity (duplicate receive blocked)' }, 409);
    }
    if (r.received_qty_milli + r.damaged_qty_milli > 0) {
      work.push({ id: r.transfer_item_id, p: String(item.product_id), r: r.received_qty_milli, d: r.damaged_qty_milli, n: r.discrepancy_notes ?? null, u: Number(item.preserved_unit_cost_cents) });
    }
  }
  if (!work.length) return c.json({ error: 'Enter a received or damaged quantity' }, 400);
  const transit = new Map<string, number>();
  for (const w of work) transit.set(w.p, (transit.get(w.p) ?? 0) + w.r + w.d);
  const good = work.filter((w) => w.r > 0);
  const json = JSON.stringify(work);
  const pick = (k: string) => `(SELECT ${x(k)} FROM json_each(?1) j WHERE ${x('id')} = stock_transfer_items.id)`;
  try {
    await db.batch([
      // requested_qty_milli becomes 0 (CHECK > 0 aborts) if the same goods were already received in the meantime
      db
        .prepare(
          `UPDATE stock_transfer_items SET
             requested_qty_milli = CASE WHEN received_qty_milli + damaged_qty_milli + ${pick('r')} + ${pick('d')} <= dispatched_qty_milli THEN requested_qty_milli ELSE 0 END,
             received_qty_milli = received_qty_milli + ${pick('r')}, damaged_qty_milli = damaged_qty_milli + ${pick('d')}, discrepancy_notes = COALESCE(${pick('n')}, discrepancy_notes)
           WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`
        )
        .bind(json),
      ...(good.length
        ? planStockIn(
            db,
            String(trf.destination_branch_id),
            good.map((w) => ({ productId: w.p, qtyBaseMilli: w.r, unitCostCents: w.u, batchNumber: String(trf.transfer_number) })),
            { movementType: 'TRANSFER_IN', referenceType: 'STOCK_TRANSFER', referenceId: id, notes: `Received from transfer ${trf.transfer_number}`, userId: user.id }
          )
        : []),
      db
        .prepare(
          `UPDATE branch_inventory SET in_transit_milli = MAX(0, in_transit_milli - (SELECT ${x('q')} FROM json_each(?1) j WHERE ${x('p')} = branch_inventory.product_id)), updated_at = datetime('now')
           WHERE branch_id = ?2 AND variant_id IS NULL AND product_id IN (SELECT json_extract(value,'$.p') FROM json_each(?1))`
        )
        .bind(JSON.stringify([...transit].map(([p, q]) => ({ p, q }))), trf.destination_branch_id),
      db
        .prepare(
          `UPDATE stock_transfers SET status = CASE WHEN EXISTS (SELECT 1 FROM stock_transfer_items i WHERE i.transfer_id = ?1 AND i.received_qty_milli + i.damaged_qty_milli < i.dispatched_qty_milli)
             THEN 'PARTIALLY_RECEIVED' ELSE 'RECEIVED' END, received_by = ?2, received_at = datetime('now'), updated_at = datetime('now') WHERE id = ?1`
        )
        .bind(id, user.id),
      auditStatement(db, {
        businessId: user.business_id, branchId: String(trf.destination_branch_id), userId: user.id, action: 'RECEIVE_TRANSFER', entityType: 'STOCK_TRANSFER', entityId: id,
        details: { received: work.reduce((a, w) => a + w.r, 0) / 1000, damaged: work.reduce((a, w) => a + w.d, 0) / 1000 },
      }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'This transfer was already received. Refresh the page.' }, 409);
    throw err;
  }
  const after = await db.prepare(`SELECT status FROM stock_transfers WHERE id = ?`).bind(id).first<{ status: string }>();
  return c.json({ success: true, status: after?.status });
});
