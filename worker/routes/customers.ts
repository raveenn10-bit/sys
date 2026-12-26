import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  hasPermission,
  recordAuditLog,
  requireAuth,
  requirePermission,
} from '../middleware/auth';
import { financialTxnStatements, getDefaultBranchCashAccount, shiftCashStatement } from '../services/accounting';
import { isConstraintError, withStockRetry } from '../services/inventory';
import { docNumber, generateId, todayColombo } from '../services/money';
import { updateColumns, removedTag } from '../services/crud';


export const customerRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
customerRoutes.use('*', requireAuth);

customerRoutes.get('/', requirePermission('customers', 'view'), async (c) => {
  const user = c.get('user');
  const q = (c.req.query('q') || '').trim();
  let sql = `
    SELECT c.*,
      COALESCE(la.points_balance, 0) AS loyalty_points,
      (SELECT COUNT(*) FROM sales_invoices si WHERE si.customer_id = c.id AND si.balance_due_cents > 0 AND si.due_date < '${todayColombo()}') AS overdue_invoice_count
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
  if ((d.credit_limit_cents > 0 || d.opening_balance_cents > 0 || d.discount_bps > 0) && !hasPermission(user, 'customers', 'edit')) {
    return c.json({ error: 'Only a manager can give credit limits, discounts or opening balances' }, 403);
  }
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
  const code = docNumber('CUS');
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

  const db = c.env.DB;
  try {
    const result = await withStockRetry(async () => {
      const cust = await db
        .prepare(`SELECT id, outstanding_balance_cents FROM customers WHERE id = ? AND business_id = ?`)
        .bind(customerId, user.business_id)
        .first<{ id: string; outstanding_balance_cents: number }>();
      if (!cust) return { status: 404 as const, body: { error: 'Customer not found' } };
      if (d.amount_cents > cust.outstanding_balance_cents) {
        return { status: 400 as const, body: { error: `Payment is more than the outstanding balance (Rs. ${(cust.outstanding_balance_cents / 100).toFixed(2)})` } };
      }
      const open = await db
        .prepare(
          `SELECT id, balance_due_cents FROM sales_invoices WHERE customer_id = ?1 AND balance_due_cents > 0 AND (?2 IS NULL OR id = ?2) ORDER BY created_at ASC, rowid ASC`
        )
        .bind(customerId, d.invoice_id ?? null)
        .all<{ id: string; balance_due_cents: number }>();
      if (d.invoice_id && !open.results.length) return { status: 400 as const, body: { error: 'That invoice has no balance for this customer' } };
      if (d.invoice_id && d.amount_cents > open.results[0].balance_due_cents) return { status: 400 as const, body: { error: 'Payment is more than the balance of that invoice' } };

      const paymentId = generateId('cpay');
      const receiptNumber = docNumber('RCP');
      let remaining = d.amount_cents;
      const alloc: Array<{ id: string; i: string; a: number; b: number }> = [];
      for (const inv of open.results) {
        if (remaining <= 0) break;
        const a = Math.min(remaining, inv.balance_due_cents);
        alloc.push({ id: generateId('cpa'), i: inv.id, a, b: inv.balance_due_cents });
        remaining -= a;
      }
      const accId = d.payment_method === 'CHEQUE' ? null : await getDefaultBranchCashAccount(db, d.branch_id, d.payment_method === 'CASH' ? 'CASH' : 'BANK');
      const json = JSON.stringify(alloc);
      const x = (k: string) => `json_extract(j.value,'$.${k}')`;
      const pick = (k: string) => `(SELECT ${x(k)} FROM json_each(?1) j WHERE ${x('i')} = sales_invoices.id)`;
      await db.batch([
        db
          .prepare(
            // Amount becomes 0 (CHECK > 0 aborts) if another till collected this balance in the meantime
            `INSERT INTO customer_payments (id, branch_id, customer_id, receipt_number, payment_method, amount_cents, reference_number, cheque_number, cheque_date, notes, idempotency_key, received_by)
             SELECT ?, ?, id, ?, ?, CASE WHEN outstanding_balance_cents >= ? THEN ? ELSE 0 END, ?, ?, ?, ?, ?, ? FROM customers WHERE id = ?`
          )
          .bind(
            paymentId, d.branch_id, receiptNumber, d.payment_method, d.amount_cents, d.amount_cents, d.reference_number ?? null, d.cheque_number ?? null, d.cheque_date ?? null,
            d.notes ?? null, d.idempotency_key ?? null, user.id, customerId
          ),
        db.prepare(`INSERT INTO customer_payment_allocations (id, customer_payment_id, invoice_id, allocated_cents) SELECT ${x('id')}, ?2, ${x('i')}, ${x('a')} FROM json_each(?1) j`).bind(json, paymentId),
        db
          .prepare(
            `UPDATE sales_invoices SET paid_cents = paid_cents + ${pick('a')}, balance_due_cents = balance_due_cents - ${pick('a')},
               payment_status = CASE WHEN balance_due_cents <> ${pick('b')} THEN 'STALE' WHEN balance_due_cents = ${pick('a')} THEN 'PAID' ELSE 'PARTIAL' END
             WHERE id IN (SELECT json_extract(value,'$.i') FROM json_each(?1))`
          )
          .bind(json),
        db.prepare(`UPDATE customers SET outstanding_balance_cents = outstanding_balance_cents - ?, updated_at = datetime('now') WHERE id = ?`).bind(d.amount_cents, customerId),
        // Cash received for old credit: never counted as a new sale
        ...financialTxnStatements(db, {
          businessId: user.business_id, branchId: d.branch_id, financialAccountId: accId, txnType: 'CUSTOMER_PAYMENT', direction: 'INFLOW', amountCents: d.amount_cents,
          referenceType: 'CUSTOMER_PAYMENT', referenceId: paymentId, description: `Credit repayment ${receiptNumber}`, userId: user.id,
        }),
        ...(d.payment_method === 'CASH' ? [shiftCashStatement(db, user.id, d.branch_id, d.amount_cents)] : []),
        auditStatement(db, {
          businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'CUSTOMER_REPAYMENT', entityType: 'CUSTOMER', entityId: customerId,
          details: { receipt_number: receiptNumber, amount_cents: d.amount_cents, method: d.payment_method },
        }),
      ]);
      return { status: 201 as const, body: { payment_id: paymentId, receipt_number: receiptNumber, amount_cents: d.amount_cents, new_balance_cents: cust.outstanding_balance_cents - d.amount_cents } };
    });
    return c.json(result.body, result.status);
  } catch (err) {
    if (isConstraintError(err, 'UNIQUE') && d.idempotency_key) {
      const dup = await db.prepare(`SELECT * FROM customer_payments WHERE idempotency_key = ?`).bind(d.idempotency_key).first();
      if (dup) return c.json({ payment: dup, idempotent_replay: true }, 200);
    }
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'The balance changed while saving. Please try again.' }, 409);
    throw err;
  }
});

customerRoutes.get('/:id/statement', requirePermission('customers', 'view'), async (c) => {
  const customerId = c.req.param('id');
  const businessId = c.get('user').business_id;
  const [customer, invoices, payments, returns] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM customers WHERE id = ? AND business_id = ?`).bind(customerId, businessId).first(),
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
    c.env.DB.prepare(
      `SELECT sr.return_number, sr.total_refund_cents, sr.refund_method, sr.created_at, si.invoice_number FROM sales_returns sr JOIN sales_invoices si ON si.id = sr.invoice_id
       WHERE sr.customer_id = ? ORDER BY sr.created_at DESC LIMIT 50`
    )
      .bind(customerId)
      .all(),
  ]);
  if (!customer) return c.json({ error: 'Customer not found' }, 404);
  return c.json({ customer, invoices: invoices.results, payments: payments.results, returns: returns.results });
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
  const cust = await c.env.DB.prepare(`SELECT code, name, outstanding_balance_cents FROM customers WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(id, user.business_id)
    .first<{ code: string; name: string; outstanding_balance_cents: number }>();
  if (!cust) return c.json({ error: 'Customer not found' }, 404);
  if (id === 'cust_walkin') return c.json({ error: 'The walk-in customer is needed for billing and cannot be removed' }, 400);
  if (Number(cust.outstanding_balance_cents) > 0) return c.json({ error: 'This customer still owes money. Settle the balance first.' }, 409);
  await c.env.DB.prepare(`UPDATE customers SET is_active = 0, code = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`)
    .bind(`${cust.code}~del-${removedTag()}`, id, user.business_id)
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_CUSTOMER', entityType: 'CUSTOMER', entityId: id, details: { name: cust.name } });
  return c.json({ success: true });
});
