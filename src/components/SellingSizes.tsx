import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { Button, Modal, useToast } from './ui';

type Size = { id?: string; unit_id: string; label: string; qty: string; retail: string; wholesale: string; mrp: string; barcode: string };
type Rec = Record<string, unknown>;
const input = 'mt-1 w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-xs';
const money = (c: unknown) => (Number(c) > 0 ? (Number(c) / 100).toString() : '');

/** Sizes a product is sold in, all drawn from one stock balance: 250ml, 1L, box of 12 … */
export function SellingSizes({ product, units, onClose, onSaved }: { product: Rec | null; units: Rec[]; onClose: () => void; onSaved: () => void }) {
  const [sizes, setSizes] = useState<Size[]>([]);
  const [fractional, setFractional] = useState(false);
  const [busy, setBusy] = useState(false);
  const { pushToast } = useToast();
  const base = String(product?.base_unit_code ?? '');
  useEffect(() => {
    if (!product) return;
    setFractional(Number(product.allow_fractional) === 1);
    setSizes(
      ((product.selling_units ?? []) as Rec[]).map((u) => ({
        id: String(u.id), unit_id: String(u.unit_id), label: String(u.label), qty: String(Number(u.conversion_factor_milli) / 1000), retail: money(u.retail_cents), wholesale: money(u.wholesale_cents), mrp: money(u.mrp_cents), barcode: String(u.barcode ?? ''),
      }))
    );
  }, [product]);

  // Common paint sizes, converted to this product's stock unit
  const perBase: Record<string, number> = { L: 1, ml: 1000, kg: 1, g: 1000 };
  const presets = perBase[base] ? [0.25, 0.5, 0.75, 1, 4, 5, 10, 20] : [];
  const liquid = base === 'L' || base === 'ml';
  const add = (label = '', qty = '') => setSizes([...sizes, { unit_id: String(product?.base_unit_id), label, qty, retail: '', wholesale: '', mrp: '', barcode: '' }]);
  const set = (i: number, k: keyof Size, v: string) => setSizes(sizes.map((s, n) => (n === i ? { ...s, [k]: v } : s)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const c = (v: string) => Math.max(0, Math.round((Number(v) || 0) * 100));
    try {
      await apiFetch(`/api/products/${encodeURIComponent(String(product?.id))}/selling-units`, {
        method: 'PUT',
        body: JSON.stringify({
          allow_fractional: fractional,
          selling_units: sizes.map((s) => ({ id: s.id, unit_id: s.unit_id, label: s.label, conversion_factor_milli: Math.round(Number(s.qty) * 1000), retail_cents: c(s.retail), wholesale_cents: c(s.wholesale), mrp_cents: c(s.mrp), barcode: s.barcode || null })),
        }),
      });
      pushToast({ type: 'success', title: 'Sizes saved' });
      onSaved();
    } catch (err) {
      pushToast({ type: 'error', title: 'Sizes not saved', description: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={Boolean(product)} onClose={onClose} title={`Selling sizes: ${String(product?.name ?? '')}`} subtitle={`Stock is kept in ${base}. Each size takes its quantity from that stock.`} maxWidth="max-w-3xl">
      <form onSubmit={save} className="space-y-4 text-xs">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={fractional} onChange={(e) => setFractional(e.target.checked)} /> Also sell any custom quantity (e.g. 350ml)
        </label>
        {presets.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => {
              const qty = p * perBase[base];
              const label = p < 1 ? `${p * 1000}${liquid ? 'ml' : 'g'}` : `${p}${liquid ? 'L' : 'kg'}`;
              return <Button key={p} type="button" size="sm" variant="secondary" disabled={sizes.some((s) => Number(s.qty) === qty)} onClick={() => add(label, String(qty))}>+ {label}</Button>;
            })}
          </div>
        )}
        {sizes.map((s, i) => (
          <div key={s.id ?? `new${i}`} className="grid grid-cols-2 sm:grid-cols-8 gap-2 p-3 rounded-xl border border-slate-200 dark:border-navy-700 items-end">
            <label className="col-span-2 font-semibold">Size name<input required value={s.label} onChange={(e) => set(i, 'label', e.target.value)} className={input} /></label>
            <label className="font-semibold">Quantity ({base})<input required type="number" step="any" min="0.001" value={s.qty} onChange={(e) => set(i, 'qty', e.target.value)} className={`font-mono ${input}`} /></label>
            <label className="font-semibold">Unit
              <select value={s.unit_id} onChange={(e) => set(i, 'unit_id', e.target.value)} className={input}>{units.map((u) => <option key={String(u.id)} value={String(u.id)}>{String(u.name)}</option>)}</select>
            </label>
            {(['retail', 'wholesale', 'mrp'] as const).map((k) => (
              <label key={k} className="font-semibold capitalize">{k === 'mrp' ? 'MRP' : k}<input type="number" step="0.01" min="0" value={s[k]} onChange={(e) => set(i, k, e.target.value)} className={`font-mono ${input}`} /></label>
            ))}
            <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${s.label}`} onClick={() => setSizes(sizes.filter((_, n) => n !== i))}><Trash2 className="w-4 h-4 text-rose-600" /></Button>
            <label className="col-span-2 sm:col-span-4 font-semibold">Barcode of this size<input value={s.barcode} onChange={(e) => set(i, 'barcode', e.target.value)} className={`font-mono ${input}`} /></label>
          </div>
        ))}
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="secondary" onClick={() => add()}><Plus className="w-4 h-4" /> Other size</Button>
          <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Saving…' : 'Save sizes'}</Button>
        </div>
      </form>
    </Modal>
  );
}
