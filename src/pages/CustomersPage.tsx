import React, { useEffect, useRef, useState } from 'react';
import { Plus, CreditCard, MessageCircle, Pencil, Trash2, FileText } from 'lucide-react';
import { apiFetch, createIdempotencyKey } from '../lib/api';
import { formatDateTimeLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import type { EditField } from '../components/ui';
import { useWriteBranch } from '../components/BranchPicker';
import { printElement } from '../lib/print';
import type { BranchSummary, UserProfile } from '../components/Layout';

type Rec = Record<string, unknown>;

export function CustomersPage({ selectedBranchId, branches, user, branding }: { selectedBranchId: string; branches: BranchSummary[]; user: UserProfile; branding: { name: string; phone: string } }) {
  const can = (a: string) => user.role_slug === 'super_admin' || Boolean(user.permissions.customers?.includes(a as never));
  const [statement, setStatement] = useState<{ customer: Rec; invoices: Rec[]; payments: Rec[]; returns: Rec[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const payKey = useRef('');
  const [customers, setCustomers] = useState<Record<string, unknown>[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [payCustomer, setPayCustomer] = useState<Record<string, unknown> | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [type, setType] = useState<'RETAIL' | 'WHOLESALE' | 'CONTRACTOR' | 'SPECIAL'>('WHOLESALE');
  const [creditLimitLkr, setCreditLimitLkr] = useState('');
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

  const { branchId, picker } = useWriteBranch(selectedBranchId, branches);

  async function load() {
    try {
      const res = await apiFetch<{ customers: Record<string, unknown>[] }>('/api/customers');
      setCustomers(res.customers);
    } catch (err) {
      pushToast({ type: 'error', title: 'Could not load customers', description: err instanceof Error ? err.message : '' });
    }
  }
  async function openStatement(c: Rec) {
    try {
      setStatement(await apiFetch(`/api/customers/${String(c.id)}/statement`));
    } catch (err) {
      pushToast({ type: 'error', title: 'Could not open statement', description: err instanceof Error ? err.message : '' });
    }
  }
  const q = search.trim().toLowerCase();
  const shown = customers.filter((c) => !q || [c.name, c.phone, c.code].some((v) => String(v ?? '').toLowerCase().includes(q)));
  const entries = statement
    ? [
        ...statement.invoices.map((i) => ({ at: String(i.created_at), text: `Invoice ${i.invoice_number}`, amount: Number(i.total_cents), note: Number(i.balance_due_cents) > 0 ? `${formatLkr(Number(i.balance_due_cents))} unpaid` : 'Settled' })),
        ...statement.payments.map((p) => ({ at: String(p.created_at), text: `Payment ${p.receipt_number}`, amount: -Number(p.amount_cents), note: String(p.payment_method).replace('_', ' ') })),
        ...statement.returns.map((r) => ({ at: String(r.created_at), text: `Return ${r.return_number}`, amount: -Number(r.total_refund_cents), note: `From ${r.invoice_number}` })),
      ].sort((a, b) => b.at.localeCompare(a.at))
    : [];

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
    if (!payCustomer || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch<{ receipt_number: string }>(`/api/customers/${String(payCustomer.id)}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          payment_method: payMethod,
          amount_cents: Math.round(Number(payAmountLkr) * 100),
          idempotency_key: payKey.current,
        }),
      });
      pushToast({ type: 'success', title: `Receipt ${res.receipt_number} Issued`, description: 'Allocated to oldest unpaid invoices (not double-counted as sales)' });
      setPayCustomer(null);
      setPayAmountLkr('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Payment Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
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

      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, phone or code" aria-label="Search customers" className="w-full max-w-md px-3 py-2.5 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-900 text-sm" />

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
              {shown.map((c) => (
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
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {Number(c.outstanding_balance_cents) > 0 && can('edit') && (
                        <Button size="sm" variant="gold" onClick={() => { payKey.current = createIdempotencyKey('cpay'); setPayCustomer(c); setPayAmountLkr((Number(c.outstanding_balance_cents) / 100).toFixed(2)); }}>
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
                      <Button size="sm" variant="secondary" onClick={() => openStatement(c)}>
                        <FileText className="w-3.5 h-3.5" /> Statement
                      </Button>
                      {can('edit') && (
                        <Button size="sm" variant="secondary" onClick={() => setEditCust(c)}>
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </Button>
                      )}
                      {can('delete') && c.id !== 'cust_walkin' && (
                        <Button size="sm" variant="ghost" aria-label={`Remove ${String(c.name)}`} className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveCust(c)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      )}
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
          <input type="number" min="0" step="0.01" disabled={!can('edit')} value={creditLimitLkr} onChange={(e) => setCreditLimitLkr(e.target.value)} placeholder="Credit limit (Rs., empty = no credit)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" value={creditDays} onChange={(e) => setCreditDays(e.target.value)} placeholder="Credit Period (Days)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Save Customer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(payCustomer)} onClose={() => setPayCustomer(null)} title={`Collect Credit Payment — ${String(payCustomer?.name || '')}`}>
        <form onSubmit={handleRepayment} className="space-y-4 text-xs">
          {picker}
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold">
            Current Outstanding Balance: {formatLkr(Number(payCustomer?.outstanding_balance_cents || 0))}
          </div>
          <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            <option value="CASH">Cash</option>
            <option value="BANK_TRANSFER">Bank Transfer</option>
            <option value="CHEQUE">Cheque</option>
          </select>
          <input type="number" step="0.01" min="0.01" max={Number(payCustomer?.outstanding_balance_cents || 0) / 100} required value={payAmountLkr} onChange={(e) => setPayAmountLkr(e.target.value)} placeholder="Repayment Amount (LKR)" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPayCustomer(null)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Saving…' : 'Record Payment'}</Button>
          </div>
        </form>
      </Modal>
      <Modal open={Boolean(statement)} onClose={() => setStatement(null)} title="Customer statement" maxWidth="max-w-3xl">
        {statement && (
          <>
            <div className="flex justify-end mb-3">
              <Button variant="gold" size="sm" onClick={() => printElement(document.getElementById('customer-statement')!, 'A4')}>Print / Save PDF</Button>
            </div>
            <div id="customer-statement" className="bg-white text-slate-900 p-4 rounded-xl text-xs">
              <div className="flex flex-wrap justify-between gap-3 mb-4">
                <div>
                  <div className="font-bold text-base">{branding.name}</div>
                  <div>Tel: {branding.phone}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold">{String(statement.customer.name)}</div>
                  <div>{String(statement.customer.phone)}</div>
                  <div>{formatDateTimeLK(new Date().toISOString())}</div>
                </div>
              </div>
              <div className="flex justify-between p-3 mb-3 border border-slate-400 rounded-lg font-bold text-sm">
                <span>Balance to pay</span>
                <span>{formatLkr(Number(statement.customer.outstanding_balance_cents))}</span>
              </div>
              <table className="no-cards w-full">
                <thead>
                  <tr className="border-b border-slate-400 text-left"><th className="py-1.5">Date</th><th>Details</th><th className="text-right">Amount</th></tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.text} className="border-b border-slate-200">
                      <td className="py-1.5 pr-2">{formatDateTimeLK(e.at)}</td>
                      <td className="pr-2">{e.text}<div className="text-slate-500">{e.note}</div></td>
                      <td className="text-right font-mono whitespace-nowrap">{e.amount < 0 ? '-' : ''}{formatLkr(Math.abs(e.amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {entries.length === 0 && <p className="py-4 text-center">No transactions yet.</p>}
              <p className="mt-3 text-slate-500">Shows the latest 50 invoices, payments and returns.</p>
            </div>
          </>
        )}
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
