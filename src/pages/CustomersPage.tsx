import React, { useEffect, useState } from 'react';
import { Plus, CreditCard, MessageCircle, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatLkr } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import type { EditField } from '../components/ui';
import type { BranchSummary } from '../components/Layout';

export function CustomersPage({ selectedBranchId, branches }: { selectedBranchId: string; branches: BranchSummary[] }) {
  const [customers, setCustomers] = useState<Record<string, unknown>[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [payCustomer, setPayCustomer] = useState<Record<string, unknown> | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [type, setType] = useState<'RETAIL' | 'WHOLESALE' | 'CONTRACTOR' | 'SPECIAL'>('WHOLESALE');
  const [creditLimitLkr, setCreditLimitLkr] = useState('250000');
  const [creditDays, setCreditDays] = useState('30');
  const [payAmountLkr, setPayAmountLkr] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'CHEQUE'>('CASH');
  const { pushToast } = useToast();
  const [editCust, setEditCust] = useState<Record<string, unknown> | null>(null);
  const [removeCust, setRemoveCust] = useState<Record<string, unknown> | null>(null);
  async function saveCust(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/customers/${encodeURIComponent(String(editCust?.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
      pushToast({ type: 'success', title: 'Customer Updated' });
      setEditCust(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Update Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveCust() {
    try {
      await apiFetch(`/api/customers/${encodeURIComponent(String(removeCust?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Customer Removed' });
      setRemoveCust(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  const branchId = selectedBranchId === 'ALL' ? branches[0]?.id || 'br_waikkala' : selectedBranchId;

  async function load() {
    const res = await apiFetch<{ customers: Record<string, unknown>[] }>('/api/customers');
    setCustomers(res.customers);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/customers', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          name,
          phone,
          customer_type: type,
          credit_limit_cents: Math.round(Number(creditLimitLkr) * 100),
          credit_period_days: Number(creditDays),
        }),
      });
      pushToast({ type: 'success', title: 'Customer Registered' });
      setCreateOpen(false);
      setName('');
      setPhone('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Registration Blocked', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function handleRepayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payCustomer) return;
    try {
      const res = await apiFetch<{ receipt_number: string }>(`/api/customers/${String(payCustomer.id)}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          payment_method: payMethod,
          amount_cents: Math.round(Number(payAmountLkr) * 100),
        }),
      });
      pushToast({ type: 'success', title: `Receipt ${res.receipt_number} Issued`, description: 'Allocated to oldest unpaid invoices (not double-counted as sales)' });
      setPayCustomer(null);
      setPayAmountLkr('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Payment Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Customer CRM & Credit Ledger</h1>
          <p className="text-xs text-slate-500">Individual credit limits, 7–60 day terms, invoice-allocated partial repayments & WhatsApp outreach</p>
        </div>
        <Button variant="gold" onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" /> Register Customer
        </Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
              <tr>
                <th className="p-3.5">Customer</th>
                <th className="p-3.5">Type & Terms</th>
                <th className="p-3.5 text-right">Credit Limit</th>
                <th className="p-3.5 text-right">Outstanding Credit</th>
                <th className="p-3.5 text-right">Loyalty Pts</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
              {customers.map((c) => (
                <tr key={String(c.id)}>
                  <td className="p-3.5">
                    <div className="font-bold">{String(c.name)}</div>
                    <div className="text-[11px] text-slate-400">{String(c.phone)} • {String(c.code)}</div>
                  </td>
                  <td className="p-3.5">
                    <Badge tone={c.customer_type === 'SPECIAL' ? 'gold' : 'info'}>{String(c.customer_type)}</Badge>
                    {Number(c.credit_period_days) > 0 && <span className="ml-2 text-slate-500">{String(c.credit_period_days)} days</span>}
                  </td>
                  <td className="p-3.5 text-right font-mono">{formatLkr(Number(c.credit_limit_cents))}</td>
                  <td className="p-3.5 text-right font-mono font-bold text-amber-600 dark:text-amber-400">
                    {formatLkr(Number(c.outstanding_balance_cents))}
                  </td>
                  <td className="p-3.5 text-right font-mono">{String(c.loyalty_points || 0)}</td>
                  <td className="p-3.5 text-right">
                    <div className="flex justify-end gap-1.5">
                      {Number(c.outstanding_balance_cents) > 0 && (
                        <Button size="sm" variant="gold" onClick={() => { setPayCustomer(c); setPayAmountLkr((Number(c.outstanding_balance_cents) / 100).toFixed(2)); }}>
                          <CreditCard className="w-3.5 h-3.5" /> Collect
                        </Button>
                      )}
                      {Boolean(c.whatsapp) && (
                        <a
                          href={`https://wa.me/${String(c.whatsapp).replace(/\D/g, '')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-semibold"
                        >
                          <MessageCircle className="w-3.5 h-3.5" /> WA
                        </a>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setEditCust(c)}>
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveCust(c)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register Customer">
        <form onSubmit={handleCreate} className="grid sm:grid-cols-2 gap-4 text-xs">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer / Company Name" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone (e.g. 0771234567)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            <option value="RETAIL">Retail</option>
            <option value="WHOLESALE">Wholesale</option>
            <option value="CONTRACTOR">Contractor</option>
            <option value="SPECIAL">Special VIP</option>
          </select>
          <input type="number" value={creditLimitLkr} onChange={(e) => setCreditLimitLkr(e.target.value)} placeholder="Credit Limit (LKR)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" value={creditDays} onChange={(e) => setCreditDays(e.target.value)} placeholder="Credit Period (Days)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Save Customer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payCustomer)} onClose={() => setPayCustomer(null)} title={`Collect Credit Payment — ${String(payCustomer?.name || '')}`}>
        <form onSubmit={handleRepayment} className="space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold">
            Current Outstanding Balance: {formatLkr(Number(payCustomer?.outstanding_balance_cents || 0))}
          </div>
          <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            <option value="CASH">Cash</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
            <option value="CHEQUE">Cheque</option>
          </select>
          <input type="number" step="0.01" required value={payAmountLkr} onChange={(e) => setPayAmountLkr(e.target.value)} placeholder="Repayment Amount (LKR)" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPayCustomer(null)}>Cancel</Button>
            <Button type="submit" variant="gold">Record Payment & Allocate</Button>
          </div>
        </form>
      </Modal>
      <EditRecordModal
        open={Boolean(editCust)}
        title={`Edit Customer: ${String(editCust?.name || '')}`}
        fields={[
          { key: 'name', label: 'Name', required: true },
          { key: 'phone', label: 'Phone', required: true },
          { key: 'whatsapp', label: 'WhatsApp' },
          { key: 'email', label: 'Email', type: 'email' },
          { key: 'customer_type', label: 'Customer Type', type: 'select', required: true, options: ['RETAIL', 'WHOLESALE', 'CONTRACTOR', 'SPECIAL'].map((v) => ({ value: v, label: v })) },
          { key: 'category', label: 'Category', required: true },
          { key: 'route', label: 'Route / Area' },
          { key: 'discount_bps', label: 'Discount (basis points, 100 = 1%)', type: 'number' },
          { key: 'credit_limit_cents', label: 'Credit Limit (Rs.)', type: 'money' },
          { key: 'credit_period_days', label: 'Credit Period (days)', type: 'number' },
          { key: 'address', label: 'Address', type: 'textarea' },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ] as EditField[]}
        initial={editCust}
        onClose={() => setEditCust(null)}
        onSave={saveCust}
      />
      <ConfirmRemoveModal
        open={Boolean(removeCust)}
        name={String(removeCust?.name || '')}
        onClose={() => setRemoveCust(null)}
        onConfirm={confirmRemoveCust}
      />

    </div>
  );
}
