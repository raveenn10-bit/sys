import React, { useEffect, useState } from 'react';
import { Plus, FileInput, Landmark, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import type { EditField } from '../components/ui';
import { useWriteBranch } from '../components/BranchPicker';
import type { BranchSummary } from '../components/Layout';

export function SuppliersPage({ selectedBranchId, branches }: { selectedBranchId: string; branches: BranchSummary[] }) {
  const [data, setData] = useState<{ suppliers: Record<string, unknown>[]; purchases: Record<string, unknown>[]; payments: Record<string, unknown>[] }>({
    suppliers: [],
    purchases: [],
    payments: [],
  });
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [grnOpen, setGrnOpen] = useState(false);
  const [supId, setSupId] = useState('');
  const [invNo, setInvNo] = useState('');
  const [prodId, setProdId] = useState('');
  const [batchNo, setBatchNo] = useState(`BAT-${Date.now().toString().slice(-5)}`);
  const [qty, setQty] = useState('10');
  const [costLkr, setCostLkr] = useState('');
  const { pushToast } = useToast();
  const [editSup, setEditSup] = useState<Record<string, unknown> | null>(null);
  const [removeSup, setRemoveSup] = useState<Record<string, unknown> | null>(null);
  async function saveSup(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/suppliers/${encodeURIComponent(String(editSup?.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
      pushToast({ type: 'success', title: 'Supplier Updated' });
      setEditSup(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Update Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveSup() {
    try {
      await apiFetch(`/api/suppliers/${encodeURIComponent(String(removeSup?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Supplier Removed' });
      setRemoveSup(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  const { branchId, picker } = useWriteBranch(selectedBranchId, branches);
  const [paid, setPaid] = useState('');
  const [lines, setLines] = useState<Array<{ id: string; name: string; batch: string; qty: number; cost: number }>>([]);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [paySup, setPaySup] = useState<Record<string, unknown> | null>(null);
  const NEW_SUPPLIER = React.useMemo(() => ({ name: '', phone: '', category: 'Paint Manufacturer', credit_period_days: 30 }), []);
  async function createSup(payload: Record<string, unknown>) {
    try {
      const clean = Object.fromEntries(Object.entries(payload).filter(([, v]) => v !== null));
      await apiFetch('/api/suppliers', { method: 'POST', body: JSON.stringify(clean) });
      pushToast({ type: 'success', title: 'Supplier added' });
      setNewOpen(false);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Supplier not added', description: err instanceof Error ? err.message : '' });
    }
  }
  async function saveSupplierPayment(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/suppliers/${String(paySup?.id)}/payments`, { method: 'POST', body: JSON.stringify({ ...payload, branch_id: branchId }) });
      pushToast({ type: 'success', title: 'Supplier payment saved' });
      setPaySup(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Payment not saved', description: err instanceof Error ? err.message : '' });
    }
  }
  async function setCheque(id: string, status: 'CLEARED' | 'RETURNED') {
    if (!window.confirm(status === 'CLEARED' ? 'Mark this cheque as cleared by the bank?' : 'Mark as returned? The amount goes back to what you owe.')) return;
    try {
      await apiFetch(`/api/suppliers/payments/${id}/cheque`, { method: 'PATCH', body: JSON.stringify({ cheque_status: status }) });
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Cheque not updated', description: err instanceof Error ? err.message : '' });
    }
  }

  async function load() {
    if (!branchId) return;
    const [sRes, pRes] = await Promise.all([
      apiFetch<typeof data>(`/api/suppliers?branch_id=${encodeURIComponent(selectedBranchId)}`),
      apiFetch<{ products: Record<string, unknown>[] }>(`/api/products?branch_id=${encodeURIComponent(branchId)}`),
    ]);
    setData(sRes);
    setProducts(pRes.products);
    if (!supId && sRes.suppliers.length) setSupId(String(sRes.suppliers[0].id));
    if (!prodId && pRes.products.length) setProdId(String(pRes.products[0].id));
  }

  useEffect(() => {
    load().catch((err) => pushToast({ type: 'error', title: 'Could not load suppliers', description: err instanceof Error ? err.message : '' }));
  }, [branchId, selectedBranchId]);

  async function handleCreateGrn(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch('/api/suppliers/purchases', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          supplier_id: supId,
          supplier_invoice_number: invNo,
          paid_cents: Math.round(Number(paid || 0) * 100),
          items: lines.map((l) => ({ product_id: l.id, batch_number: l.batch, qty_base_milli: Math.round(l.qty * 1000), unit_cost_cents: Math.round(l.cost * 100) })),
        }),
      });
      pushToast({ type: 'success', title: 'GRN & FIFO Batch Recorded', description: 'Inventory added without altering historical invoice profits' });
      setGrnOpen(false);
      setInvNo('');
      setLines([]);
      setPaid('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'GRN Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Suppliers, GRN Purchasing & Cheques</h1>
          <p className="text-xs text-slate-500">Batch-cost purchasing, payables tracking, and supplier cheque lifecycle</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setNewOpen(true)}>
            <Plus className="w-4 h-4" /> Add Supplier
          </Button>
          <Button variant="gold" onClick={() => setGrnOpen(true)}>
            <FileInput className="w-4 h-4" /> Record Purchase GRN
          </Button>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        {data.suppliers.map((s) => (
          <Card key={String(s.id)} className="p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-sm">{String(s.name)}</span>
              <Badge tone="gold">{String(s.code)}</Badge>
            </div>
            <div className="text-xs text-slate-500">{String(s.contact_person || '')} • {String(s.phone)}</div>
            <div className="pt-2 border-t border-slate-100 dark:border-navy-800 flex items-center justify-between text-xs">
              <span className="text-slate-500">Payable Balance</span>
              <span className="font-mono font-bold text-red-600 dark:text-red-400">{formatLkr(Number(s.outstanding_balance_cents))}</span>
            </div>
            <div className="flex justify-end gap-1.5 pt-1">
                      {Number(s.outstanding_balance_cents) > 0 && (
                        <Button size="sm" variant="gold" onClick={() => setPaySup({ ...s, amount_cents: s.outstanding_balance_cents, payment_method: 'CASH' })}>
                          Pay
                        </Button>
                      )}
                      <Button size="sm" variant="secondary" onClick={() => setEditSup(s)}>
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveSup(s)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
            </div>
          </Card>
        ))}
      </div>

      <Card className="p-5">
        <h3 className="font-display font-bold text-base mb-3 flex items-center gap-2">
          <Landmark className="w-4 h-4 text-gold-500" /> Recent Purchase Invoices (GRNs)
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
              <tr>
                <th className="p-3">GRN #</th>
                <th className="p-3">Supplier</th>
                <th className="p-3">Branch</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3">Due Date</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
              {data.purchases.map((p) => (
                <tr key={String(p.id)}>
                  <td className="p-3 font-mono font-bold">{String(p.grn_number)}</td>
                  <td className="p-3">{String(p.supplier_name)}</td>
                  <td className="p-3">{String(p.branch_name)}</td>
                  <td className="p-3 text-right font-mono font-bold">{formatLkr(Number(p.total_cents))}</td>
                  <td className="p-3">{formatDateLK(String(p.due_date))}</td>
                  <td className="p-3"><Badge tone="info">{String(p.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-display font-bold text-base mb-3">Supplier payments</h3>
        {data.payments.length === 0 && <p className="text-xs text-slate-500">No payments yet.</p>}
        <div className="space-y-2 text-xs">
          {data.payments.map((p) => (
            <div key={String(p.id)} className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-navy-700">
              <span>
                <b className="font-mono">{String(p.payment_number)}</b> • {String(p.supplier_name)} • {String(p.payment_method).replace('_', ' ')}
                {p.cheque_number ? ` #${String(p.cheque_number)}` : ''}
              </span>
              <span className="flex items-center gap-2">
                <b className="font-mono">{formatLkr(Number(p.amount_cents))}</b>
                {Boolean(p.cheque_status) && <Badge tone={p.cheque_status === 'CLEARED' ? 'success' : p.cheque_status === 'RETURNED' ? 'danger' : 'warning'}>{String(p.cheque_status)}</Badge>}
                {p.cheque_status === 'ISSUED' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => setCheque(String(p.id), 'CLEARED')}>Cleared</Button>
                    <Button size="sm" variant="ghost" onClick={() => setCheque(String(p.id), 'RETURNED')}>Returned</Button>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Modal open={grnOpen} onClose={() => setGrnOpen(false)} title="Record Goods Received Note (GRN)">
        <form onSubmit={handleCreateGrn} className="grid sm:grid-cols-2 gap-4 text-xs">
          <div className="sm:col-span-2">{picker}</div>
          <select value={supId} onChange={(e) => setSupId(e.target.value)} className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {data.suppliers.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
          </select>
          <input required value={invNo} onChange={(e) => setInvNo(e.target.value)} placeholder="Supplier Invoice #" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="sm:col-span-2 px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}
          </select>
          <input value={batchNo} onChange={(e) => setBatchNo(e.target.value)} placeholder="Batch Number" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Received Qty (base units)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" step="0.01" min="0" value={costLkr} onChange={(e) => setCostLkr(e.target.value)} placeholder="Cost per stock unit (Rs.)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <Button
            type="button"
            variant="secondary"
            disabled={!prodId || !batchNo || !(Number(qty) > 0) || costLkr === ''}
            onClick={() => {
              setLines([...lines, { id: prodId, name: String(products.find((p) => String(p.id) === prodId)?.name ?? ''), batch: batchNo, qty: Number(qty), cost: Number(costLkr) }]);
              setCostLkr('');
            }}
          >
            <Plus className="w-4 h-4" /> Add item
          </Button>
          {lines.length > 0 && (
            <div className="sm:col-span-2 space-y-1.5">
              {lines.map((l, i) => (
                <div key={i} className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-navy-700">
                  <span>{l.name} • {l.qty} × {formatLkr(l.cost * 100)}</span>
                  <span className="flex items-center gap-2">
                    <b className="font-mono">{formatLkr(Math.round(l.qty * l.cost * 100))}</b>
                    <button type="button" aria-label={`Remove ${l.name}`} onClick={() => setLines(lines.filter((_, n) => n !== i))}><Trash2 className="w-3.5 h-3.5 text-rose-600" /></button>
                  </span>
                </div>
              ))}
              <div className="flex justify-between font-bold text-sm pt-1">
                <span>Total</span>
                <span className="font-mono">{formatLkr(lines.reduce((a, l) => a + Math.round(l.qty * l.cost * 100), 0))}</span>
              </div>
            </div>
          )}
          <label className="sm:col-span-2 font-semibold">
            Paid now in cash (Rs.)
            <input type="number" step="0.01" min="0" value={paid} onChange={(e) => setPaid(e.target.value)} placeholder="0 = all on credit" className="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGrnOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy || !lines.length}><Plus className="w-4 h-4" /> Commit GRN & Stock Batch</Button>
          </div>
        </form>
      </Modal>
      <EditRecordModal
        open={newOpen}
        title="Add supplier"
        fields={[
          { key: 'name', label: 'Supplier Name', required: true },
          { key: 'phone', label: 'Phone', required: true },
          { key: 'contact_person', label: 'Contact Person' },
          { key: 'email', label: 'Email', type: 'email' },
          { key: 'category', label: 'Category', required: true },
          { key: 'credit_period_days', label: 'Credit Period (days)', type: 'number' },
          { key: 'address', label: 'Address', type: 'textarea' },
        ] as EditField[]}
        initial={NEW_SUPPLIER}
        onClose={() => setNewOpen(false)}
        onSave={createSup}
      />
      <EditRecordModal
        open={Boolean(paySup)}
        title={`Pay ${String(paySup?.name || '')}`}
        fields={[
          { key: 'amount_cents', label: 'Amount (Rs.)', type: 'money', required: true },
          { key: 'payment_method', label: 'Paid by', type: 'select', required: true, options: [{ value: 'CASH', label: 'Cash' }, { value: 'BANK_TRANSFER', label: 'Bank transfer' }, { value: 'CHEQUE', label: 'Cheque' }] },
          { key: 'cheque_number', label: 'Cheque number' },
          { key: 'cheque_bank', label: 'Cheque bank' },
          { key: 'cheque_date', label: 'Cheque date (YYYY-MM-DD)' },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ] as EditField[]}
        initial={paySup}
        onClose={() => setPaySup(null)}
        onSave={saveSupplierPayment}
      />
      <EditRecordModal
        open={Boolean(editSup)}
        title={`Edit Supplier: ${String(editSup?.name || '')}`}
        fields={[
          { key: 'name', label: 'Supplier Name', required: true },
          { key: 'contact_person', label: 'Contact Person' },
          { key: 'phone', label: 'Phone', required: true },
          { key: 'email', label: 'Email', type: 'email' },
          { key: 'category', label: 'Category', required: true },
          { key: 'credit_period_days', label: 'Credit Period (days)', type: 'number' },
          { key: 'address', label: 'Address', type: 'textarea' },
        ] as EditField[]}
        initial={editSup}
        onClose={() => setEditSup(null)}
        onSave={saveSup}
      />
      <ConfirmRemoveModal
        open={Boolean(removeSup)}
        name={String(removeSup?.name || '')}
        onClose={() => setRemoveSup(null)}
        onConfirm={confirmRemoveSup}
      />

    </div>
  );
}
