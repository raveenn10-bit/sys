import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { BarChart3, Download, FileText, Printer, Receipt, Search, TrendingUp, Wallet, Undo2, ChevronLeft, ChevronRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr, formatQtyMilli } from '../lib/format';
import { Badge, Button, Card, Skeleton, useToast } from '../components/ui';
import { InvoicePrintModal, type PrintableInvoiceData } from '../components/InvoicePrintModal';

type Row = Record<string, unknown>;
type Report = {
  range: { from: string; to: string };
  can_view_profit: boolean;
  summary: Record<string, number>;
  payments: Row[];
  daily: Row[];
  products: Row[];
  cashiers: Row[];
  invoices: { total: number; page: number; page_size: number; rows: Row[] };
};

const RANGES: Array<[string, string]> = [
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['week', 'This Week'],
  ['month', 'This Month'],
  ['last_month', 'Last Month'],
  ['quarter', 'Last 3 Months'],
  ['year', 'This Year'],
  ['all', 'All Time'],
  ['custom', 'Custom'],
];

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
  PAID: 'success',
  PARTIAL: 'warning',
  UNPAID: 'danger',
  REFUNDED: 'info',
};

function Stat({ label, value, icon: Icon, tone = 'text-navy-900 dark:text-white', hint }: { label: string; value: string; icon: React.ComponentType<{ className?: string }>; tone?: string; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
        <Icon className="w-4 h-4 text-gold-500 shrink-0" />
      </div>
      <div className={`mt-2 font-mono text-[15px] sm:text-xl font-bold whitespace-nowrap ${tone}`}>{value}</div>
      {hint && <div className="text-[11px] text-slate-400 mt-0.5">{hint}</div>}
    </Card>
  );
}

export function ReportsPage({
  selectedBranchId,
  branding,
}: {
  selectedBranchId: string;
  branding: { name: string; phone: string; logo_url?: string | null; invoice_footer?: string };
}) {
  const { pushToast } = useToast();
  const [range, setRange] = useState('today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [printData, setPrintData] = useState<PrintableInvoiceData | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (range === 'custom' && (!from || !to)) return;
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ branch_id: selectedBranchId, range, page: String(page) });
    if (range === 'custom') {
      params.set('from', from);
      params.set('to', to);
    }
    if (query) params.set('q', query);
    apiFetch<Report>(`/api/reports/sales?${params}`)
      .then((r) => !cancelled && setData(r))
      .catch((err) => pushToast({ type: 'error', title: 'Report failed', description: err instanceof Error ? err.message : 'Error' }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [selectedBranchId, range, from, to, query, page]);

  const s = data?.summary || {};
  const pages = data ? Math.max(1, Math.ceil(data.invoices.total / data.invoices.page_size)) : 1;
  const maxDaily = useMemo(() => Math.max(1, ...(data?.daily || []).map((d) => Number(d.sales_cents) || 0)), [data]);

  async function openInvoice(id: string) {
    try {
      const detail = await apiFetch<{ invoice: Row; items: Row[] }>(`/api/pos/invoices/${encodeURIComponent(id)}`);
      setPrintData({ invoice: detail.invoice, items: detail.items, branding } as PrintableInvoiceData);
    } catch (err) {
      pushToast({ type: 'error', title: 'Could not open invoice', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  function exportCsv() {
    if (!data) return;
    const head = ['Invoice', 'Date', 'Branch', 'Customer', 'Cashier', 'Items', 'Total', 'Paid', 'Balance', 'Payment', 'Status'];
    const lines = data.invoices.rows.map((r) =>
      [r.invoice_number, r.created_at, r.branch_name, r.customer_name || 'Walk-in', r.cashier_name, r.item_count, Number(r.total_cents) / 100, Number(r.paid_cents) / 100, Number(r.balance_due_cents) / 100, r.payment_status, r.status]
        .map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`)
        .join(',')
    );
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sales-report-${data.range.from}-to-${data.range.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-gold-500" /> Sales & Profit Reports
          </h1>
          <p className="text-xs text-slate-500">
            Invoices, sales made, returns and net profit {data ? `• ${data.range.from} → ${data.range.to}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="w-4 h-4" /> Print
          </Button>
          <Button variant="secondary" size="sm" onClick={exportCsv} disabled={!data?.invoices.rows.length}>
            <Download className="w-4 h-4" /> CSV
          </Button>
        </div>
      </div>

      <Card className="p-3 space-y-3">
        <div className="chip-scroll flex gap-1.5 overflow-x-auto -mx-1 px-1">
          {RANGES.map(([id, label]) => (
            <button
              key={id}
              onClick={() => {
                setRange(id);
                setPage(1);
              }}
              className={`relative px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                range === id ? 'text-navy-950' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-navy-800'
              }`}
            >
              {range === id && <motion.span layoutId="report-range" className="absolute inset-0 rounded-full bg-gold-500" transition={{ type: 'spring', stiffness: 450, damping: 34 }} />}
              <span className="relative">{label}</span>
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="grid grid-cols-2 gap-2 max-w-md">
            <label className="text-xs font-semibold">
              From
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950" />
            </label>
            <label className="text-xs font-semibold">
              To
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950" />
            </label>
          </div>
        )}
      </Card>

      {loading && !data ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Invoices" value={String(s.invoice_count ?? 0)} icon={Receipt} hint={`Avg bill ${formatLkr(s.average_bill_cents)}`} />
            <Stat label="Sales" value={formatLkr(s.sales_cents)} icon={TrendingUp} tone="text-blue-600 dark:text-blue-400" hint={`Discounts ${formatLkr(s.discount_cents)}`} />
            <Stat label="Returns" value={formatLkr(s.refund_cents)} icon={Undo2} tone="text-rose-600 dark:text-rose-400" hint={`${s.return_count ?? 0} returns`} />
            <Stat label="Net Sales" value={formatLkr(s.net_sales_cents)} icon={Wallet} hint={`Credit due ${formatLkr(s.credit_outstanding_cents)}`} />
            {data?.can_view_profit && (
              <>
                <Stat label="Cost of Goods (FIFO)" value={formatLkr(s.cogs_cents)} icon={FileText} />
                <Stat label="Gross Profit" value={formatLkr(s.gross_profit_cents)} icon={TrendingUp} tone="text-emerald-600 dark:text-emerald-400" />
                <Stat label="Expenses" value={formatLkr(s.expense_cents)} icon={Wallet} tone="text-amber-600 dark:text-amber-400" />
                <Stat
                  label="Net Profit"
                  value={formatLkr(s.net_profit_cents)}
                  icon={BarChart3}
                  tone={Number(s.net_profit_cents) >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}
                  hint="Gross profit − expenses"
                />
              </>
            )}
          </div>

          <div className="grid lg:grid-cols-3 gap-4">
            <Card className="p-4 lg:col-span-2">
              <h3 className="font-bold text-sm mb-3">Daily Sales</h3>
              {data?.daily.length ? (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {data.daily.map((d) => (
                    <div key={String(d.day)} className="grid grid-cols-[84px_1fr_auto] items-center gap-2 text-xs">
                      <span className="font-mono text-slate-500">{String(d.day)}</span>
                      <div className="h-2.5 rounded-full bg-slate-100 dark:bg-navy-800 overflow-hidden">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${(Number(d.sales_cents) / maxDaily) * 100}%` }}
                          transition={{ duration: 0.6, ease: 'easeOut' }}
                          className="h-full rounded-full bg-gradient-to-r from-gold-400 to-gold-600"
                        />
                      </div>
                      <span className="font-mono font-bold">{formatLkr(Number(d.sales_cents))}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-6 text-center">No sales in this period</p>
              )}
            </Card>
            <Card className="p-4">
              <h3 className="font-bold text-sm mb-3">Payment Methods</h3>
              {data?.payments.length ? (
                <div className="space-y-2">
                  {data.payments.map((p) => (
                    <div key={String(p.method)} className="flex items-center justify-between text-xs">
                      <span className="font-semibold">
                        {String(p.method).replace('_', ' ')} <span className="text-slate-400">({String(p.count)})</span>
                      </span>
                      <span className="font-mono font-bold">{formatLkr(Number(p.amount_cents))}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400 py-6 text-center">No payments</p>
              )}
              {Boolean(data?.cashiers.length) && (
                <>
                  <h3 className="font-bold text-sm mt-5 mb-2">By Cashier</h3>
                  <div className="space-y-1.5">
                    {data!.cashiers.map((c) => (
                      <div key={String(c.cashier)} className="flex items-center justify-between text-xs">
                        <span>
                          {String(c.cashier)} <span className="text-slate-400">({String(c.invoice_count)})</span>
                        </span>
                        <span className="font-mono font-bold">{formatLkr(Number(c.sales_cents))}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="p-4 pb-2">
              <h3 className="font-bold text-sm">Top Selling Products</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                  <tr>
                    <th className="p-3">Product</th>
                    <th className="p-3 text-right">Qty Sold</th>
                    <th className="p-3 text-right">Sales</th>
                    {data?.can_view_profit && <th className="p-3 text-right">Profit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                  {(data?.products || []).map((p) => (
                    <tr key={String(p.product_id)}>
                      <td className="p-3 font-semibold">{String(p.name)}</td>
                      <td className="p-3 text-right font-mono">{formatQtyMilli(Number(p.qty_milli), String(p.unit || ''))}</td>
                      <td className="p-3 text-right font-mono font-bold">{formatLkr(Number(p.sales_cents))}</td>
                      {data?.can_view_profit && <td className="p-3 text-right font-mono text-emerald-600 dark:text-emerald-400">{formatLkr(Number(p.profit_cents))}</td>}
                    </tr>
                  ))}
                  {!data?.products.length && (
                    <tr>
                      <td colSpan={4} className="p-6 text-center text-slate-400">
                        No products sold in this period
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="p-4 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-sm">
                Invoices <span className="text-slate-400 font-normal">({data?.invoices.total ?? 0})</span>
              </h3>
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Invoice no, customer or phone…"
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-sm"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                  <tr>
                    <th className="p-3">Invoice</th>
                    <th className="p-3">Customer</th>
                    <th className="p-3">Cashier</th>
                    <th className="p-3 text-right">Total</th>
                    <th className="p-3 text-right">Balance</th>
                    <th className="p-3">Status</th>
                    <th className="p-3 text-right">View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                  {(data?.invoices.rows || []).map((r) => (
                    <tr key={String(r.id)}>
                      <td className="p-3">
                        <div className="font-mono font-bold">{String(r.invoice_number)}</div>
                        <div className="text-slate-400">
                          {formatDateTimeLK(String(r.created_at))} • {String(r.item_count)} items
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold">{String(r.customer_name || 'Walk-in')}</div>
                        {Boolean(r.customer_phone) && <div className="text-slate-400">{String(r.customer_phone)}</div>}
                      </td>
                      <td className="p-3">{String(r.cashier_name || '')}</td>
                      <td className="p-3 text-right font-mono font-bold">{formatLkr(Number(r.total_cents))}</td>
                      <td className="p-3 text-right font-mono">{Number(r.balance_due_cents) > 0 ? <span className="text-rose-600">{formatLkr(Number(r.balance_due_cents))}</span> : '—'}</td>
                      <td className="p-3">
                        <Badge tone={r.status === 'COMPLETED' ? STATUS_TONE[String(r.payment_status)] || 'neutral' : 'info'}>
                          {r.status === 'COMPLETED' ? String(r.payment_status) : String(r.status).replace('_', ' ')}
                        </Badge>
                      </td>
                      <td className="p-3 text-right">
                        <Button size="sm" variant="secondary" onClick={() => openInvoice(String(r.id))}>
                          <Receipt className="w-3.5 h-3.5" /> Open
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {!data?.invoices.rows.length && (
                    <tr>
                      <td colSpan={7} className="p-6 text-center text-slate-400">
                        No invoices found
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {pages > 1 && (
              <div className="flex items-center justify-between p-3 border-t border-slate-100 dark:border-navy-800 text-xs">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </Button>
                <span className="text-slate-500">
                  Page {page} of {pages}
                </span>
                <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            )}
          </Card>
        </div>
      )}

      <InvoicePrintModal open={Boolean(printData)} onClose={() => setPrintData(null)} data={printData} />
    </div>
  );
}
