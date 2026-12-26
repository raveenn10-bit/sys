import { Hono } from 'hono';
import { updateColumns, removedTag } from '../services/crud';
import { z } from 'zod';
import type { AppEnv, D1DatabaseLike, D1PreparedStatementLike, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { isConstraintError, planStockIn } from '../services/inventory';
import { accountDeltaStatement, financialTxnStatements, getDefaultBranchCashAccount } from '../services/accounting';
import { addDaysIso, docNumber, generateId, mulQtyPriceCents } from '../services/money';

export const supplierRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
supplierRoutes.use('*', requireAuth);

/** Moves what we owe a supplier (and one purchase invoice, when given) by delta cents. */
function supplierBalanceStatements(db: D1DatabaseLike, supplierId: string, purchaseInvoiceId: string | null, delta: number): D1PreparedStatementLike[] {
  return [
    db.prepare(`UPDATE suppliers SET outstanding_balance_cents = outstanding_balance_cents + ?, updated_at = datetime('now') WHERE id = ?`).bind(delta, supplierId),
    ...(purchaseInvoiceId
      ? [
          db
            .prepare(
              `UPDATE purchase_invoices SET paid_cents = paid_cents - ?1, balance_due_cents = balance_due_cents + ?1,
                 status = CASE WHEN balance_due_cents + ?1 <= 0 THEN 'PAID' WHEN paid_cents - ?1 > 0 THEN 'PARTIAL_PAID' ELSE 'RECEIVED' END WHERE id = ?2`
            )
            .bind(delta, purchaseInvoiceId),
        ]
      : []),
  ];
}

supplierRoutes.get('/', requirePermission('suppliers', 'view'), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);
  const scope = JSON.stringify(scoped.branchIds);
  const [suppliers, purchases, payments] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM suppliers WHERE business_id = ? AND is_active = 1 ORDER BY name`)
      .bind(user.business_id)
      .all(),
    c.env.DB.prepare(
      `SELECT pi.*, s.name AS supplier_name, b.name AS branch_name
       FROM purchase_invoices pi
       JOIN suppliers s ON s.id = pi.supplier_id
       JOIN branches b ON b.id = pi.branch_id
       WHERE pi.branch_id IN (SELECT value FROM json_each(?))
       ORDER BY pi.created_at DESC LIMIT 50`
    ).bind(scope).all(),
    c.env.DB.prepare(
      `SELECT sp.*, s.name AS supplier_name
       FROM supplier_payments sp
       JOIN suppliers s ON s.id = sp.supplier_id
       WHERE sp.branch_id IN (SELECT value FROM json_each(?))
       ORDER BY sp.created_at DESC LIMIT 50`
    ).bind(scope).all(),
  ]);
  return c.json({
    suppliers: suppliers.results,
    purchases: purchases.results,
    payments: payments.results,
  });
});

supplierRoutes.post('/', requirePermission('suppliers', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      name: z.string().min(2),
      contact_person: z.string().optional(),
      phone: z.string().min(7),
      email: z.string().email().optional().or(z.literal('')),
      address: z.string().optional(),
      category: z.string().default('Paint Manufacturer'),
      credit_period_days: z.number().int().min(0).default(30),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid supplier details' }, 400);

  const d = parsed.data;
  const id = generateId('sup');
  const code = docNumber('SUP');
  await c.env.DB.prepare(
    `INSERT INTO suppliers (id, business_id, code, name, contact_person, phone, email, address, category, credit_period_days)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, user.business_id, code, d.name, d.contact_person ?? null, d.phone, d.email || null, d.address ?? null, d.category, d.credit_period_days)
    .run();

  return c.json({ id, code, name: d.name }, 201);
});

// Record Goods Received Note (GRN) / Purchase Invoice -> Creates FIFO Batches + Updates Supplier Payable
supplierRoutes.post('/purchases', requirePermission('suppliers', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      supplier_id: z.string().min(1),
      supplier_invoice_number: z.string().min(1),
      discount_cents: z.number().int().min(0).default(0),
      transport_cost_cents: z.number().int().min(0).default(0),
      paid_cents: z.number().int().min(0).default(0),
      payment_method: z.enum(['CASH', 'BANK_TRANSFER']).default('CASH'),
      notes: z.string().optional(),
      items: z
        .array(
          z.object({
            product_id: z.string().min(1),
            batch_number: z.string().min(1),
            qty_base_milli: z.number().int().positive(),
            unit_cost_cents: z.number().int().min(0),
            expiry_date: z.string().optional().nullable(),
          })
        )
        .min(1),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid purchase GRN payload', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const sup = await c.env.DB.prepare(`SELECT * FROM suppliers WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(d.supplier_id, user.business_id)
    .first<{ id: string; credit_period_days: number }>();
  if (!sup) return c.json({ error: 'Supplier not found' }, 404);

  let subtotal = 0;
  for (const item of d.items) {
    subtotal += mulQtyPriceCents(item.qty_base_milli, item.unit_cost_cents);
  }
  const total = Math.max(0, subtotal - d.discount_cents + d.transport_cost_cents);
  if (d.paid_cents > total) return c.json({ error: 'Paid amount is more than the purchase total' }, 400);
  const db = c.env.DB;
  const dup = await db
    .prepare(`SELECT grn_number FROM purchase_invoices WHERE supplier_id = ? AND LOWER(supplier_invoice_number) = LOWER(?)`)
    .bind(d.supplier_id, d.supplier_invoice_number.trim())
    .first<{ grn_number: string }>();
  if (dup) return c.json({ error: `This supplier invoice was already entered as ${dup.grn_number}` }, 409);
  const balanceDue = total - d.paid_cents;
  const status = balanceDue === 0 ? 'PAID' : d.paid_cents > 0 ? 'PARTIAL_PAID' : 'RECEIVED';

  const piId = generateId('pinv');
  const grnNumber = docNumber('GRN');
  const accId = d.paid_cents > 0 ? await getDefaultBranchCashAccount(db, d.branch_id, d.payment_method === 'CASH' ? 'CASH' : 'BANK') : null;
  const x = (k: string) => `json_extract(j.value,'$.${k}')`;
  const rows = d.items.map((i) => ({
    id: generateId('pii'), p: i.product_id, b: i.batch_number, q: i.qty_base_milli, u: i.unit_cost_cents, t: mulQtyPriceCents(i.qty_base_milli, i.unit_cost_cents), e: i.expiry_date ?? null,
  }));
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO purchase_invoices (id, branch_id, supplier_id, grn_number, supplier_invoice_number, subtotal_cents, discount_cents, transport_cost_cents, total_cents,
             paid_cents, balance_due_cents, status, due_date, notes, received_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          piId, d.branch_id, d.supplier_id, grnNumber, d.supplier_invoice_number.trim(), subtotal, d.discount_cents, d.transport_cost_cents, total,
          d.paid_cents, balanceDue, status, addDaysIso(sup.credit_period_days || 30), d.notes ?? null, user.id
        ),
      db
        .prepare(
          `INSERT INTO purchase_invoice_items (id, purchase_invoice_id, product_id, batch_number, qty_base_milli, unit_cost_cents, line_total_cents, expiry_date)
           SELECT ${x('id')}, ?2, ${x('p')}, ${x('b')}, ${x('q')}, ${x('u')}, ${x('t')}, ${x('e')} FROM json_each(?1) j`
        )
        .bind(JSON.stringify(rows), piId),
      // Each line becomes its own FIFO cost batch; past invoices keep their original profit
      ...planStockIn(
        db,
        d.branch_id,
        d.items.map((i) => ({
          productId: i.product_id, qtyBaseMilli: i.qty_base_milli, unitCostCents: i.unit_cost_cents, batchNumber: i.batch_number, supplierId: d.supplier_id, purchaseInvoiceId: piId, expiryDate: i.expiry_date,
        })),
        { movementType: 'PURCHASE', referenceType: 'PURCHASE_INVOICE', referenceId: piId, notes: `GRN ${grnNumber} / Inv ${d.supplier_invoice_number}`, userId: user.id }
      ),
      db.prepare(`UPDATE suppliers SET outstanding_balance_cents = outstanding_balance_cents + ?, updated_at = datetime('now') WHERE id = ?`).bind(balanceDue, d.supplier_id),
      ...(d.paid_cents > 0
        ? [
            db
              .prepare(`INSERT INTO supplier_payments (id, branch_id, supplier_id, purchase_invoice_id, payment_number, payment_method, amount_cents, notes, paid_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
              .bind(generateId('spay'), d.branch_id, d.supplier_id, piId, docNumber('SPY'), d.payment_method, d.paid_cents, `Paid with ${grnNumber}`, user.id),
            ...financialTxnStatements(db, {
              businessId: user.business_id, branchId: d.branch_id, financialAccountId: accId, txnType: 'SUPPLIER_PAYMENT', direction: 'OUTFLOW', amountCents: d.paid_cents,
              referenceType: 'PURCHASE_INVOICE', referenceId: piId, description: `Paid with ${grnNumber}`, userId: user.id,
            }),
          ]
        : []),
      auditStatement(db, { businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'CREATE_GRN', entityType: 'PURCHASE_INVOICE', entityId: piId, details: { grn_number: grnNumber, total_cents: total } }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'FOREIGN KEY')) return c.json({ error: 'Unknown product' }, 400);
    throw err;
  }

  return c.json({ id: piId, grn_number: grnNumber, total_cents: total, balance_due_cents: balanceDue }, 201);
});

// Supplier Payment & Cheque Lifecycle
supplierRoutes.post('/:id/payments', requirePermission('suppliers', 'edit'), async (c) => {
  const user = c.get('user');
  const supplierId = c.req.param('id');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      purchase_invoice_id: z.string().optional().nullable(),
      payment_method: z.enum(['CASH', 'BANK_TRANSFER', 'CHEQUE']),
      amount_cents: z.number().int().positive(),
      cheque_number: z.string().optional().nullable(),
      cheque_bank: z.string().optional().nullable(),
      cheque_date: z.string().optional().nullable(),
      notes: z.string().optional().nullable(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid supplier payment payload' }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const db = c.env.DB;
  const sup = await db.prepare(`SELECT outstanding_balance_cents FROM suppliers WHERE id = ? AND business_id = ?`).bind(supplierId, user.business_id).first<{ outstanding_balance_cents: number }>();
  if (!sup) return c.json({ error: 'Supplier not found' }, 404);
  if (d.amount_cents > sup.outstanding_balance_cents) return c.json({ error: `Payment is more than the balance owed (Rs. ${(sup.outstanding_balance_cents / 100).toFixed(2)})` }, 400);
  if (d.purchase_invoice_id) {
    const pi = await db.prepare(`SELECT balance_due_cents FROM purchase_invoices WHERE id = ? AND supplier_id = ?`).bind(d.purchase_invoice_id, supplierId).first<{ balance_due_cents: number }>();
    if (!pi || d.amount_cents > pi.balance_due_cents) return c.json({ error: 'Payment is more than the balance of that purchase' }, 400);
  }
  const payId = generateId('spay');
  const payNo = docNumber('SPY');
  const chequeStatus = d.payment_method === 'CHEQUE' ? 'ISSUED' : null;
  const accId = d.payment_method === 'CHEQUE' ? null : await getDefaultBranchCashAccount(db, d.branch_id, d.payment_method === 'CASH' ? 'CASH' : 'BANK');
  try {
    await db.batch([
      db
        .prepare(
          // Amount becomes 0 (CHECK > 0 aborts) if the balance was paid by someone else in the meantime
          `INSERT INTO supplier_payments (id, branch_id, supplier_id, purchase_invoice_id, payment_number, payment_method, amount_cents, cheque_number, cheque_bank, cheque_date, cheque_status, notes, paid_by)
           SELECT ?, ?, id, ?, ?, ?, CASE WHEN outstanding_balance_cents >= ? THEN ? ELSE 0 END, ?, ?, ?, ?, ?, ? FROM suppliers WHERE id = ?`
        )
        .bind(
          payId, d.branch_id, d.purchase_invoice_id ?? null, payNo, d.payment_method, d.amount_cents, d.amount_cents, d.cheque_number ?? null, d.cheque_bank ?? null, d.cheque_date ?? null,
          chequeStatus, d.notes ?? null, user.id, supplierId
        ),
      ...supplierBalanceStatements(db, supplierId ?? '', d.purchase_invoice_id ?? null, -d.amount_cents),
      // Paying a supplier is not an expense: the cost reaches the P&L when the goods are sold
      ...financialTxnStatements(db, {
        businessId: user.business_id, branchId: d.branch_id, financialAccountId: accId, txnType: 'SUPPLIER_PAYMENT', direction: 'OUTFLOW', amountCents: d.amount_cents,
        referenceType: 'SUPPLIER_PAYMENT', referenceId: payId, description: `Supplier payment ${payNo}`, userId: user.id,
      }),
      auditStatement(db, {
        businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'SUPPLIER_PAYMENT', entityType: 'SUPPLIER', entityId: supplierId,
        details: { payment_number: payNo, amount_cents: d.amount_cents, method: d.payment_method },
      }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'The supplier balance changed. Refresh and try again.' }, 409);
    throw err;
  }

  return c.json({ id: payId, payment_number: payNo, cheque_status: chequeStatus }, 201);
});

supplierRoutes.patch('/payments/:payId/cheque', requirePermission('suppliers', 'edit'), async (c) => {
  const payId = c.req.param('payId');
  const body = z
    .object({
      cheque_status: z.enum(['PENDING', 'ISSUED', 'RECEIVED', 'DEPOSITED', 'CLEARED', 'RETURNED', 'CANCELLED']),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid cheque status' }, 400);

  const user = c.get('user');
  const db = c.env.DB;
  const pay = await db.prepare(`SELECT * FROM supplier_payments WHERE id = ? AND payment_method = 'CHEQUE'`).bind(payId).first<Record<string, unknown>>();
  if (!pay) return c.json({ error: 'Cheque not found' }, 404);
  const check = assertBranchAccess(user, String(pay.branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);
  const from = String(pay.cheque_status);
  const to = body.data.cheque_status;
  if (['CLEARED', 'RETURNED', 'CANCELLED'].includes(from)) return c.json({ error: `This cheque is already ${from.toLowerCase()}` }, 409);
  const amount = Number(pay.amount_cents);
  const bank = to === 'CLEARED' ? await getDefaultBranchCashAccount(db, String(pay.branch_id), 'BANK') : null;
  try {
    await db.batch([
      db.prepare(`UPDATE supplier_payments SET cheque_status = CASE WHEN cheque_status = ? THEN ? ELSE 'STALE' END WHERE id = ?`).bind(from, to, payId),
      ...(bank ? [accountDeltaStatement(db, bank, -amount)] : []),
      ...(to === 'RETURNED' || to === 'CANCELLED'
        ? [
            ...supplierBalanceStatements(db, String(pay.supplier_id), (pay.purchase_invoice_id as string | null) ?? null, amount),
            ...financialTxnStatements(db, {
              businessId: user.business_id, branchId: String(pay.branch_id), txnType: 'SUPPLIER_PAYMENT', direction: 'MEMO', amountCents: -amount,
              referenceType: 'SUPPLIER_PAYMENT', referenceId: String(pay.id), description: `Cheque ${to.toLowerCase()}: ${pay.payment_number}`, userId: user.id,
            }),
          ]
        : []),
      auditStatement(db, { businessId: user.business_id, branchId: String(pay.branch_id), userId: user.id, action: 'CHEQUE_STATUS', entityType: 'SUPPLIER_PAYMENT', entityId: String(pay.id), details: { from, to } }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'This cheque was just updated by someone else' }, 409);
    throw err;
  }
  return c.json({ success: true, cheque_status: body.data.cheque_status });
});

supplierRoutes.patch('/:id', requirePermission('suppliers', 'edit'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const parsed = z
    .object({
      name: z.string().min(2).optional(),
      contact_person: z.string().nullable().optional(),
      phone: z.string().min(7).optional(),
      email: z.string().email().nullable().optional().or(z.literal('')),
      address: z.string().nullable().optional(),
      category: z.string().optional(),
      credit_period_days: z.number().int().min(0).max(365).optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid supplier details' }, 400);
  const d = { ...parsed.data, email: parsed.data.email === '' ? null : parsed.data.email };
  await updateColumns(c.env.DB, 'suppliers', id, user.business_id, d);
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'UPDATE_SUPPLIER', entityType: 'SUPPLIER', entityId: id, details: d });
  return c.json({ success: true });
});

supplierRoutes.delete('/:id', requirePermission('suppliers', 'delete'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const sup = await c.env.DB.prepare(`SELECT code, name FROM suppliers WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(id, user.business_id)
    .first<{ code: string; name: string }>();
  if (!sup) return c.json({ error: 'Supplier not found' }, 404);
  await c.env.DB.prepare(`UPDATE suppliers SET is_active = 0, code = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`)
    .bind(`${sup.code}~del-${removedTag()}`, id, user.business_id)
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_SUPPLIER', entityType: 'SUPPLIER', entityId: id, details: { name: sup.name } });
  return c.json({ success: true });
});
