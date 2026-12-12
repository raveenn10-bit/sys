import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Plus, CheckCircle, Truck, PackageCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatQtyMilli } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
import type { BranchSummary } from '../components/Layout';

export function TransfersPage({ selectedBranchId, branches }: { selectedBranchId: string; branches: BranchSummary[] }) {
  const [transfers, setTransfers] = useState<Record<string, unknown>[]>([]);
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [srcBranch, setSrcBranch] = useState(branches[0]?.id || 'br_waikkala');
  const [dstBranch, setDstBranch] = useState(branches[1]?.id || 'br_maradagahamula');
  const [prodId, setProdId] = useState('');
  const [qty, setQty] = useState('5');
  const [notes, setNotes] = useState('');
  const { pushToast } = useToast();

  async function load() {
    const [tRes, pRes] = await Promise.all([
      apiFetch<{ transfers: Record<string, unknown>[] }>(`/api/transfers?branch_id=${encodeURIComponent(selectedBranchId)}`),
      apiFetch<{ products: Record<string, unknown>[] }>(`/api/products?branch_id=${encodeURIComponent(srcBranch)}`),
    ]);
    setTransfers(tRes.transfers);
    setProducts(pRes.products);
    if (!prodId && pRes.products.length) setProdId(String(pRes.products[0].id));
  }

  useEffect(() => {
    load();
  }, [selectedBranchId, srcBranch]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          source_branch_id: srcBranch,
          destination_branch_id: dstBranch,
          notes,
          items: [{ product_id: prodId, requested_qty_milli: Math.round(Number(qty) * 1000) }],
        }),
      });
      pushToast({ type: 'success', title: 'Transfer Requested' });
      setCreateOpen(false);
      setNotes('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Transfer Error', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function runAction(id: string, action: 'approve' | 'dispatch') {
    try {
      await apiFetch(`/api/transfers/${id}/${action}`, { method: 'POST', body: '{}' });
      pushToast({ type: 'success', title: `Transfer ${action === 'approve' ? 'Approved' : 'Dispatched (In Transit)'}` });
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Action Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function handleReceiveAll(trf: Record<string, unknown>) {
    const items = (trf.items || []) as Record<string, unknown>[];
    try {
      await apiFetch(`/api/transfers/${String(trf.id)}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((it) => ({
            transfer_item_id: it.id,
            received_qty_milli: Math.max(0, Number(it.dispatched_qty_milli) - Number(it.received_qty_milli) - Number(it.damaged_qty_milli)),
            damaged_qty_milli: 0,
          })),
        }),
      });
      pushToast({ type: 'success', title: 'Stock Received', description: 'Destination stock updated with preserved FIFO batch cost' });
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Receive Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="relative rounded-2xl overflow-hidden bg-navy-900 text-white p-6 flex flex-wrap items-center justify-between gap-4">
        <img src="/assets/warehouse-hero.webp" alt="Warehouse" className="absolute inset-0 w-full h-full object-cover opacity-25" />
        <div className="relative z-10">
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <ArrowLeftRight className="w-6 h-6 text-gold-400" /> Inter-Branch Stock Transfers
          </h1>
          <p className="text-xs text-slate-300 mt-1">
            Deducts source at dispatch, tracks in-transit inventory separately, preserves FIFO batch costs, and never posts fake sales revenue.
          </p>
        </div>
        <Button variant="gold" className="relative z-10" onClick={() => setCreateOpen(true)}>
          <Plus className="w-4 h-4" /> New Stock Transfer
        </Button>
      </div>

      <div className="space-y-3">
        {transfers.map((trf) => {
          const items = (trf.items || []) as Record<string, unknown>[];
          const st = String(trf.status);
          return (
            <Card key={String(trf.id)} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono font-bold text-sm">{String(trf.transfer_number)}</span>
                  <Badge tone={st === 'RECEIVED' ? 'success' : st === 'IN_TRANSIT' ? 'info' : 'warning'}>{st}</Badge>
                  <span className="text-xs text-slate-500">{formatDateTimeLK(String(trf.created_at))}</span>
                </div>
                <div className="text-xs font-semibold">
                  {String(trf.source_branch_name)} <span className="text-gold-500 mx-1">→</span> {String(trf.destination_branch_name)}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {items.map((it) => (
                    <span key={String(it.id)} className="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-navy-800 text-[11px]">
                      {String(it.product_name)}: <b>{formatQtyMilli(Number(it.requested_qty_milli), String(it.base_unit_code))}</b>
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {st === 'REQUESTED' && (
                  <Button size="sm" variant="secondary" onClick={() => runAction(String(trf.id), 'approve')}>
                    <CheckCircle className="w-3.5 h-3.5" /> Approve
                  </Button>
                )}
                {st === 'APPROVED' && (
                  <Button size="sm" variant="primary" onClick={() => runAction(String(trf.id), 'dispatch')}>
                    <Truck className="w-3.5 h-3.5" /> Dispatch Stock
                  </Button>
                )}
                {(st === 'IN_TRANSIT' || st === 'PARTIALLY_RECEIVED') && (
                  <Button size="sm" variant="gold" onClick={() => handleReceiveAll(trf)}>
                    <PackageCheck className="w-3.5 h-3.5" /> Confirm Receive
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Inter-Branch Stock Transfer">
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Source Branch</label>
              <select value={srcBranch} onChange={(e) => setSrcBranch(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Destination Branch</label>
              <select value={dstBranch} onChange={(e) => setDstBranch(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Product</label>
            <select value={prodId} onChange={(e) => setProdId(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              {products.map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.name)} (Avail: {formatQtyMilli(Number(p.on_hand_milli), String(p.base_unit_code))})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Quantity (Base Units — supports fractional)</label>
            <input type="number" step="any" min="0.01" required value={qty} onChange={(e) => setQty(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Transfer notes / driver info" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Create Transfer</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
