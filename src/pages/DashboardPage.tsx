import React, { useEffect, useState } from 'react';
import {
  TrendingUp,
  Wallet,
  CreditCard,
  AlertTriangle,
  Building2,
  Users,
  FileText,
  Package,
  ArrowLeftRight,
  Landmark,
  Calendar,
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
} from 'recharts';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr, formatQtyMilli } from '../lib/format';
import { AnimatedCounter, Badge, Card, Skeleton } from '../components/ui';

const DATE_RANGES = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'quarter', label: 'Last 3 Months' },
  { id: 'year', label: 'This Year' },
];

const PIE_COLORS = ['#2563EB', '#D6AE65', '#16A34A', '#F59E0B', '#8B5CF6'];

export function DashboardPage({ selectedBranchId }: { selectedBranchId: string }) {
  const [range, setRange] = useState('all');
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch(`/api/dashboard/executive?branch_id=${encodeURIComponent(selectedBranchId)}&range=${range}`)
      .then((res) => {
        if (active) setData(res);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedBranchId, range]);

  if (loading || !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }

  const kpis = (data.kpis || {}) as Record<string, number | null>;
  const charts = (data.charts || {}) as Record<string, Record<string, unknown>[]>;
  const lowStock = (data.low_stock_items || []) as Record<string, unknown>[];
  const activities = (data.recent_activities || []) as Record<string, unknown>[];

  const kpiCards = [
    { label: 'Total Revenue', val: kpis.total_revenue_cents ?? 0, isMoney: true, icon: TrendingUp, accent: 'text-blue-600 dark:text-blue-400' },
    { label: "Today's Sales", val: kpis.today_sales_cents ?? 0, isMoney: true, icon: Calendar, accent: 'text-emerald-600 dark:text-emerald-400' },
    ...(kpis.gross_profit_cents !== null
      ? [
          { label: 'Gross Profit (FIFO)', val: kpis.gross_profit_cents, isMoney: true, icon: Landmark, accent: 'text-gold-600 dark:text-gold-400' },
          { label: 'Net Operating Profit', val: kpis.net_profit_cents ?? 0, isMoney: true, icon: Wallet, accent: 'text-emerald-600 dark:text-emerald-400' },
        ]
      : []),
    { label: 'Customer Receivables', val: kpis.outstanding_credit_cents ?? 0, isMoney: true, icon: CreditCard, accent: 'text-amber-600 dark:text-amber-400' },
    ...(kpis.supplier_payables_cents !== null
      ? [{ label: 'Supplier Payables', val: kpis.supplier_payables_cents, isMoney: true, icon: FileText, accent: 'text-red-600 dark:text-red-400' }]
      : []),
    { label: 'Cash in Hand', val: kpis.cash_in_hand_cents ?? 0, isMoney: true, icon: Wallet, accent: 'text-blue-600 dark:text-blue-400' },
    ...(kpis.inventory_value_cents !== null
      ? [{ label: 'FIFO Stock Valuation', val: kpis.inventory_value_cents, isMoney: true, icon: Package, accent: 'text-gold-600 dark:text-gold-400' }]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header & Global Date Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-navy-900 dark:text-white">Super Admin Executive Dashboard</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Live database intelligence • {kpis.active_branches} Active Branches • {kpis.active_employees} Active Team Members • {kpis.total_invoices} Invoices
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 bg-white dark:bg-navy-900 p-1 rounded-xl border border-slate-200 dark:border-navy-700">
          {DATE_RANGES.map((r) => (
            <button
              key={r.id}
              onClick={() => setRange(r.id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                range === r.id
                  ? 'bg-navy-900 text-gold-400 dark:bg-gold-500 dark:text-navy-950'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-navy-800'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpiCards.map((c) => {
          const Icon = c.icon;
          return (
            <Card key={c.label} className="p-5 hover:border-gold-500/50 transition-colors">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  {c.label}
                </span>
                <div className={`p-2 rounded-xl bg-slate-100 dark:bg-navy-800 ${c.accent}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="font-display text-2xl font-bold text-navy-900 dark:text-white">
                <AnimatedCounter value={c.val} formatter={(v) => (c.isMoney ? formatLkr(v) : String(v))} />
              </div>
            </Card>
          );
        })}
      </div>

      {/* Operational Alert Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 flex items-center gap-3 border-l-4 border-l-amber-500">
          <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
          <div>
            <div className="text-sm font-bold">{kpis.low_stock_count} Low Stock Products</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Below branch reorder level</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3 border-l-4 border-l-blue-500">
          <ArrowLeftRight className="w-5 h-5 text-blue-500 shrink-0" />
          <div>
            <div className="text-sm font-bold">{kpis.pending_transfers} Pending Stock Transfers</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Awaiting dispatch or receiving</div>
          </div>
        </Card>
        <Card className="p-4 flex items-center gap-3 border-l-4 border-l-red-500">
          <CreditCard className="w-5 h-5 text-red-500 shrink-0" />
          <div>
            <div className="text-sm font-bold">{kpis.overdue_payments} Overdue Credit Invoices</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Past customer credit due date</div>
          </div>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-8 p-5">
          <h3 className="font-display font-bold text-base mb-4">Revenue & Gross Profit Trend (LKR)</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={(charts.revenue_trend || []).map((d) => ({
                  day: String(d.day),
                  revenue: Number(d.revenue_cents || 0) / 100,
                  profit: Number(d.profit_cents || 0) / 100,
                }))}
              >
                <defs>
                  <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563EB" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#2563EB" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="profGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#D6AE65" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#D6AE65" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => `Rs. ${v.toLocaleString('en-LK')}`} />
                <Area type="monotone" dataKey="revenue" name="Revenue" stroke="#2563EB" fill="url(#revGrad)" strokeWidth={2.5} />
                {kpis.gross_profit_cents !== null && (
                  <Area type="monotone" dataKey="profit" name="Gross Profit" stroke="#D6AE65" fill="url(#profGrad)" strokeWidth={2.5} />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-4 p-5">
          <h3 className="font-display font-bold text-base mb-4">Payment Method Analysis</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={(charts.payment_methods || []).map((m) => ({
                    name: String(m.method),
                    value: Number(m.amount_cents || 0) / 100,
                  }))}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={55}
                  outerRadius={88}
                  paddingAngle={4}
                >
                  {(charts.payment_methods || []).map((_, idx) => (
                    <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(v: number) => `Rs. ${v.toLocaleString('en-LK')}`} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      {/* Branch Comparison & Low Stock / Activities */}
      <div className="grid lg:grid-cols-12 gap-6">
        <Card className="lg:col-span-6 p-5">
          <h3 className="font-display font-bold text-base mb-4 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-gold-500" /> Branch Performance Comparison
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={(charts.branch_performance || []).map((b) => ({
                  name: String(b.code),
                  revenue: Number(b.revenue_cents || 0) / 100,
                  profit: Number(b.gross_profit_cents || 0) / 100,
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.18} />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v: number) => `Rs. ${v.toLocaleString('en-LK')}`} />
                <Bar dataKey="revenue" name="Revenue" fill="#142D4E" radius={[6, 6, 0, 0]} />
                {kpis.gross_profit_cents !== null && <Bar dataKey="profit" name="Gross Profit" fill="#D6AE65" radius={[6, 6, 0, 0]} />}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="lg:col-span-6 p-5">
          <h3 className="font-display font-bold text-base mb-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" /> Low Stock & Reorder Alerts
          </h3>
          {lowStock.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">All branch inventory levels are above reorder thresholds.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {lowStock.map((it, idx) => (
                <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-navy-800/60 text-xs">
                  <div>
                    <div className="font-semibold">{String(it.name)}</div>
                    <div className="text-slate-500 dark:text-slate-400">
                      {String(it.branch_name)} • SKU {String(it.sku)}
                    </div>
                  </div>
                  <Badge tone="danger">
                    {formatQtyMilli(Number(it.on_hand_milli), String(it.unit_code))}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Top Customers & Recent Activities */}
      <div className="grid lg:grid-cols-2 gap-6">
        <Card className="p-5">
          <h3 className="font-display font-bold text-base mb-3 flex items-center gap-2">
            <Users className="w-4 h-4 text-gold-500" /> Top Customers
          </h3>
          <div className="space-y-2">
            {(charts.top_customers || []).map((c, idx) => (
              <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-navy-800/50 text-xs">
                <div>
                  <div className="font-semibold">{String(c.name)}</div>
                  <div className="text-slate-500">{String(c.phone)} • {String(c.customer_type)}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold text-navy-900 dark:text-white">{formatLkr(Number(c.total_spent_cents))}</div>
                  {Number(c.outstanding_balance_cents) > 0 && (
                    <div className="text-[10px] text-amber-600 dark:text-amber-400">
                      Due: {formatLkr(Number(c.outstanding_balance_cents))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="font-display font-bold text-base mb-3">Recent System Activity</h3>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {activities.map((a, idx) => (
              <div key={idx} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-navy-800/50 text-xs">
                <div>
                  <span className="font-semibold text-navy-900 dark:text-gold-300">{String(a.action)}</span>
                  <span className="text-slate-500 ml-2">{String(a.user_name || 'System')}</span>
                </div>
                <span className="text-[10px] text-slate-400">{formatDateTimeLK(String(a.created_at))}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
