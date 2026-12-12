import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  recordAuditLog,
  requireAuth,
  requirePermission,
} from '../middleware/auth';
import { getDefaultBranchCashAccount, postFinancialTransaction } from '../services/accounting';
import { generateId } from '../services/money';
import { updateColumns, removedTag } from '../services/crud';


export const customerRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
customerRoutes.use('*', requireAuth);

customerRoutes.get('/', requirePermission('customers', 'view'), async (c) => {
  const user = c.get('user');
  const q = (c.req.query('q') || '').trim();
  let sql = `
    SELECT c.*,
      COALESCE(la.points_balance, 0) AS loyalty_points,
      (SELECT COUNT(*) FROM sales_invoices si WHERE si.customer_id = c.id AND si.balance_due_cents > 0 AND si.due_date < date('now')) AS overdue_invoice_count
    FROM customers c
    LEFT JOIN loyalty_accounts la ON la.phone = c.phone
    WHERE c.business_id = ? AND c.is_active = 1
  `;
  const params: unknown[] = [user.business_id];
  if (q) {
    sql += ` AND (LOWER(c.name) LIKE LOWER(?) OR c.phone LIKE ? OR LOWER(c.code) LIKE LOWER(?))`;
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  sql += ` ORDER BY c.outstanding_balance_cents DESC, c.name ASC`;
  const res = await c.env.DB.prepare(sql).bind(...params).all();
  return c.json({ customers: res.results });
});

customerRoutes.post('/', requirePermission('customers', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      branch_id: z.string().optional().nullable(),
      name: z.string().min(2),
      phone: z.string().min(7),
      whatsapp: z.string().optional().nullable(),
      email: z.string().email().optional().nullable().or(z.literal('')),
      address: z.string().optional().nullable(),
      customer_type: z.enum(['RETAIL', 'WHOLESALE', 'CONTRACTOR', 'SPECIAL']).default('RETAIL'),
      category: z.string().default('General'),
      route: z.string().optional().nullable(),
      discount_bps: z.number().int().min(0).max(5000).default(0),
      credit_limit_cents: z.number().int().min(0).default(0),
      credit_period_days: z.number().int().min(0).max(365).default(0),
      opening_balance_cents: z.number().int().min(0).default(0),
      notes: z.string().optional().nullable(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid customer data', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const normalizedPhone = d.phone.replace(/\s+/g, '');

  // Duplicate customer detection by phone
  const dup = await c.env.DB.prepare(
    `SELECT id, name FROM customers WHERE business_id = ? AND phone = ? AND is_active = 1`
  )
    .bind(user.business_id, normalizedPhone)
    .first<{ id: string; name: string }>();
  if (dup) {
    return c.json({ error: `Duplicate customer detected: ${dup.name} already uses phone ${normalizedPhone}` }, 409);
  }

  const id = generateId('cust');
  const code = `CUS-${Date.now().toString().slice(-5)}`;
  await c.env.DB.prepare(
    `INSERT INTO customers (
      id, business_id, branch_id, code, name, phone, whatsapp, email, address,
      customer_type, category, route, discount_bps, credit_limit_cents, credit_period_days,
      opening_balance_cents, outstanding_balance_cents, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.business_id,
      d.branch_id ?? user.default_branch_id,
      code,
      d.name,
      normalizedPhone,
      d.whatsapp ?? normalizedPhone,
      d.email || null,
      d.address ?? null,
      d.customer_type,
      d.category,
      d.route ?? null,
      d.discount_bps,
      d.credit_limit_cents,
      d.credit_period_days,
      d.opening_balance_cents,
      d.opening_balance_cents,
      d.notes ?? null
    )
    .run();

  const created = await c.env.DB.prepare(`SELECT * FROM customers WHERE id = ?`).bind(id).first();
  return c.json({ customer: created }, 201);
});

// Credit Repayment with Invoice-Specific Allocation (NEVER counts as new sales revenue!)
customerRoutes.post('/:id/payments', requirePermission('customers', 'edit'), async (c) => {
  const user = c.get('user');
  const customerId = c.req.param('id');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      payment_method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE']),
      amount_cents: z.number().int().positive(),
      invoice_id: z.string().optional().nullable(),
      reference_number: z.string().optional().nullable(),
      cheque_number: z.string().optional().nullable(),
      cheque_date: z.string().optional().nullable(),
      notes: z.string().optional().nullable(),
      idempotency_key: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid payment payload' }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  if (d.idempotency_key) {
    const dup = await c.env.DB.prepare(`SELECT * FROM customer_payments WHERE idempotency_key = ?`)
      .bind(d.idempotency_key)
      .first();
    if (dup) return c.json({ payment: dup, idempotent_replay: true }, 200);
  }

  const cust = await c.env.DB.prepare(`SELECT * FROM customers WHERE id = ?`)
    .bind(customerId)
    .first<{ id: string; name: string; outstanding_balance_cents: number }>();
  if (!cust) return c.json({ error: 'Customer not found' }, 404);

  const paymentId = generateId('cpay');
  const receiptNumber = `RCP-${Date.now().toString().slice(-6)}`;

  await c.env.DB.prepare(
    `INSERT INTO customer_payments (
      id, branch_id, customer_id, receipt_number, payment_method, amount_cents,
      reference_number, cheque_number, cheque_date, notes, idempotency_key, received_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      paymentId,
      d.branch_id,
      customerId,
      receiptNumber,
      d.payment_method,
      d.amount_cents,
      d.reference_number ?? null,
      d.cheque_number ?? null,
      d.cheque_date ?? null,
      d.notes ?? null,
      d.idempotency_key ?? null,
      user.id
    )
    .run();

  // Allocate repayment to specified invoice or oldest unpaid invoices (FIFO)
  let remaining = d.amount_cents;
  const openInvoices = d.invoice_id
    ? await c.env.DB.prepare(`SELECT id, balance_due_cents FROM sales_invoices WHERE id = ? AND balance_due_cents > 0`)
        .bind(d.invoice_id)
        .all<{ id: string; balance_due_cents: number }>()
    : await c.env.DB.prepare(
        `SELECT id, balance_due_cents FROM sales_invoices
         WHERE customer_id = ? AND balance_due_cents > 0
         ORDER BY created_at ASC`
      )
        .bind(customerId)
        .all<{ id: string; balance_due_cents: number }>();

  for (const inv of openInvoices.results) {
    if (remaining <= 0) break;
    const alloc = Math.min(remaining, inv.balance_due_cents);
    const newBal = inv.balance_due_cents - alloc;
    await c.env.DB.prepare(
      `INSERT INTO customer_payment_allocations (id, customer_payment_id, invoice_id, allocated_cents) VALUES (?, ?, ?, ?)`
    )
      .bind(generateId('cpa'), paymentId, inv.id, alloc)
      .run();
    await c.env.DB.prepare(
      `UPDATE sales_invoices SET paid_cents = paid_cents + ?, balance_due_cents = ?, payment_status = ? WHERE id = ?`
    )
      .bind(alloc, newBal, newBal === 0 ? 'PAID' : 'PARTIAL', inv.id)
      .run();
    remaining -= alloc;
  }

  await c.env.DB.prepare(
    `UPDATE customers SET outstanding_balance_cents = MAX(0, outstanding_balance_cents - ?), updated_at = datetime('now') WHERE id = ?`
  )
    .bind(d.amount_cents, customerId)
    .run();

  // Post as CUSTOMER_PAYMENT cash inflow — strictly NOT SALE_REVENUE
  const accId = await getDefaultBranchCashAccount(
    c.env.DB,
    d.branch_id,
    d.payment_method === 'CASH' ? 'CASH' : 'BANK'
  );
  await postFinancialTransaction(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    financialAccountId: d.payment_method === 'CHEQUE' ? null : accId,
    txnType: 'CUSTOMER_PAYMENT',
    direction: 'INFLOW',
    amountCents: d.amount_cents,
    referenceType: 'CUSTOMER_PAYMENT',
    referenceId: paymentId,
    description: `Credit repayment ${receiptNumber} from ${cust.name}`,
    userId: user.id,
  });

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    userId: user.id,
    action: 'CUSTOMER_REPAYMENT',
    entityType: 'CUSTOMER',
    entityId: customerId,
    details: { receipt_number: receiptNumber, amount_cents: d.amount_cents },
  });

  return c.json({ payment_id: paymentId, receipt_number: receiptNumber, amount_cents: d.amount_cents }, 201);
});

customerRoutes.get('/:id/statement', requirePermission('customers', 'view'), async (c) => {
  const customerId = c.req.param('id');
  const [customer, invoices, payments] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM customers WHERE id = ?`).bind(customerId).first(),
    c.env.DB.prepare(
      `SELECT id, invoice_number, branch_id, total_cents, paid_cents, balance_due_cents, payment_status, due_date, created_at
       FROM sales_invoices WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50`
    )
      .bind(customerId)
      .all(),
    c.env.DB.prepare(
      `SELECT * FROM customer_payments WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50`
    )
      .bind(customerId)
      .all(),
  ]);
  if (!customer) return c.json({ error: 'Customer not found' }, 404);
  return c.json({ customer, invoices: invoices.results, payments: payments.results });
});

customerRoutes.patch('/:id', requirePermission('customers', 'edit'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const parsed = z
    .object({
      name: z.string().min(2).optional(),
      phone: z.string().min(7).optional(),
      whatsapp: z.string().nullable().optional(),
      email: z.string().email().nullable().optional().or(z.literal('')),
      address: z.string().nullable().optional(),
      customer_type: z.enum(['RETAIL', 'WHOLESALE', 'CONTRACTOR', 'SPECIAL']).optional(),
      category: z.string().optional(),
      route: z.string().nullable().optional(),
      discount_bps: z.number().int().min(0).max(5000).optional(),
      credit_limit_cents: z.number().int().min(0).optional(),
      credit_period_days: z.number().int().min(0).max(365).optional(),
      notes: z.string().nullable().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid customer data' }, 400);
  const d = { ...parsed.data, phone: parsed.data.phone?.replace(/\s+/g, ''), email: parsed.data.email === '' ? null : parsed.data.email };
  if (d.phone) {
    const dup = await c.env.DB.prepare(`SELECT id FROM customers WHERE business_id = ? AND phone = ? AND is_active = 1 AND id <> ?`)
      .bind(user.business_id, d.phone, id)
      .first();
    if (dup) return c.json({ error: 'Another customer already uses this phone number' }, 409);
  }
  await updateColumns(c.env.DB, 'customers', id, user.business_id, d);
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'UPDATE_CUSTOMER', entityType: 'CUSTOMER', entityId: id, details: d });
  return c.json({ success: true });
});

customerRoutes.delete('/:id', requirePermission('customers', 'delete'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const cust = await c.env.DB.prepare(`SELECT code, name FROM customers WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(id, user.business_id)
    .first<{ code: string; name: string }>();
  if (!cust) return c.json({ error: 'Customer not found' }, 404);
  await c.env.DB.prepare(`UPDATE customers SET is_active = 0, code = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`)
    .bind(`${cust.code}~del-${removedTag()}`, id, user.business_id)
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_CUSTOMER', entityType: 'CUSTOMER', entityId: id, details: { name: cust.name } });
  return c.json({ success: true });
});
