import { Hono } from 'hono';
import type { AppEnv, HonoVariables } from '../types';
import { requireAuth, requirePermission, resolveScopedBranchIds } from '../middleware/auth';
import { lkDay, todayColombo } from '../services/money';

export const dashboardRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
dashboardRoutes.use('*', requireAuth);

export function resolveDateRange(range: string, customFrom?: string, customTo?: string): { from: string; to: string } {
  const now = new Date(Date.now() + 5.5 * 3600_000); // Asia/Colombo
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const today = fmt(now);

  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday': {
      const y = new Date(now.getTime() - 86400_000);
      return { from: fmt(y), to: fmt(y) };
    }
    case 'week': {
      const w = new Date(now.getTime() - 6 * 86400_000);
      return { from: fmt(w), to: today };
    }
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
    case 'last_month': {
      const d1 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const d2 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      return { from: fmt(d1), to: fmt(d2) };
    }
    case 'quarter': {
      const q = new Date(now.getTime() - 90 * 86400_000);
      return { from: fmt(q), to: today };
    }
    case 'year':
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
    case 'custom':
      return { from: customFrom || '2020-01-01', to: customTo || today };
    default:
      return { from: '2020-01-01', to: today };
  }
}

dashboardRoutes.get('/executive', requirePermission('dashboard', 'view'), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);

  const branchIds = scoped.branchIds;
  if (branchIds.length === 0) return c.json({ kpis: {}, charts: {}, alerts: [] });

  const ph = branchIds.map(() => '?').join(',');
  const range = c.req.query('range') || 'all';
  const { from, to } = resolveDateRange(range, c.req.query('from'), c.req.query('to'));

  const today = todayColombo();
  // Sales minus returns, each on its own Sri Lanka day: the same rule the reports and the P&L use
  const NET = `(
    SELECT branch_id, ${lkDay('created_at')} AS day, total_cents AS rev, cogs_cents AS cogs, 1 AS n FROM sales_invoices WHERE status <> 'VOIDED'
    UNION ALL
    SELECT branch_id, ${lkDay('created_at')}, -total_refund_cents, -cogs_reversed_cents, 0 FROM sales_returns
  )`;

  const [
    salesAgg,
    todaySales,
    expensesAgg,
    receivables,
    payables,
    cashInHand,
    inventoryVal,
    counts,
    lowStock,
    pendingTransfers,
    overdueCredits,
    branchPerf,
    paymentMix,
    dailyTrend,
    topProducts,
    topCustomers,
    recentActivities,
  ] = await Promise.all([
    c.env.DB.prepare(
      `SELECT COALESCE(SUM(rev), 0) AS revenue_cents, COALESCE(SUM(cogs), 0) AS cogs_cents,
              COALESCE(SUM(rev - cogs), 0) AS gross_profit_cents, COALESCE(SUM(n), 0) AS invoice_count
       FROM ${NET} WHERE branch_id IN (${ph}) AND day BETWEEN date(?) AND date(?)`
    )
      .bind(...branchIds, from, to)
      .first<Record<string, number>>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(rev), 0) AS today_cents FROM ${NET} WHERE branch_id IN (${ph}) AND day = ?`
    )
      .bind(...branchIds, today)
      .first<{ today_cents: number }>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(amount_cents), 0) AS total_expenses_cents
       FROM expenses WHERE branch_id IN (${ph}) AND date(expense_date) BETWEEN date(?) AND date(?)`
    )
      .bind(...branchIds, from, to)
      .first<{ total_expenses_cents: number }>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(outstanding_balance_cents), 0) AS total_receivables_cents
       FROM customers WHERE business_id = ? AND is_active = 1`
    )
      .bind(user.business_id)
      .first<{ total_receivables_cents: number }>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(outstanding_balance_cents), 0) AS total_payables_cents
       FROM suppliers WHERE business_id = ? AND is_active = 1`
    )
      .bind(user.business_id)
      .first<{ total_payables_cents: number }>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(current_balance_cents), 0) AS cash_cents
       FROM financial_accounts WHERE branch_id IN (${ph}) AND account_type = 'CASH' AND is_active = 1`
    )
      .bind(...branchIds)
      .first<{ cash_cents: number }>(),

    c.env.DB.prepare(
      `SELECT COALESCE(SUM(CAST(remaining_qty_milli AS INTEGER) * unit_cost_cents / 1000), 0) AS inv_val_cents
       FROM inventory_batches WHERE branch_id IN (${ph}) AND remaining_qty_milli > 0`
    )
      .bind(...branchIds)
      .first<{ inv_val_cents: number }>(),

    c.env.DB.prepare(
      `SELECT
        (SELECT COUNT(*) FROM branches WHERE business_id = ? AND is_active = 1) AS active_branches,
        (SELECT COUNT(*) FROM users WHERE business_id = ? AND is_active = 1) AS active_employees`
    )
      .bind(user.business_id, user.business_id)
      .first<{ active_branches: number; active_employees: number }>(),

    c.env.DB.prepare(
      `SELECT p.id, p.sku, p.name, b.name AS branch_name, bi.on_hand_milli, p.reorder_level_milli, u.code AS unit_code
       FROM branch_inventory bi
       JOIN products p ON p.id = bi.product_id
       JOIN branches b ON b.id = bi.branch_id
       JOIN units u ON u.id = p.base_unit_id
       WHERE bi.branch_id IN (${ph}) AND p.is_active = 1 AND bi.on_hand_milli <= p.reorder_level_milli
       ORDER BY bi.on_hand_milli ASC LIMIT 200`
    )
      .bind(...branchIds)
      .all(),

    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM stock_transfers
       WHERE (source_branch_id IN (${ph}) OR destination_branch_id IN (${ph}))
         AND status IN ('REQUESTED', 'APPROVED', 'IN_TRANSIT', 'PARTIALLY_RECEIVED')`
    )
      .bind(...branchIds, ...branchIds)
      .first<{ cnt: number }>(),

    c.env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM sales_invoices
       WHERE branch_id IN (${ph}) AND balance_due_cents > 0 AND due_date < ?`
    )
      .bind(...branchIds, today)
      .first<{ cnt: number }>(),

    c.env.DB.prepare(
      `SELECT b.id, b.name, b.code,
              COALESCE(SUM(t.rev), 0) AS revenue_cents,
              COALESCE(SUM(t.rev - t.cogs), 0) AS gross_profit_cents,
              COALESCE(SUM(t.n), 0) AS invoices
       FROM branches b
       LEFT JOIN ${NET} t ON t.branch_id = b.id AND t.day BETWEEN date(?) AND date(?)
       WHERE b.id IN (${ph})
       GROUP BY b.id ORDER BY revenue_cents DESC`
    )
      .bind(from, to, ...branchIds)
      .all<Record<string, unknown>>(),

    c.env.DB.prepare(
      `SELECT payment_method AS method, COALESCE(SUM(amount_cents), 0) AS amount_cents, COUNT(*) AS count
       FROM invoice_payments
       WHERE branch_id IN (${ph}) AND ${lkDay('created_at')} BETWEEN date(?) AND date(?)
       GROUP BY payment_method`
    )
      .bind(...branchIds, from, to)
      .all(),

    c.env.DB.prepare(
      `SELECT * FROM (
         SELECT day, SUM(rev) AS revenue_cents, SUM(rev - cogs) AS profit_cents, SUM(n) AS invoices
         FROM ${NET} WHERE branch_id IN (${ph}) AND day BETWEEN date(?) AND date(?) GROUP BY day ORDER BY day DESC LIMIT 92
       ) ORDER BY day ASC`
    )
      .bind(...branchIds, from, to)
      .all<Record<string, unknown>>(),

    c.env.DB.prepare(
      `SELECT ii.product_id, ii.product_name_snapshot AS name,
              COALESCE(SUM(ROUND(1.0 * ii.line_total_cents * (ii.base_qty_milli - ii.returned_base_qty_milli) / ii.base_qty_milli)), 0) AS revenue_cents,
              COALESCE(SUM(ii.base_qty_milli - ii.returned_base_qty_milli), 0) AS qty_milli
       FROM invoice_items ii
       JOIN sales_invoices si ON si.id = ii.invoice_id
       WHERE si.branch_id IN (${ph}) AND si.status <> 'VOIDED' AND ${lkDay('si.created_at')} BETWEEN date(?) AND date(?)
       GROUP BY ii.product_id ORDER BY revenue_cents DESC LIMIT 6`
    )
      .bind(...branchIds, from, to)
      .all(),

    c.env.DB.prepare(
      `SELECT c.id, c.name, c.phone, c.customer_type,
              COALESCE(SUM(si.total_cents), 0) AS total_spent_cents,
              c.outstanding_balance_cents
       FROM customers c
       JOIN sales_invoices si ON si.customer_id = c.id
       WHERE si.branch_id IN (${ph}) AND si.status <> 'VOIDED'
       GROUP BY c.id ORDER BY total_spent_cents DESC LIMIT 6`
    )
      .bind(...branchIds)
      .all(),

    c.env.DB.prepare(
      `SELECT a.id, a.action, a.entity_type, a.created_at, u.full_name AS user_name, b.name AS branch_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN branches b ON b.id = a.branch_id
       WHERE a.business_id = ? AND (? = 1 OR a.branch_id IN (${ph}))
       ORDER BY a.created_at DESC LIMIT 10`
    )
      .bind(user.business_id, user.can_access_all_branches ? 1 : 0, ...branchIds)
      .all(),
  ]);

  const revenueCents = Number(salesAgg?.revenue_cents ?? 0);
  const grossProfitCents = Number(salesAgg?.gross_profit_cents ?? 0);
  const expensesCents = Number(expensesAgg?.total_expenses_cents ?? 0);
  const netProfitCents = grossProfitCents - expensesCents;

  const canSeeProfit = user.can_view_cost_and_profit;

  return c.json({
    filter: { from, to, branch_count: branchIds.length },
    kpis: {
      total_revenue_cents: revenueCents,
      today_sales_cents: Number(todaySales?.today_cents ?? 0),
      gross_profit_cents: canSeeProfit ? grossProfitCents : null,
      net_profit_cents: canSeeProfit ? netProfitCents : null,
      total_expenses_cents: canSeeProfit ? expensesCents : null,
      outstanding_credit_cents: Number(receivables?.total_receivables_cents ?? 0),
      supplier_payables_cents: canSeeProfit ? Number(payables?.total_payables_cents ?? 0) : null,
      cash_in_hand_cents: Number(cashInHand?.cash_cents ?? 0),
      inventory_value_cents: canSeeProfit ? Number(inventoryVal?.inv_val_cents ?? 0) : null,
      active_branches: Number(counts?.active_branches ?? 0),
      active_employees: Number(counts?.active_employees ?? 0),
      total_invoices: Number(salesAgg?.invoice_count ?? 0),
      low_stock_count: lowStock.results.length,
      pending_transfers: Number(pendingTransfers?.cnt ?? 0),
      overdue_payments: Number(overdueCredits?.cnt ?? 0),
    },
    charts: {
      branch_performance: branchPerf.results.map((b) =>
        canSeeProfit ? b : { ...b, gross_profit_cents: undefined }
      ),
      payment_methods: paymentMix.results,
      revenue_trend: dailyTrend.results.map((d) =>
        canSeeProfit ? d : { ...d, profit_cents: undefined }
      ),
      top_products: topProducts.results,
      top_customers: topCustomers.results,
    },
    low_stock_items: lowStock.results.slice(0, 12),
    recent_activities: recentActivities.results,
  });
});
