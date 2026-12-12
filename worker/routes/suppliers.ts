import { Hono } from 'hono';
import { updateColumns, removedTag } from '../services/crud';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { addStockBatch } from '../services/inventory';
import { getDefaultBranchCashAccount, postFinancialTransaction } from '../services/accounting';
import { addDaysIso, generateId, mulQtyPriceCents } from '../services/money';

export const supplierRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
supplierRoutes.use('*', requireAuth);

supplierRoutes.get('/', requirePermission('suppliers', 'view'), async (c) => {
  const user = c.get('user');
  const [suppliers, purchases, payments] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM suppliers WHERE business_id = ? AND is_active = 1 ORDER BY name`)
      .bind(user.business_id)
      .all(),
    c.env.DB.prepare(
      `SELECT pi.*, s.name AS supplier_name, b.name AS branch_name
       FROM purchase_invoices pi
       JOIN suppliers s ON s.id = pi.supplier_id
       JOIN branches b ON b.id = pi.branch_id
       ORDER BY pi.created_at DESC LIMIT 50`
    ).all(),
    c.env.DB.prepare(
      `SELECT sp.*, s.name AS supplier_name
       FROM supplier_payments sp
       JOIN suppliers s ON s.id = sp.supplier_id
       ORDER BY sp.created_at DESC LIMIT 50`
    ).all(),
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
  const code = `SUP-${Date.now().toString().slice(-4)}`;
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

  const sup = await c.env.DB.prepare(`SELECT * FROM suppliers WHERE id = ?`)
    .bind(d.supplier_id)
    .first<{ id: string; credit_period_days: number }>();
  if (!sup) return c.json({ error: 'Supplier not found' }, 404);

  let subtotal = 0;
  for (const item of d.items) {
    subtotal += mulQtyPriceCents(item.qty_base_milli, item.unit_cost_cents);
  }
  const total = Math.max(0, subtotal - d.discount_cents + d.transport_cost_cents);
  const balanceDue = Math.max(0, total - d.paid_cents);
  const status = balanceDue === 0 ? 'PAID' : d.paid_cents > 0 ? 'PARTIAL_PAID' : 'RECEIVED';

  const piId = generateId('pinv');
  const grnNumber = `GRN-${Date.now().toString().slice(-6)}`;

  await c.env.DB.prepare(
    `INSERT INTO purchase_invoices (
      id, branch_id, supplier_id, grn_number, supplier_invoice_number,
      subtotal_cents, discount_cents, transport_cost_cents, total_cents, paid_cents, balance_due_cents,
      status, due_date, notes, received_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      piId,
      d.branch_id,
      d.supplier_id,
      grnNumber,
      d.supplier_invoice_number,
      subtotal,
      d.discount_cents,
      d.transport_cost_cents,
      total,
      d.paid_cents,
      balanceDue,
      status,
      addDaysIso(sup.credit_period_days || 30),
      d.notes ?? null,
      user.id
    )
    .run();

  for (const item of d.items) {
    const lineTotal = mulQtyPriceCents(item.qty_base_milli, item.unit_cost_cents);
    await c.env.DB.prepare(
      `INSERT INTO purchase_invoice_items (id, purchase_invoice_id, product_id, batch_number, qty_base_milli, unit_cost_cents, line_total_cents, expiry_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(generateId('pii'), piId, item.product_id, item.batch_number, item.qty_base_milli, item.unit_cost_cents, lineTotal, item.expiry_date ?? null)
      .run();

    // Preserves historical batch cost in FIFO queue without overwriting past invoices!
    await addStockBatch(c.env.DB, {
      branchId: d.branch_id,
      productId: item.product_id,
      qtyBaseMilli: item.qty_base_milli,
      unitCostCents: item.unit_cost_cents,
      batchNumber: item.batch_number,
      supplierId: d.supplier_id,
      purchaseInvoiceId: piId,
      expiryDate: item.expiry_date ?? null,
      movementType: 'PURCHASE',
      referenceType: 'PURCHASE_INVOICE',
      referenceId: piId,
      notes: `GRN ${grnNumber} / Inv ${d.supplier_invoice_number}`,
      userId: user.id,
    });
  }

  if (balanceDue > 0) {
    await c.env.DB.prepare(
      `UPDATE suppliers SET outstanding_balance_cents = outstanding_balance_cents + ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(balanceDue, d.supplier_id)
      .run();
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

  const payId = generateId('spay');
  const payNo = `SPY-${Date.now().toString().slice(-6)}`;
  const chequeStatus = d.payment_method === 'CHEQUE' ? 'ISSUED' : null;

  await c.env.DB.prepare(
    `INSERT INTO supplier_payments (
      id, branch_id, supplier_id, purchase_invoice_id, payment_number, payment_method, amount_cents,
      cheque_number, cheque_bank, cheque_date, cheque_status, notes, paid_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      payId,
      d.branch_id,
      supplierId,
      d.purchase_invoice_id ?? null,
      payNo,
      d.payment_method,
      d.amount_cents,
      d.cheque_number ?? null,
      d.cheque_bank ?? null,
      d.cheque_date ?? null,
      chequeStatus,
      d.notes ?? null,
      user.id
    )
    .run();

  await c.env.DB.prepare(
    `UPDATE suppliers SET outstanding_balance_cents = MAX(0, outstanding_balance_cents - ?), updated_at = datetime('now') WHERE id = ?`
  )
    .bind(d.amount_cents, supplierId)
    .run();

  const accId = await getDefaultBranchCashAccount(
    c.env.DB,
    d.branch_id,
    d.payment_method === 'CASH' ? 'CASH' : 'BANK'
  );
  // Note: SUPPLIER_PAYMENT is cash outflow, NOT OPERATING_EXPENSE (prevents double-counting with COGS!)
  await postFinancialTransaction(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    financialAccountId: d.payment_method === 'CHEQUE' ? null : accId,
    txnType: 'SUPPLIER_PAYMENT',
    direction: 'OUTFLOW',
    amountCents: d.amount_cents,
    referenceType: 'SUPPLIER_PAYMENT',
    referenceId: payId,
    description: `Supplier payment ${payNo}`,
    userId: user.id,
  });

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    userId: user.id,
    action: 'SUPPLIER_PAYMENT',
    entityType: 'SUPPLIER',
    entityId: supplierId,
    details: { payment_number: payNo, amount_cents: d.amount_cents },
  });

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

  await c.env.DB.prepare(`UPDATE supplier_payments SET cheque_status = ? WHERE id = ?`)
    .bind(body.data.cheque_status, payId)
    .run();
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
