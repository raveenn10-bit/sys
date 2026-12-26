import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, AuthUser, D1DatabaseLike, D1PreparedStatementLike, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  hasPermission,
  recordAuditLog,
  requireAnyPermission,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { StockError, isConstraintError, planStockIn, planStockOut, withStockRetry } from '../services/inventory';
import { accountDeltaStatement, financialTxnStatements, getDefaultBranchCashAccount, shiftCashStatement } from '../services/accounting';
import { getLoyaltyConfig, planEarn, planRedeem, planReturnReversal } from '../services/loyalty';
import { addDaysIso, applyBps, docNumber, generateId, mulQtyPriceCents } from '../services/money';

export const posRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
posRoutes.use('*', requireAuth);

const rs = (cents: number) => `Rs. ${(cents / 100).toFixed(2)}`;

/** Request problem with an HTTP status; thrown inside the retry loop, returned as JSON. */
class PosError extends Error {
  constructor(public status: 400 | 403 | 404 | 409, message: string) {
    super(message);
  }
}

const createInvoiceSchema = z.object({
  branch_id: z.string().min(1),
  customer_id: z.string().nullable().optional(),
  price_tier: z.enum(['RETAIL', 'WHOLESALE', 'MRP']).default('RETAIL'),
  items: z
    .array(
      z
        .object({
          product_id: z.string().min(1),
          variant_id: z.string().nullable().optional(),
          selling_unit_id: z.string().nullable().optional(),
          qty_milli: z.number().int().positive().max(1e12), // 1000 = 1 selling unit
          custom_base_qty_milli: z.number().int().positive().max(1e12).optional(), // custom quantity in base units, e.g. 350ml, 1.25L
          unit_price_cents: z.number().int().min(0).max(1e11).optional(),
          discount_type: z.enum(['FIXED', 'PERCENT']).default('FIXED'),
          discount_value: z.number().int().min(0).default(0), // cents if FIXED, bps if PERCENT
        })
        .refine((l) => l.discount_type === 'FIXED' || l.discount_value <= 10000, 'Discount cannot exceed 100%')
    )
    .min(1)
    .max(300),
  invoice_discount_type: z.enum(['FIXED', 'PERCENT']).default('FIXED'),
  invoice_discount_value: z.number().int().min(0).default(0),
  loyalty_phone: z.string().optional().nullable(),
  loyalty_points_to_redeem: z.number().int().min(0).default(0),
  payments: z
    .array(
      z.object({
        method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'CREDIT']),
        amount_cents: z.number().int().min(0),
        reference_number: z.string().optional().nullable(),
        cheque_number: z.string().optional().nullable(),
        cheque_bank: z.string().optional().nullable(),
        cheque_date: z.string().optional().nullable(),
      })
    )
    .min(1)
    .max(10),
  idempotency_key: z.string().min(6).optional(),
  notes: z.string().optional().nullable(),
}).refine((d) => d.invoice_discount_type === 'FIXED' || d.invoice_discount_value <= 10000, 'Discount cannot exceed 100%');

/** One invoice with everything a receipt needs. Cost and profit never leave the server for roles without clearance. */
async function loadInvoice(db: D1DatabaseLike, id: string, user: AuthUser) {
  const [inv, items, payments, returns] = await Promise.all([
    db
      .prepare(
        `SELECT si.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone,
                c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, u.full_name AS cashier_name
         FROM sales_invoices si JOIN branches b ON b.id = si.branch_id
         LEFT JOIN customers c ON c.id = si.customer_id LEFT JOIN users u ON u.id = si.cashier_id
         WHERE si.id = ? AND si.business_id = ?`
      )
      .bind(id, user.business_id)
      .first<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT ii.*, p.sku, un.code AS base_unit_code FROM invoice_items ii JOIN products p ON p.id = ii.product_id
         LEFT JOIN units un ON un.id = p.base_unit_id WHERE ii.invoice_id = ? ORDER BY ii.rowid`
      )
      .bind(id)
      .all<Record<string, unknown>>(),
    db.prepare(`SELECT * FROM invoice_payments WHERE invoice_id = ? ORDER BY rowid`).bind(id).all<Record<string, unknown>>(),
    db.prepare(`SELECT COALESCE(SUM(total_refund_cents), 0) AS n FROM sales_returns WHERE invoice_id = ?`).bind(id).first<{ n: number }>(),
  ]);
  if (!inv) return null;
  inv.refunded_cents = Number(returns?.n ?? 0);
  if (!user.can_view_cost_and_profit) {
    delete inv.cogs_cents;
    delete inv.gross_profit_cents;
    for (const it of items.results) delete it.cogs_cents;
  }
  return { invoice: inv, items: items.results, payments: payments.results };
}

/**
 * Creates one invoice. Everything (stock, FIFO batches, invoice number, invoice, lines, payments, points, credit
 * balance, drawer, ledger, audit) is written in a single atomic batch, so a failure or lost connection can never
 * leave a half-saved bill, and the same idempotency key can never produce a second one.
 */
posRoutes.post('/invoices', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const parsed = createInvoiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid invoice payload', details: parsed.error.flatten() }, 400);
  const d = parsed.data;

  const branchCheck = assertBranchAccess(user, d.branch_id);
  if (!branchCheck.ok) return c.json({ error: branchCheck.message }, 403);

  const replay = async () => {
    if (!d.idempotency_key) return null;
    const existing = await db
      .prepare(`SELECT id, branch_id FROM sales_invoices WHERE idempotency_key = ?`)
      .bind(d.idempotency_key)
      .first<{ id: string; branch_id: string }>();
    if (!existing) return null;
    if (existing.branch_id !== d.branch_id) throw new PosError(409, 'This bill key was already used at another branch');
    return { ...(await loadInvoice(db, existing.id, user)), idempotent_replay: true };
  };

  try {
    const existing = await replay();
    if (existing) return c.json(existing, 200);
    const invoiceId = await withStockRetry(() => createInvoice(db, user, d));
    return c.json(await loadInvoice(db, invoiceId, user), 201);
  } catch (err) {
    if (err instanceof PosError) return c.json({ error: err.message }, err.status);
    if (err instanceof StockError) return c.json({ error: err.message }, 409);
    if (isConstraintError(err, 'UNIQUE')) {
      // The same bill was submitted twice at the same moment: the first one won
      const existing = await replay();
      if (existing) return c.json(existing, 200);
    }
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'Stock, points or credit changed while saving. Please try again.' }, 409);
    throw err;
  }
});

async function createInvoice(db: D1DatabaseLike, user: AuthUser, d: z.infer<typeof createInvoiceSchema>): Promise<string> {
  const productIds = JSON.stringify([...new Set(d.items.map((i) => i.product_id))]);
  const unitIds = JSON.stringify([...new Set(d.items.map((i) => i.selling_unit_id).filter(Boolean))]);
  const [branch, biz, prods, sus, cust] = await Promise.all([
    db.prepare(`SELECT id FROM branches WHERE id = ? AND business_id = ? AND is_active = 1`).bind(d.branch_id, user.business_id).first(),
    db.prepare(`SELECT tax_enabled, tax_rate_bps FROM businesses WHERE id = ?`).bind(user.business_id).first<{ tax_enabled: number; tax_rate_bps: number }>(),
    db
      .prepare(
        `SELECT p.*, u.code AS base_unit_code, u.is_fractional AS unit_fractional FROM products p JOIN units u ON u.id = p.base_unit_id
         WHERE p.business_id = ? AND p.is_active = 1 AND p.id IN (SELECT value FROM json_each(?))`
      )
      .bind(user.business_id, productIds)
      .all<Record<string, unknown>>(),
    db.prepare(`SELECT * FROM product_selling_units WHERE id IN (SELECT value FROM json_each(?))`).bind(unitIds).all<Record<string, unknown>>(),
    d.customer_id
      ? db.prepare(`SELECT * FROM customers WHERE id = ? AND business_id = ?`).bind(d.customer_id, user.business_id).first<Record<string, unknown>>()
      : Promise.resolve(null),
  ]);
  if (!branch) throw new PosError(404, 'Active branch not found');
  if (d.customer_id && !cust) throw new PosError(404, 'Customer not found');

  const prodById = new Map(prods.results.map((p) => [String(p.id), p]));
  const suById = new Map(sus.results.map((s) => [String(s.id), s]));
  const canOverride = hasPermission(user, 'pos', 'approve');

  let subtotalCents = 0;
  let itemDiscountCents = 0;
  const lines = d.items.map((line) => {
    const prod = prodById.get(line.product_id);
    if (!prod) throw new PosError(404, `Product not found: ${line.product_id}`);
    const su = line.selling_unit_id ? suById.get(line.selling_unit_id) : null;
    if (line.selling_unit_id && (!su || su.product_id !== line.product_id)) throw new PosError(404, `Selling unit not found: ${line.selling_unit_id}`);

    const priced = su ?? { retail_cents: prod.default_retail_cents, wholesale_cents: prod.default_wholesale_cents, mrp_cents: prod.default_mrp_cents };
    const listPrice = Number(d.price_tier === 'WHOLESALE' ? priced.wholesale_cents : d.price_tier === 'MRP' ? priced.mrp_cents : priced.retail_cents);
    const unitPrice = line.unit_price_cents ?? listPrice;
    if (unitPrice !== listPrice && !canOverride) {
      throw new PosError(403, `PRICE_OVERRIDE_DENIED: ${prod.name} sells at ${rs(listPrice)}. Refresh prices or ask a manager.`);
    }
    if (unitPrice <= 0) throw new PosError(400, `PRICE_NOT_SET: Set a price for ${prod.name} first`);

    const qtyMilli = su ? line.qty_milli : (line.custom_base_qty_milli ?? line.qty_milli);
    const baseQty = su ? Math.round((line.qty_milli * Number(su.conversion_factor_milli)) / 1000) : qtyMilli;
    if (baseQty <= 0) throw new PosError(400, `Quantity is too small for ${prod.name}`);
    const fractionalOk = Number(prod.allow_fractional) === 1 || Number(prod.allow_custom_qty) === 1;
    if (!fractionalOk && qtyMilli % 1000 !== 0) {
      throw new PosError(400, `${prod.name} is sold in whole units only. Turn on fractional selling for this product to sell part quantities.`);
    }

    const gross = mulQtyPriceCents(qtyMilli, unitPrice);
    const disc = line.discount_type === 'PERCENT' ? applyBps(gross, line.discount_value) : Math.min(gross, line.discount_value);
    if (su && !canOverride && disc > applyBps(gross, Number(su.max_discount_bps ?? 10000))) {
      throw new PosError(403, `DISCOUNT_LIMIT: Discount on ${prod.name} is above the allowed limit`);
    }
    subtotalCents += gross;
    itemDiscountCents += disc;
    return {
      id: generateId('ii'), product_id: line.product_id, variant_id: line.variant_id ?? null, selling_unit_id: su ? String(su.id) : null,
      name: String(prod.name), unit: String(su ? su.label : prod.base_unit_code), qty: qtyMilli, base: baseQty, price: unitPrice, list: listPrice,
      dt: line.discount_type, dv: line.discount_value, dc: disc, total: gross - disc, cogs: 0,
    };
  });

  const afterItemDisc = subtotalCents - itemDiscountCents;
  const invoiceDiscountCents =
    d.invoice_discount_type === 'PERCENT' ? applyBps(afterItemDisc, d.invoice_discount_value) : Math.min(afterItemDisc, d.invoice_discount_value);
  const taxableBase = afterItemDisc - invoiceDiscountCents;
  const taxCents = Number(biz?.tax_enabled) === 1 ? applyBps(taxableBase, Number(biz?.tax_rate_bps)) : 0;

  const invoiceId = generateId('inv');
  const loyaltyCfg = await getLoyaltyConfig(db, user.business_id);
  let redeem: Awaited<ReturnType<typeof planRedeem>> = { points: 0, discountCents: 0, statements: [] };
  if (d.loyalty_points_to_redeem > 0) {
    if (!d.loyalty_phone) throw new PosError(400, 'Loyalty phone number required to redeem points');
    try {
      redeem = await planRedeem(db, loyaltyCfg, {
        branchId: d.branch_id, phone: d.loyalty_phone, invoiceId, pointsToRedeem: d.loyalty_points_to_redeem,
        maxDiscountCents: taxableBase + taxCents, userId: user.id,
      });
    } catch (err) {
      throw new PosError(400, err instanceof Error ? err.message : 'Loyalty redemption failed');
    }
  }
  const totalCents = taxableBase + taxCents - redeem.discountCents;

  // Change can only come out of cash, so card/bank/cheque are applied first and may not exceed the bill
  const paying = d.payments.filter((p) => p.method !== 'CREDIT' && p.amount_cents > 0).sort((a, b) => Number(a.method === 'CASH') - Number(b.method === 'CASH'));
  const nonCash = paying.filter((p) => p.method !== 'CASH').reduce((a, p) => a + p.amount_cents, 0);
  if (nonCash > totalCents) throw new PosError(400, 'Card, bank or cheque amount is more than the bill total');
  const tendered = paying.reduce((a, p) => a + p.amount_cents, 0);
  const paidCents = Math.min(totalCents, tendered);
  const balanceDue = totalCents - paidCents;

  let dueDate: string | null = null;
  let loyaltyPhone = d.loyalty_phone?.trim() || null;
  if (cust && !loyaltyPhone && cust.phone && String(cust.phone) !== '0770000000') loyaltyPhone = String(cust.phone);
  if (balanceDue > 0) {
    if (!cust) throw new PosError(400, 'A registered customer is required for credit or partial-payment sales');
    const limit = Number(cust.credit_limit_cents || 0);
    const current = Number(cust.outstanding_balance_cents || 0);
    if (Number(cust.is_active) !== 1 || limit <= 0 || current + balanceDue > limit) {
      throw new PosError(400, `CREDIT_LIMIT_EXCEEDED: Customer credit limit is ${rs(limit)}, current balance ${rs(current)}, requested credit ${rs(balanceDue)}`);
    }
    dueDate = addDaysIso(Number(cust.credit_period_days || 30));
  }

  const [stock, earn, shift, cashAcc, bankAcc] = await Promise.all([
    planStockOut(
      db,
      d.branch_id,
      lines.map((l) => ({ productId: l.product_id, variantId: l.variant_id, qtyBaseMilli: l.base })),
      { movementType: 'SALE', referenceType: 'INVOICE', referenceId: invoiceId, userId: user.id }
    ),
    loyaltyPhone && totalCents > 0
      ? planEarn(db, loyaltyCfg, {
          businessId: user.business_id, branchId: d.branch_id, phone: loyaltyPhone, customerId: d.customer_id, invoiceId, eligibleAmountCents: totalCents, userId: user.id,
        })
      : Promise.resolve({ points: 0, statements: [] as D1PreparedStatementLike[] }),
    db.prepare(`SELECT id FROM cashier_shifts WHERE user_id = ? AND branch_id = ? AND status = 'OPEN' LIMIT 1`).bind(user.id, d.branch_id).first<{ id: string }>(),
    getDefaultBranchCashAccount(db, d.branch_id, 'CASH'),
    getDefaultBranchCashAccount(db, d.branch_id, 'BANK'),
  ]);
  let cogs = 0;
  lines.forEach((l, i) => {
    l.cogs = stock.costs[i].totalCogsCents;
    cogs += l.cogs;
  });

  let left = totalCents;
  const payRows = paying.map((p) => {
    const amount = Math.min(left, p.amount_cents);
    left -= amount;
    return {
      id: generateId('ip'), m: p.method, a: amount, r: p.reference_number ?? null, cn: p.cheque_number ?? null, cb: p.cheque_bank ?? null,
      cd: p.cheque_date ?? null, cs: p.method === 'CHEQUE' ? 'RECEIVED' : null, acc: p.method === 'CASH' ? cashAcc : (bankAcc ?? cashAcc),
    };
  });
  const cashIn = payRows.filter((p) => p.m === 'CASH').reduce((a, p) => a + p.a, 0);
  const bankIn = payRows.filter((p) => p.m === 'CARD' || p.m === 'BANK_TRANSFER').reduce((a, p) => a + p.a, 0);
  const status = balanceDue === 0 ? 'PAID' : paidCents > 0 ? 'PARTIAL' : 'UNPAID';
  const x = (k: string) => `json_extract(j.value,'$.${k}')`;
  const overrides = lines.filter((l) => l.price !== l.list).map((l) => ({ product: l.name, list_cents: l.list, sold_cents: l.price }));

  const ledger = (type: 'SALE_REVENUE' | 'COGS', amount: number, label: string) =>
    db
      .prepare(
        `INSERT INTO financial_transactions (id, business_id, branch_id, txn_type, direction, amount_cents, reference_type, reference_id, description, created_by)
         SELECT ?, business_id, branch_id, ?, 'MEMO', ?, 'INVOICE', id, ? || invoice_number, cashier_id FROM sales_invoices WHERE id = ?`
      )
      .bind(generateId('ftx'), type, amount, label, invoiceId);

  const statements: D1PreparedStatementLike[] = [
    ...stock.statements,
    db.prepare(`UPDATE branches SET invoice_seq = invoice_seq + 1 WHERE id = ?`).bind(d.branch_id),
    db
      .prepare(
        // payment_status turns into an invalid value (aborting the batch) if the credit limit was used up in the meantime
        `INSERT INTO sales_invoices (
          id, business_id, branch_id, invoice_number, shift_id, customer_id, cashier_id, price_tier,
          subtotal_cents, item_discount_cents, invoice_discount_cents, tax_cents, loyalty_discount_cents,
          total_cents, paid_cents, balance_due_cents, change_cents, cogs_cents, gross_profit_cents,
          payment_status, status, due_date, loyalty_points_earned, loyalty_points_redeemed, idempotency_key, notes
        ) SELECT ?, ?, b.id, b.invoice_prefix || '-' || b.invoice_seq, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          CASE WHEN ? = 0 OR EXISTS (SELECT 1 FROM customers cu WHERE cu.id = ? AND cu.outstanding_balance_cents + ? <= cu.credit_limit_cents) THEN ? ELSE 'LIMIT' END,
          'COMPLETED', ?, ?, ?, ?, ? FROM branches b WHERE b.id = ?`
      )
      .bind(
        invoiceId, user.business_id, shift?.id ?? null, d.customer_id ?? null, user.id, d.price_tier,
        subtotalCents, itemDiscountCents, invoiceDiscountCents, taxCents, redeem.discountCents,
        totalCents, paidCents, balanceDue, tendered - paidCents, cogs, totalCents - cogs,
        balanceDue, d.customer_id ?? null, balanceDue, status,
        dueDate, earn.points, redeem.points, d.idempotency_key ?? null, d.notes ?? null, d.branch_id
      ),
    db
      .prepare(
        `INSERT INTO invoice_items (id, invoice_id, product_id, variant_id, selling_unit_id, product_name_snapshot, unit_label_snapshot,
           qty_milli, base_qty_milli, unit_price_cents, discount_type, discount_value, discount_cents, line_total_cents, cogs_cents)
         SELECT ${x('id')}, ?2, ${x('product_id')}, ${x('variant_id')}, ${x('selling_unit_id')}, ${x('name')}, ${x('unit')},
           ${x('qty')}, ${x('base')}, ${x('price')}, ${x('dt')}, ${x('dv')}, ${x('dc')}, ${x('total')}, ${x('cogs')} FROM json_each(?1) j`
      )
      .bind(JSON.stringify(lines), invoiceId),
    ledger('SALE_REVENUE', totalCents, 'POS Invoice '),
    auditStatement(db, {
      businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'CREATE_INVOICE', entityType: 'INVOICE', entityId: invoiceId,
      details: {
        total_cents: totalCents, payment_status: status, discount_cents: itemDiscountCents + invoiceDiscountCents,
        ...(overrides.length ? { price_overrides: overrides } : {}),
      },
    }),
    ...redeem.statements,
    ...earn.statements,
  ];
  if (payRows.length) {
    statements.push(
      db
        .prepare(
          `INSERT INTO invoice_payments (id, invoice_id, branch_id, customer_id, payment_method, amount_cents, reference_number,
             cheque_number, cheque_bank, cheque_date, cheque_status, financial_account_id, received_by)
           SELECT ${x('id')}, ?2, ?3, ?4, ${x('m')}, ${x('a')}, ${x('r')}, ${x('cn')}, ${x('cb')}, ${x('cd')}, ${x('cs')}, ${x('acc')}, ?5 FROM json_each(?1) j`
        )
        .bind(JSON.stringify(payRows), invoiceId, d.branch_id, d.customer_id ?? null, user.id)
    );
  }
  if (cogs > 0) statements.push(ledger('COGS', cogs, 'FIFO COGS for Invoice '));
  if (cashIn > 0 && cashAcc) statements.push(accountDeltaStatement(db, cashAcc, cashIn));
  if (cashIn > 0) statements.push(shiftCashStatement(db, user.id, d.branch_id, cashIn));
  if (bankIn > 0 && (bankAcc ?? cashAcc)) statements.push(accountDeltaStatement(db, (bankAcc ?? cashAcc) as string, bankIn));
  if (balanceDue > 0) {
    statements.push(
      db.prepare(`UPDATE customers SET outstanding_balance_cents = outstanding_balance_cents + ?, updated_at = datetime('now') WHERE id = ?`).bind(balanceDue, d.customer_id)
    );
  }
  await db.batch(statements);
  return invoiceId;
}

posRoutes.get('/invoices', requireAnyPermission(['pos', 'view'], ['reports', 'view']), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);
  const q = (c.req.query('q') || '').trim();
  const rows = await c.env.DB.prepare(
    `SELECT si.*, b.name AS branch_name, c.name AS customer_name, c.phone AS customer_phone, u.full_name AS cashier_name
     FROM sales_invoices si
     JOIN branches b ON b.id = si.branch_id
     LEFT JOIN customers c ON c.id = si.customer_id
     LEFT JOIN users u ON u.id = si.cashier_id
     WHERE si.branch_id IN (SELECT value FROM json_each(?1)) AND (?2 = '' OR si.invoice_number LIKE ?3 OR c.name LIKE ?3 OR c.phone LIKE ?3)
     ORDER BY si.created_at DESC, si.rowid DESC LIMIT 100`
  )
    .bind(JSON.stringify(scoped.branchIds), q, `%${q}%`)
    .all<Record<string, unknown>>();

  if (!user.can_view_cost_and_profit) {
    for (const r of rows.results) {
      delete r.cogs_cents;
      delete r.gross_profit_cents;
    }
  }
  return c.json({ invoices: rows.results });
});

posRoutes.get('/invoices/:id', requireAnyPermission(['pos', 'view'], ['reports', 'view']), async (c) => {
  const user = c.get('user');
  const data = await loadInvoice(c.env.DB, c.req.param('id') ?? '', user);
  if (!data) return c.json({ error: 'Invoice not found' }, 404);
  const check = assertBranchAccess(user, String(data.invoice.branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);
  return c.json(data);
});

/**
 * Sales return. The refund is the customer's real share of the bill (after bill discount, tax and points).
 * Any unpaid credit on the invoice is cancelled first; only money that was actually paid is handed back.
 */
const returnSchema = z.object({
  invoice_id: z.string().min(1),
  refund_method: z.enum(['CASH', 'CREDIT_NOTE', 'BANK_TRANSFER', 'EXCHANGE']),
  reason: z.string().trim().min(2),
  idempotency_key: z.string().min(6).optional(),
  items: z
    .array(
      z.object({
        invoice_item_id: z.string().min(1),
        return_base_qty_milli: z.number().int().positive(),
        restock_condition: z.enum(['GOOD', 'DAMAGED', 'WASTAGE']).default('GOOD'),
      })
    )
    .min(1)
    .max(300)
    .refine((a) => new Set(a.map((i) => i.invoice_item_id)).size === a.length, 'Each invoice line may appear once'),
});

posRoutes.post('/returns', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const parsed = returnSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid sales return payload' }, 400);
  const d = parsed.data;
  const replay = async () =>
    d.idempotency_key
      ? db
          .prepare(`SELECT id AS return_id, return_number, total_refund_cents, loyalty_points_reversed FROM sales_returns WHERE idempotency_key = ? AND invoice_id = ?`)
          .bind(d.idempotency_key, d.invoice_id)
          .first()
      : null;
  try {
    const done = await replay();
    if (done) return c.json({ ...done, idempotent_replay: true });
    return c.json(await withStockRetry(() => createReturn(db, user, d)), 201);
  } catch (err) {
    if (err instanceof PosError) return c.json({ error: err.message }, err.status);
    if (isConstraintError(err, 'UNIQUE')) {
      const done = await replay();
      if (done) return c.json({ ...done, idempotent_replay: true });
    }
    if (isConstraintError(err, 'CHECK')) return c.json({ error: 'This invoice changed while saving the return. Please try again.' }, 409);
    throw err;
  }
});

async function createReturn(db: D1DatabaseLike, user: AuthUser, d: z.infer<typeof returnSchema>) {
  const inv = await db.prepare(`SELECT * FROM sales_invoices WHERE id = ? AND business_id = ?`).bind(d.invoice_id, user.business_id).first<Record<string, unknown>>();
  if (!inv) throw new PosError(404, 'Invoice not found');
  const branchId = String(inv.branch_id);
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) throw new PosError(403, check.message);
  if (inv.status === 'VOIDED' || inv.status === 'RETURNED') throw new PosError(400, 'This invoice was already fully returned');

  const [itemsRes, prev] = await Promise.all([
    db.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY rowid`).bind(d.invoice_id).all<Record<string, unknown>>(),
    db.prepare(`SELECT COALESCE(SUM(total_refund_cents), 0) AS n FROM sales_returns WHERE invoice_id = ?`).bind(d.invoice_id).first<{ n: number }>(),
  ]);
  const items = itemsRes.results;
  const byId = new Map(items.map((i) => [String(i.id), i]));
  const invoiceTotal = Number(inv.total_cents);
  const linesTotal = items.reduce((a, i) => a + Number(i.line_total_cents), 0);
  const returnId = generateId('ret');
  const returnNumber = docNumber('RET');

  const work = d.items.map((r) => {
    const item = byId.get(r.invoice_item_id);
    if (!item) throw new PosError(404, `Invoice item not found: ${r.invoice_item_id}`);
    const sold = Number(item.base_qty_milli);
    const before = Number(item.returned_base_qty_milli);
    const after = before + r.return_base_qty_milli;
    if (after > sold) throw new PosError(400, 'Return quantity exceeds original sold quantity');
    // Cumulative rounding: several part returns always add up to the line's full value
    const share = (value: number, qty: number) => Math.round((value * qty) / sold);
    const lineValue = linesTotal > 0 ? (invoiceTotal * Number(item.line_total_cents)) / linesTotal : 0;
    const good = r.restock_condition === 'GOOD';
    return {
      id: generateId('sri'), item: r.invoice_item_id, p: String(item.product_id), v: (item.variant_id as string | null) ?? null, q: r.return_base_qty_milli,
      c: r.restock_condition, r: share(lineValue, after) - share(lineValue, before),
      // Damaged goods do not come back into stock, so their cost stays in the P&L
      g: good ? share(Number(item.cogs_cents), after) - share(Number(item.cogs_cents), before) : 0,
    };
  });
  const returnedNow = new Map(work.map((w) => [w.item, w.q]));
  const fullyReturned = items.every((i) => Number(i.returned_base_qty_milli) + (returnedNow.get(String(i.id)) ?? 0) >= Number(i.base_qty_milli));

  const refundable = Math.max(0, invoiceTotal - Number(prev?.n ?? 0));
  let refund = work.reduce((a, w) => a + w.r, 0);
  const target = fullyReturned ? refundable : Math.min(refund, refundable);
  if (target !== refund) {
    work[work.length - 1].r += target - refund;
    refund = target;
  }
  const cogsReversed = work.reduce((a, w) => a + w.g, 0);

  const balance = Number(inv.balance_due_cents);
  const creditCancelled = Math.min(balance, refund);
  const payout = refund - creditCancelled;
  if (d.refund_method === 'CREDIT_NOTE' && payout > 0) {
    throw new PosError(400, `Only ${rs(creditCancelled)} is still owed on this invoice. Refund the paid part by cash, bank or exchange.`);
  }
  const newBalance = balance - creditCancelled;
  const payStatus = fullyReturned ? 'REFUNDED' : newBalance === 0 ? 'PAID' : Number(inv.paid_cents) > 0 ? 'PARTIAL' : 'UNPAID';

  const [loyalty, account] = await Promise.all([
    planReturnReversal(db, { branchId, invoiceId: d.invoice_id, returnId, refundRatio: invoiceTotal > 0 ? refund / invoiceTotal : 0, userId: user.id }),
    d.refund_method === 'CASH' || d.refund_method === 'BANK_TRANSFER'
      ? getDefaultBranchCashAccount(db, branchId, d.refund_method === 'CASH' ? 'CASH' : 'BANK')
      : Promise.resolve(null),
  ]);
  const x = (k: string) => `json_extract(j.value,'$.${k}')`;
  const json = JSON.stringify(work);
  const base = { businessId: user.business_id, branchId, referenceType: 'SALES_RETURN', referenceId: returnId, userId: user.id };
  const restock = work.filter((w) => w.c === 'GOOD');

  await db.batch([
    db
      .prepare(
        `INSERT INTO sales_returns (id, branch_id, invoice_id, return_number, customer_id, refund_method,
           total_refund_cents, cogs_reversed_cents, loyalty_points_reversed, reason, idempotency_key, processed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        returnId, branchId, d.invoice_id, returnNumber, inv.customer_id ?? null, d.refund_method, refund, cogsReversed, loyalty.points, d.reason, d.idempotency_key ?? null, user.id
      ),
    // Quantity becomes 0 (CHECK > 0 aborts the batch) if the same goods were already returned in the meantime
    db
      .prepare(
        `INSERT INTO sales_return_items (id, sales_return_id, invoice_item_id, product_id, return_base_qty_milli, restock_condition, refund_cents, cogs_reversed_cents)
         SELECT ${x('id')}, ?2, ii.id, ii.product_id, CASE WHEN ii.returned_base_qty_milli + ${x('q')} <= ii.base_qty_milli THEN ${x('q')} ELSE 0 END, ${x('c')}, ${x('r')}, ${x('g')}
         FROM json_each(?1) j JOIN invoice_items ii ON ii.id = ${x('item')}`
      )
      .bind(json, returnId),
    db
      .prepare(
        `UPDATE invoice_items SET returned_base_qty_milli = returned_base_qty_milli + (SELECT ${x('q')} FROM json_each(?1) j WHERE ${x('item')} = invoice_items.id)
         WHERE id IN (SELECT json_extract(value,'$.item') FROM json_each(?1))`
      )
      .bind(json),
    db
      .prepare(
        `UPDATE sales_invoices SET status = CASE WHEN balance_due_cents = ? THEN ? ELSE 'STALE' END, balance_due_cents = ?, payment_status = ? WHERE id = ?`
      )
      .bind(balance, fullyReturned ? 'RETURNED' : 'PARTIALLY_RETURNED', newBalance, payStatus, d.invoice_id),
    ...(creditCancelled > 0 && inv.customer_id
      ? [
          db
            .prepare(`UPDATE customers SET outstanding_balance_cents = MAX(0, outstanding_balance_cents - ?), updated_at = datetime('now') WHERE id = ?`)
            .bind(creditCancelled, inv.customer_id),
        ]
      : []),
    ...(restock.length
      ? planStockIn(
          db,
          branchId,
          restock.map((w) => ({
            productId: w.p, variantId: w.v, qtyBaseMilli: w.q, unitCostCents: Math.round((w.g * 1000) / w.q), batchNumber: returnNumber,
          })),
          { movementType: 'SALE_RETURN', referenceType: 'SALES_RETURN', referenceId: returnId, notes: `Restocked from ${returnNumber}`, userId: user.id }
        )
      : []),
    ...loyalty.statements,
    ...financialTxnStatements(db, {
      ...base, txnType: 'SALE_RETURN_REVERSAL', direction: 'MEMO', amountCents: creditCancelled, description: `Sales Return ${returnNumber}: credit cancelled (${d.reason})`,
    }),
    ...financialTxnStatements(db, {
      ...base, financialAccountId: account, txnType: 'SALE_RETURN_REVERSAL', direction: account ? 'OUTFLOW' : 'MEMO', amountCents: payout, description: `Sales Return ${returnNumber} (${d.reason})`,
    }),
    ...financialTxnStatements(db, { ...base, txnType: 'COGS_REVERSAL', direction: 'MEMO', amountCents: cogsReversed, description: `COGS Reversal for ${returnNumber}` }),
    ...(d.refund_method === 'CASH' && payout > 0 ? [shiftCashStatement(db, user.id, branchId, -payout)] : []),
    auditStatement(db, {
      businessId: user.business_id, branchId, userId: user.id, action: 'SALES_RETURN', entityType: 'INVOICE', entityId: d.invoice_id,
      details: { return_number: returnNumber, invoice_number: inv.invoice_number, refund_cents: refund, paid_out_cents: payout, credit_cancelled_cents: creditCancelled, method: d.refund_method, reason: d.reason },
    }),
  ]);

  return {
    return_id: returnId, return_number: returnNumber, total_refund_cents: refund, paid_out_cents: payout, credit_cancelled_cents: creditCancelled,
    loyalty_points_reversed: loyalty.points, ...(user.can_view_cost_and_profit ? { cogs_reversed_cents: cogsReversed } : {}),
  };
}

// Held Bills CRUD
posRoutes.get('/held-bills', requirePermission('pos', 'view'), async (c) => {
  const user = c.get('user');
  const branchId = c.req.query('branch_id') || user.default_branch_id || '';
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) return c.json({ error: check.message }, 403);
  const rows = await c.env.DB.prepare(
    `SELECT * FROM held_bills WHERE branch_id = ? ORDER BY created_at DESC`
  )
    .bind(branchId)
    .all();
  return c.json({ held_bills: rows.results });
});

posRoutes.post('/held-bills', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const body = z
    .object({
      branch_id: z.string().min(1),
      customer_id: z.string().nullable().optional(),
      label: z.string().min(1),
      payload: z.unknown(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid held bill' }, 400);

  const check = assertBranchAccess(user, body.data.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const id = generateId('hld');
  await c.env.DB.prepare(
    `INSERT INTO held_bills (id, branch_id, user_id, customer_id, label, payload_json) VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, body.data.branch_id, user.id, body.data.customer_id ?? null, body.data.label, JSON.stringify(body.data.payload))
    .run();
  return c.json({ id }, 201);
});

posRoutes.delete('/held-bills/:id', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const bill = await c.env.DB.prepare(`SELECT branch_id, label FROM held_bills WHERE id = ?`).bind(id).first<{ branch_id: string; label: string }>();
  if (!bill) return c.json({ error: 'Held bill not found' }, 404);
  const check = assertBranchAccess(user, bill.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);
  await c.env.DB.prepare(`DELETE FROM held_bills WHERE id = ?`).bind(id).run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, branchId: bill.branch_id, userId: user.id, action: 'DELETE_HELD_BILL', entityType: 'HELD_BILL', entityId: id, details: { label: bill.label } });
  return c.json({ success: true });
});
