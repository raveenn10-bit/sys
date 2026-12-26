import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, Plus, CheckCircle, Truck, PackageCheck, XCircle } from 'lucide-react';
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
  const [receive, setReceive] = useState<Record<string, unknown> | null>(null);
  const [recv, setRecv] = useState<Record<string, { good: string; bad: string }>>({});
  const [lines, setLines] = useState<Array<{ id: string; name: string; qty: number }>>([]);
  const [busy, setBusy] = useState(false);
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
          items: lines.map((l) => ({ product_id: l.id, requested_qty_milli: Math.round(l.qty * 1000) })),
        }),
      });
      pushToast({ type: 'success', title: 'Transfer Requested' });
      setCreateOpen(false);
      setLines([]);
      setNotes('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Transfer Error', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function runAction(id: string, action: 'approve' | 'dispatch' | 'cancel') {
    if (busy) return;
    if (action === 'cancel' && !window.confirm('Cancel this transfer?')) return;
    setBusy(true);
    try {
      await apiFetch(`/api/transfers/${id}/${action}`, { method: 'POST', body: '{}' });
      pushToast({ type: 'success', title: `Transfer ${action === 'approve' ? 'Approved' : action === 'cancel' ? 'Cancelled' : 'Dispatched (In Transit)'}` });
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Action Failed', description: err instanceof Error ? err.message : 'Error' });
      load();
    } finally {
      setBusy(false);
    }
  }

  const waiting = (it: Record<string, unknown>) => (Number(it.dispatched_qty_milli) - Number(it.received_qty_milli) - Number(it.damaged_qty_milli)) / 1000;
  function openReceive(trf: Record<string, unknown>) {
    setRecv(Object.fromEntries(((trf.items || []) as Record<string, unknown>[]).map((it) => [String(it.id), { good: String(waiting(it)), bad: '' }])));
    setReceive(trf);
  }

  async function handleReceive(e: React.FormEvent) {
    e.preventDefault();
    if (!receive || busy) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ status: string }>(`/api/transfers/${String(receive.id)}/receive`, {
        method: 'POST',
        body: JSON.stringify({
          items: Object.entries(recv).map(([id, v]) => ({ transfer_item_id: id, received_qty_milli: Math.round(Number(v.good || 0) * 1000), damaged_qty_milli: Math.round(Number(v.bad || 0) * 1000) })),
        }),
      });
      pushToast({ type: 'success', title: r.status === 'RECEIVED' ? 'All stock received' : 'Part received', description: r.status === 'RECEIVED' ? undefined : 'The rest stays in transit' });
      setReceive(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Receive Failed', description: err instanceof Error ? err.message : 'Error' });
      load();
    } finally {
      setBusy(false);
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
                  <Badge tone={st === 'RECEIVED' ? 'success' : st === 'IN_TRANSIT' ? 'info' : st === 'CANCELLED' ? 'neutral' : 'warning'}>{st}</Badge>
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
                {(st === 'REQUESTED' || st === 'APPROVED') && (
                  <Button size="sm" variant="ghost" onClick={() => runAction(String(trf.id), 'cancel')}>
                    <XCircle className="w-3.5 h-3.5" /> Cancel
                  </Button>
                )}
                {(st === 'IN_TRANSIT' || st === 'PARTIALLY_RECEIVED') && (
                  <Button size="sm" variant="gold" onClick={() => openReceive(trf)}>
                    <PackageCheck className="w-3.5 h-3.5" /> Confirm Receive
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      {transfers.length === 0 && <Card className="p-8 text-center text-sm text-slate-500">No transfers yet.</Card>}

      <Modal open={Boolean(receive)} onClose={() => setReceive(null)} title={`Receive ${String(receive?.transfer_number ?? '')}`} subtitle="Enter what arrived. Leave the rest for later if it is still on the way.">
        <form onSubmit={handleReceive} className="space-y-3 text-xs">
          {((receive?.items || []) as Record<string, unknown>[]).map((it) => {
            const id = String(it.id);
            const v = recv[id] ?? { good: '', bad: '' };
            return (
              <div key={id} className="grid grid-cols-2 gap-2 p-3 rounded-xl border border-slate-200 dark:border-navy-700">
                <div className="col-span-2 font-bold">{String(it.product_name)} (waiting: {formatQtyMilli(waiting(it) * 1000, String(it.base_unit_code))})</div>
                {([['good', 'Received in good condition'], ['bad', 'Damaged']] as const).map(([k, label]) => (
                  <label key={k} className="font-semibold">
                    {label}
                    <input type="number" min="0" step="any" value={v[k]} onChange={(e) => setRecv({ ...recv, [id]: { ...v, [k]: e.target.value } })} className="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
                  </label>
                ))}
              </div>
            );
          })}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReceive(null)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Inter-Branch Stock Transfer">
        <form onSubmit={handleCreate} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Source Branch</label>
              <select value={srcBranch} onChange={(e) => { setSrcBranch(e.target.value); setLines([]); }} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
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
            <input type="number" step="any" min="0.001" value={qty} onChange={(e) => setQty(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={!prodId || !(Number(qty) > 0) || lines.some((l) => l.id === prodId)}
            onClick={() => setLines([...lines, { id: prodId, name: String(products.find((p) => String(p.id) === prodId)?.name ?? ''), qty: Number(qty) }])}
          >
            <Plus className="w-3.5 h-3.5" /> Add to transfer
          </Button>
          {lines.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-navy-700">
              <span className="font-semibold">{l.name}: {l.qty}</span>
              <button type="button" aria-label={`Remove ${l.name}`} onClick={() => setLines(lines.filter((x) => x.id !== l.id))}><XCircle className="w-4 h-4 text-slate-400" /></button>
            </div>
          ))}
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Transfer notes / driver info" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={!lines.length || srcBranch === dstBranch}>Create Transfer</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
