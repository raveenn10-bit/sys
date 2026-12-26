import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { financialTxnStatements, getDefaultBranchCashAccount } from '../services/accounting';
import { generateId, lkDay, todayColombo } from '../services/money';

export const accountingRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
accountingRoutes.use('*', requireAuth);

accountingRoutes.get('/summary', requirePermission('accounting', 'view'), async (c) => {
  const user = c.get('user');
  if (!user.can_view_cost_and_profit) {
    return c.json({ error: 'Forbidden: profit and financial reports require accounting clearance' }, 403);
  }
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);

  const ph = scoped.branchIds.map(() => '?').join(',');
  const fromDate = c.req.query('from') || '2000-01-01';
  const toDate = c.req.query('to') || '2099-12-31';

  const ledgerAgg = await c.env.DB.prepare(
    `SELECT txn_type, COALESCE(SUM(amount_cents), 0) AS total_cents
     FROM financial_transactions
     WHERE branch_id IN (${ph}) AND ${lkDay('txn_date')} BETWEEN date(?) AND date(?)
     GROUP BY txn_type`
  )
    .bind(...scoped.branchIds, fromDate, toDate)
    .all<{ txn_type: string; total_cents: number }>();

  const totals = new Map(ledgerAgg.results.map((r) => [r.txn_type, Number(r.total_cents)]));

  const grossSales = totals.get('SALE_REVENUE') ?? 0;
  const salesReturns = totals.get('SALE_RETURN_REVERSAL') ?? 0;
  const netSales = grossSales - salesReturns;

  const grossCogs = totals.get('COGS') ?? 0;
  const cogsReversal = totals.get('COGS_REVERSAL') ?? 0;
  const netCogs = grossCogs - cogsReversal;

  // Strictly consistent accounting rules
  const grossProfit = netSales - netCogs;
  const otherIncome = totals.get('OTHER_INCOME') ?? 0;
  const operatingExpenses = totals.get('OPERATING_EXPENSE') ?? 0;
  const netOperatingProfit = grossProfit + otherIncome - operatingExpenses;

  const creditCollections = totals.get('CUSTOMER_PAYMENT') ?? 0;
  const supplierPayments = totals.get('SUPPLIER_PAYMENT') ?? 0;

  const [accounts, expenses, categories, transactions, stockVal] = await Promise.all([
    c.env.DB.prepare(
      `SELECT fa.*, b.name AS branch_name FROM financial_accounts fa LEFT JOIN branches b ON b.id = fa.branch_id
       WHERE fa.business_id = ? AND (fa.branch_id IS NULL OR fa.branch_id IN (${ph}))`
    )
      .bind(user.business_id, ...scoped.branchIds)
      .all(),
    c.env.DB.prepare(
      `SELECT e.*, ec.name AS category_name, b.name AS branch_name
       FROM expenses e
       JOIN expense_categories ec ON ec.id = e.category_id
       JOIN branches b ON b.id = e.branch_id
       WHERE e.branch_id IN (${ph})
       ORDER BY e.expense_date DESC LIMIT 100`
    )
      .bind(...scoped.branchIds)
      .all(),
    c.env.DB.prepare(`SELECT * FROM expense_categories WHERE business_id = ? ORDER BY name`)
      .bind(user.business_id)
      .all(),
    c.env.DB.prepare(
      `SELECT ft.*, b.name AS branch_name FROM financial_transactions ft
       JOIN branches b ON b.id = ft.branch_id
       WHERE ft.branch_id IN (${ph})
       ORDER BY ft.txn_date DESC LIMIT 100`
    )
      .bind(...scoped.branchIds)
      .all(),
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(CAST(remaining_qty_milli AS INTEGER) * unit_cost_cents / 1000), 0) AS val
       FROM inventory_batches WHERE branch_id IN (${ph}) AND remaining_qty_milli > 0`
    )
      .bind(...scoped.branchIds)
      .first<{ val: number }>(),
  ]);

  return c.json({
    pnl: {
      gross_sales_cents: grossSales,
      sales_returns_cents: salesReturns,
      net_sales_cents: netSales,
      net_cogs_cents: netCogs,
      gross_profit_cents: grossProfit,
      other_income_cents: otherIncome,
      operating_expenses_cents: operatingExpenses,
      net_operating_profit_cents: netOperatingProfit,
      credit_collections_cents: creditCollections,
      supplier_payments_cents: supplierPayments,
      stock_valuation_cents: Number(stockVal?.val ?? 0),
    },
    accounts: accounts.results,
    expenses: expenses.results,
    expense_categories: categories.results,
    transactions: transactions.results,
  });
});

accountingRoutes.post('/expenses', requirePermission('accounting', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      category_id: z.string().min(1),
      financial_account_id: z.string().optional().nullable(),
      title: z.string().min(2),
      amount_cents: z.number().int().positive(),
      expense_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      payment_method: z.enum(['CASH', 'BANK_TRANSFER', 'CARD', 'CHEQUE']).default('CASH'),
      notes: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid expense payload' }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const db = c.env.DB;
  const id = generateId('exp');
  const expDate = d.expense_date || todayColombo();
  const cat = await db.prepare(`SELECT id FROM expense_categories WHERE id = ? AND business_id = ?`).bind(d.category_id, user.business_id).first();
  if (!cat) return c.json({ error: 'Unknown expense category' }, 400);
  let accId = d.financial_account_id ?? null;
  if (accId) {
    const acc = await db.prepare(`SELECT id FROM financial_accounts WHERE id = ? AND business_id = ? AND (branch_id IS NULL OR branch_id = ?)`).bind(accId, user.business_id, d.branch_id).first();
    if (!acc) return c.json({ error: 'That account does not belong to this branch' }, 400);
  } else if (d.payment_method !== 'CHEQUE') {
    accId = await getDefaultBranchCashAccount(db, d.branch_id, d.payment_method === 'CASH' ? 'CASH' : 'BANK');
  }

  await db.batch([
    db
      .prepare(
        `INSERT INTO expenses (id, branch_id, category_id, financial_account_id, title, amount_cents, expense_date, payment_method, notes, recorded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, d.branch_id, d.category_id, accId, d.title, d.amount_cents, expDate, d.payment_method, d.notes ?? null, user.id),
    // Posted on the expense date, so the P&L and the sales report agree
    ...financialTxnStatements(db, {
      businessId: user.business_id, branchId: d.branch_id, financialAccountId: accId, txnType: 'OPERATING_EXPENSE', direction: 'OUTFLOW', amountCents: d.amount_cents,
      referenceType: 'EXPENSE', referenceId: id, description: d.title, userId: user.id, txnDate: `${expDate} 06:30:00`,
    }),
    auditStatement(db, { businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'CREATE_EXPENSE', entityType: 'EXPENSE', entityId: id, details: { title: d.title, amount_cents: d.amount_cents, date: expDate } }),
  ]);

  return c.json({ id, title: d.title, amount_cents: d.amount_cents }, 201);
});
