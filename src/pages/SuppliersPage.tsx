import React, { useEffect, useState } from 'react';
import { Plus, FileInput, Landmark } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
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
  const [costLkr, setCostLkr] = useState('8300');
  const { pushToast } = useToast();

  const branchId = selectedBranchId === 'ALL' ? branches[0]?.id || 'br_waikkala' : selectedBranchId;

  async function load() {
    const [sRes, pRes] = await Promise.all([
      apiFetch<typeof data>('/api/suppliers'),
      apiFetch<{ products: Record<string, unknown>[] }>(`/api/products?branch_id=${encodeURIComponent(branchId)}`),
    ]);
    setData(sRes);
    setProducts(pRes.products);
    if (!supId && sRes.suppliers.length) setSupId(String(sRes.suppliers[0].id));
    if (!prodId && pRes.products.length) setProdId(String(pRes.products[0].id));
  }

  useEffect(() => {
    load();
  }, [branchId]);

  async function handleCreateGrn(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/suppliers/purchases', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: branchId,
          supplier_id: supId,
          supplier_invoice_number: invNo,
          items: [
            {
              product_id: prodId,
              batch_number: batchNo,
              qty_base_milli: Math.round(Number(qty) * 1000),
              unit_cost_cents: Math.round(Number(costLkr) * 100),
            },
          ],
        }),
      });
      pushToast({ type: 'success', title: 'GRN & FIFO Batch Recorded', description: 'Inventory added without altering historical invoice profits' });
      setGrnOpen(false);
      setInvNo('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'GRN Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Suppliers, GRN Purchasing & Cheques</h1>
          <p className="text-xs text-slate-500">Batch-cost purchasing, payables tracking, and supplier cheque lifecycle</p>
        </div>
        <Button variant="gold" onClick={() => setGrnOpen(true)}>
          <FileInput className="w-4 h-4" /> Record Purchase GRN
        </Button>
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

      <Modal open={grnOpen} onClose={() => setGrnOpen(false)} title="Record Goods Received Note (GRN)">
        <form onSubmit={handleCreateGrn} className="grid sm:grid-cols-2 gap-4 text-xs">
          <select value={supId} onChange={(e) => setSupId(e.target.value)} className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {data.suppliers.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
          </select>
          <input required value={invNo} onChange={(e) => setInvNo(e.target.value)} placeholder="Supplier Invoice #" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="sm:col-span-2 px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}
          </select>
          <input required value={batchNo} onChange={(e) => setBatchNo(e.target.value)} placeholder="Batch Number" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" step="any" required value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Received Qty (base units)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input type="number" step="0.01" required value={costLkr} onChange={(e) => setCostLkr(e.target.value)} placeholder="Batch Unit Cost (LKR)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setGrnOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold"><Plus className="w-4 h-4" /> Commit GRN & Stock Batch</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
