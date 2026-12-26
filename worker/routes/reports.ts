import { Hono } from 'hono';
import type { AppEnv, HonoVariables } from '../types';
import { requireAuth, requirePermission, resolveScopedBranchIds } from '../middleware/auth';
import { resolveDateRange } from './dashboard';

export const reportRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
reportRoutes.use('*', requireAuth);

// Dates are stored in UTC; reports are by Sri Lanka business day.
const LK = (col: string) => `date(${col}, '+5 hours', '+30 minutes')`;
const ACTIVE = `si.status <> 'VOIDED'`;

/**
 * Sales & profit report: invoices, sales made, returns, COGS (FIFO), expenses and net profit
 * for a date range, plus payment-method, daily, product and cashier breakdowns.
 */
reportRoutes.get('/sales', requirePermission('reports', 'view'), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);
  const ids = scoped.branchIds;
  const ph = ids.map(() => '?').join(',');
  const { from, to } = resolveDateRange(c.req.query('range') || 'today', c.req.query('from'), c.req.query('to'));
  const q = (c.req.query('q') || '').trim();
  const page = Math.max(1, Number(c.req.query('page') || 1));
  const pageSize = 25;
  const showProfit = Boolean(user.can_view_cost_and_profit);
  const db = c.env.DB;
  const inRange = `${LK('si.created_at')} BETWEEN date(?) AND date(?)`;

  const search = q ? `AND (si.invoice_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)` : '';
  const searchArgs = q ? [`%${q}%`, `%${q}%`, `%${q}%`] : [];

  const [summary, returns, expenses, payments, daily, products, cashiers, invCount, invoices] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS invoice_count,
                COALESCE(SUM(si.total_cents), 0) AS sales_cents,
                COALESCE(SUM(si.item_discount_cents + si.invoice_discount_cents + si.loyalty_discount_cents), 0) AS discount_cents,
                COALESCE(SUM(si.cogs_cents), 0) AS cogs_cents,
                COALESCE(SUM(si.gross_profit_cents), 0) AS gross_profit_cents,
                COALESCE(SUM(CASE WHEN si.payment_status <> 'PAID' THEN si.balance_due_cents ELSE 0 END), 0) AS credit_cents
         FROM sales_invoices si WHERE si.branch_id IN (${ph}) AND ${ACTIVE} AND ${inRange}`
      )
      .bind(...ids, from, to)
      .first<Record<string, number>>(),
    db
      .prepare(
        `SELECT COUNT(*) AS return_count, COALESCE(SUM(total_refund_cents), 0) AS refund_cents, COALESCE(SUM(cogs_reversed_cents), 0) AS cogs_reversed_cents
         FROM sales_returns sr WHERE sr.branch_id IN (${ph}) AND ${LK('sr.created_at')} BETWEEN date(?) AND date(?)`
      )
      .bind(...ids, from, to)
      .first<Record<string, number>>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_cents), 0) AS expense_cents FROM expenses e
         WHERE e.branch_id IN (${ph}) AND date(e.expense_date) BETWEEN date(?) AND date(?)`
      )
      .bind(...ids, from, to)
      .first<Record<string, number>>(),
    db
      .prepare(
        `SELECT ip.payment_method AS method, COUNT(*) AS count, COALESCE(SUM(ip.amount_cents), 0) AS amount_cents
         FROM invoice_payments ip JOIN sales_invoices si ON si.id = ip.invoice_id
         WHERE si.branch_id IN (${ph}) AND ${ACTIVE} AND ${inRange}
         GROUP BY ip.payment_method ORDER BY amount_cents DESC`
      )
      .bind(...ids, from, to)
      .all(),
    db
      .prepare(
        `SELECT ${LK('si.created_at')} AS day, COUNT(*) AS invoice_count, SUM(si.total_cents) AS sales_cents, SUM(si.gross_profit_cents) AS gross_profit_cents
         FROM sales_invoices si WHERE si.branch_id IN (${ph}) AND ${ACTIVE} AND ${inRange}
         GROUP BY day ORDER BY day DESC LIMIT 92`
      )
      .bind(...ids, from, to)
      .all(),
    db
      .prepare(
        `SELECT ii.product_id, MAX(ii.product_name_snapshot) AS name, SUM(ii.base_qty_milli - ii.returned_base_qty_milli) AS qty_milli,
                MAX(u.code) AS unit,
                SUM(ROUND(1.0 * ii.line_total_cents * (ii.base_qty_milli - ii.returned_base_qty_milli) / ii.base_qty_milli)) AS sales_cents,
                SUM(ROUND(1.0 * (ii.line_total_cents - ii.cogs_cents) * (ii.base_qty_milli - ii.returned_base_qty_milli) / ii.base_qty_milli)) AS profit_cents
         FROM invoice_items ii JOIN sales_invoices si ON si.id = ii.invoice_id
         JOIN products p ON p.id = ii.product_id LEFT JOIN units u ON u.id = p.base_unit_id
         WHERE si.branch_id IN (${ph}) AND ${ACTIVE} AND ${inRange}
         GROUP BY ii.product_id ORDER BY sales_cents DESC LIMIT 15`
      )
      .bind(...ids, from, to)
      .all(),
    db
      .prepare(
        `SELECT u.full_name AS cashier, COUNT(*) AS invoice_count, SUM(si.total_cents) AS sales_cents
         FROM sales_invoices si JOIN users u ON u.id = si.cashier_id
         WHERE si.branch_id IN (${ph}) AND ${ACTIVE} AND ${inRange}
         GROUP BY si.cashier_id ORDER BY sales_cents DESC`
      )
      .bind(...ids, from, to)
      .all(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM sales_invoices si LEFT JOIN customers c ON c.id = si.customer_id
         WHERE si.branch_id IN (${ph}) AND ${inRange} ${search}`
      )
      .bind(...ids, from, to, ...searchArgs)
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT si.id, si.invoice_number, si.created_at, si.total_cents, si.paid_cents, si.balance_due_cents, si.gross_profit_cents,
                si.payment_status, si.status, si.price_tier, b.name AS branch_name, c.name AS customer_name, c.phone AS customer_phone,
                u.full_name AS cashier_name, (SELECT COUNT(*) FROM invoice_items ii WHERE ii.invoice_id = si.id) AS item_count
         FROM sales_invoices si JOIN branches b ON b.id = si.branch_id
         LEFT JOIN customers c ON c.id = si.customer_id LEFT JOIN users u ON u.id = si.cashier_id
         WHERE si.branch_id IN (${ph}) AND ${inRange} ${search}
         ORDER BY si.created_at DESC LIMIT ? OFFSET ?`
      )
      .bind(...ids, from, to, ...searchArgs, pageSize, (page - 1) * pageSize)
      .all<Record<string, unknown>>(),
  ]);

  const s = summary || ({} as Record<string, number>);
  const r = returns || ({} as Record<string, number>);
  const netSales = Number(s.sales_cents || 0) - Number(r.refund_cents || 0);
  const netCogs = Number(s.cogs_cents || 0) - Number(r.cogs_reversed_cents || 0);
  const grossProfit = netSales - netCogs;
  const expenseCents = Number(expenses?.expense_cents || 0);

  const hideProfit = (rows: Record<string, unknown>[], keys: string[]) =>
    showProfit ? rows : rows.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k))));

  return c.json({
    range: { from, to },
    can_view_profit: showProfit,
    summary: {
      invoice_count: Number(s.invoice_count || 0),
      sales_cents: Number(s.sales_cents || 0),
      discount_cents: Number(s.discount_cents || 0),
      return_count: Number(r.return_count || 0),
      refund_cents: Number(r.refund_cents || 0),
      net_sales_cents: netSales,
      credit_outstanding_cents: Number(s.credit_cents || 0),
      average_bill_cents: Number(s.invoice_count || 0) ? Math.round(Number(s.sales_cents || 0) / Number(s.invoice_count)) : 0,
      ...(showProfit
        ? { cogs_cents: netCogs, gross_profit_cents: grossProfit, expense_cents: expenseCents, net_profit_cents: grossProfit - expenseCents }
        : {}),
    },
    payments: payments.results,
    daily: hideProfit(daily.results as Record<string, unknown>[], ['gross_profit_cents']),
    products: hideProfit(products.results as Record<string, unknown>[], ['profit_cents']),
    cashiers: cashiers.results,
    invoices: {
      total: Number(invCount?.n || 0),
      page,
      page_size: pageSize,
      rows: hideProfit(invoices.results, ['gross_profit_cents']),
    },
  });
});
