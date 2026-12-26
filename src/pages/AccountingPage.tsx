import React, { useEffect, useState } from 'react';
import { Plus, Landmark, TrendingUp, TrendingDown } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
import { useWriteBranch } from '../components/BranchPicker';
import type { BranchSummary } from '../components/Layout';

export function AccountingPage({ selectedBranchId, branches }: { selectedBranchId: string; branches: BranchSummary[] }) {
  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  const [expOpen, setExpOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [amountLkr, setAmountLkr] = useState('');
  const [catId, setCatId] = useState('expcat_elec');
  const { pushToast } = useToast();

  const { branchId, picker } = useWriteBranch(selectedBranchId, branches);
  const [expDate, setExpDate] = useState('');
  const [method, setMethod] = useState('CASH');
  const [busy, setBusy] = useState(false);

  async function load() {
    try {
      const res = await apiFetch(`/api/accounting/summary?branch_id=${encodeURIComponent(selectedBranchId)}`);
      setSummary(res);
    } catch (err) {
      pushToast({ type: 'error', title: 'Access Denied', description: err instanceof Error ? err.message : 'Accounting requires clearance' });
    }
  }

  useEffect(() => {
    load();
  }, [selectedBranchId]);

  async function handleAddExpense(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch('/api/accounting/expenses', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          category_id: catId,
          title,
          amount_cents: Math.round(Number(amountLkr) * 100),
          payment_method: method,
          expense_date: expDate || undefined,
        }),
      });
      pushToast({ type: 'success', title: 'Operating Expense Recorded' });
      setExpOpen(false);
      setTitle('');
      setAmountLkr('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Expense Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  }

  const pnl = (summary?.pnl || {}) as Record<string, number>;
  const accounts = (summary?.accounts || []) as Record<string, unknown>[];
  const expenses = (summary?.expenses || []) as Record<string, unknown>[];
  const categories = (summary?.expense_categories || []) as Record<string, unknown>[];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Financial Management & Profit / Loss</h1>
          <p className="text-xs text-slate-500">
            Gross Profit = Net Sales − FIFO COGS • Net Operating Profit = Gross Profit + Other Income − Operating Expenses
          </p>
        </div>
        <Button variant="gold" onClick={() => setExpOpen(true)}>
          <Plus className="w-4 h-4" /> Record Expense
        </Button>
      </div>

      {/* P&L Executive Statement */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-slate-500 uppercase font-semibold">Net Sales Revenue</div>
          <div className="font-display text-xl font-bold mt-1">{formatLkr(pnl.net_sales_cents)}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-slate-500 uppercase font-semibold">Net COGS (FIFO)</div>
          <div className="font-display text-xl font-bold mt-1 text-slate-600 dark:text-slate-300">{formatLkr(pnl.net_cogs_cents)}</div>
        </Card>
        <Card className="p-4 border-l-4 border-l-gold-500">
          <div className="text-xs text-slate-500 uppercase font-semibold flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-gold-500" /> Gross Profit
          </div>
          <div className="font-display text-xl font-bold mt-1 text-gold-600 dark:text-gold-400">{formatLkr(pnl.gross_profit_cents)}</div>
        </Card>
        <Card className="p-4 border-l-4 border-l-emerald-500">
          <div className="text-xs text-slate-500 uppercase font-semibold flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5 text-emerald-500" /> Net Operating Profit
          </div>
          <div className="font-display text-xl font-bold mt-1 text-emerald-600 dark:text-emerald-400">{formatLkr(pnl.net_operating_profit_cents)}</div>
        </Card>
      </div>

      {/* Cash & Bank Accounts */}
      <div className="grid md:grid-cols-3 gap-4">
        {accounts.map((acc) => (
          <Card key={String(acc.id)} className="p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="font-bold text-sm flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-gold-500" /> {String(acc.name)}
              </span>
              <Badge tone={acc.account_type === 'CASH' ? 'success' : 'info'}>{String(acc.account_type)}</Badge>
            </div>
            <div className="text-xs text-slate-400">{String(acc.branch_name || 'Central HQ')}</div>
            <div className="font-mono text-lg font-bold mt-2">{formatLkr(Number(acc.current_balance_cents))}</div>
          </Card>
        ))}
      </div>

      {/* Operating Expenses */}
      <Card className="p-5">
        <h3 className="font-display font-bold text-base mb-3">Operating Expenses</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
              <tr>
                <th className="p-3">Date</th>
                <th className="p-3">Title</th>
                <th className="p-3">Category</th>
                <th className="p-3">Branch</th>
                <th className="p-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
              {expenses.map((e) => (
                <tr key={String(e.id)}>
                  <td className="p-3">{formatDateLK(String(e.expense_date))}</td>
                  <td className="p-3 font-semibold">{String(e.title)}</td>
                  <td className="p-3"><Badge>{String(e.category_name)}</Badge></td>
                  <td className="p-3">{String(e.branch_name)}</td>
                  <td className="p-3 text-right font-mono font-bold text-red-600 dark:text-red-400">{formatLkr(Number(e.amount_cents))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={expOpen} onClose={() => setExpOpen(false)} title="Record Operating Expense">
        <form onSubmit={handleAddExpense} className="space-y-4 text-xs">
          {picker}
          <select value={catId} onChange={(e) => setCatId(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {categories.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>)}
          </select>
          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Expense description" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input type="number" step="0.01" min="0.01" required value={amountLkr} onChange={(e) => setAmountLkr(e.target.value)} placeholder="Amount (LKR)" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="grid grid-cols-2 gap-3">
            <label className="font-semibold">Date (empty = today)<input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" /></label>
            <label className="font-semibold">
              Paid by
              <select value={method} onChange={(e) => setMethod(e.target.value)} className="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="CARD">Card</option>
                <option value="CHEQUE">Cheque</option>
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setExpOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Saving…' : 'Save Expense'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
