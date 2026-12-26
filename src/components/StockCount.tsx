import React, { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatQtyMilli } from '../lib/format';
import { Button, Card, useToast } from './ui';

type Rec = Record<string, unknown>;

/** Physical count: type what is on the shelf; only products you typed are changed. */
export function StockCount({ branchId, picker, products, search, reload }: { branchId: string; picker: React.ReactNode; products: Rec[]; search: string; reload: () => Promise<void> }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const { pushToast } = useToast();
  const q = search.trim().toLowerCase();
  const shown = products.filter((p) => !q || [p.name, p.sku, p.barcode].some((v) => String(v ?? '').toLowerCase().includes(q)));
  const entered = products.filter((p) => (counts[String(p.id)] ?? '') !== '');
  const diff = (p: Rec) => Math.round(Number(counts[String(p.id)]) * 1000) - Number(p.on_hand_milli);

  async function save() {
    const changed = entered.filter((p) => diff(p) !== 0).length;
    if (!window.confirm(`Save the count of ${entered.length} products? ${changed} will change.`)) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ count_number: string; short: number; over: number }>('/api/products/stock-count', {
        method: 'POST',
        body: JSON.stringify({ branch_id: branchId, notes: notes || undefined, items: entered.map((p) => ({ product_id: p.id, system_qty_milli: Number(p.on_hand_milli), counted_qty_milli: Math.round(Number(counts[String(p.id)]) * 1000) })) }),
      });
      pushToast({ type: 'success', title: `Count ${r.count_number} saved`, description: `${r.short} short, ${r.over} over` });
      setCounts({});
      setNotes('');
    } catch (err) {
      pushToast({ type: 'error', title: 'Count not saved', description: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
      await reload();
    }
  }

  return (
    <Card className="p-4 space-y-3 text-xs">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {picker}
        <div className="flex flex-wrap gap-2">
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes" className="px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950" />
          <Button variant="gold" disabled={busy || !entered.length} onClick={save}>
            <ClipboardCheck className="w-4 h-4" /> {busy ? 'Saving…' : `Save count (${entered.length})`}
          </Button>
        </div>
      </div>
      <div className="divide-y divide-slate-100 dark:divide-navy-800">
        {shown.slice(0, 150).map((p) => {
          const id = String(p.id);
          const d = (counts[id] ?? '') !== '' ? diff(p) : 0;
          return (
            <div key={id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1 basis-44">
                <div className="font-bold">{String(p.name)}</div>
                <div className="text-slate-500">
                  <span className="font-mono">{String(p.sku)}</span> • system {formatQtyMilli(Number(p.on_hand_milli), String(p.base_unit_code))}
                </div>
              </div>
              {d !== 0 && <b className={d < 0 ? 'text-red-600' : 'text-emerald-600'}>{d > 0 ? '+' : ''}{formatQtyMilli(d)}</b>}
              <input type="number" min="0" step="any" placeholder="Counted" aria-label={`Counted quantity of ${String(p.name)}`} value={counts[id] ?? ''} onChange={(e) => setCounts({ ...counts, [id]: e.target.value })} className="w-28 px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 font-mono" />
            </div>
          );
        })}
      </div>
      {shown.length > 150 && <p className="text-center text-slate-500">Showing 150 of {shown.length}. Search to find the rest.</p>}
    </Card>
  );
}
