import React, { useEffect, useState } from 'react';
import { Plus, Download, Boxes, SlidersHorizontal, Layers } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { formatDateLK, formatLkr, formatQtyMilli } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
import type { BranchSummary, UserProfile } from '../components/Layout';

export function InventoryPage({
  selectedBranchId,
  branches,
  user,
}: {
  selectedBranchId: string;
  branches: BranchSummary[];
  user: UserProfile;
}) {
  const [tab, setTab] = useState<'products' | 'batches' | 'movements'>('products');
  const [products, setProducts] = useState<Record<string, unknown>[]>([]);
  const [batches, setBatches] = useState<Record<string, unknown>[]>([]);
  const [movements, setMovements] = useState<Record<string, unknown>[]>([]);
  const [meta, setMeta] = useState<{ units: Record<string, unknown>[]; brands: Record<string, unknown>[]; categories: Record<string, unknown>[] }>({
    units: [],
    brands: [],
    categories: [],
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [adjustProd, setAdjustProd] = useState<Record<string, unknown> | null>(null);
  const [unpackProd, setUnpackProd] = useState<Record<string, unknown> | null>(null);
  const { pushToast } = useToast();

  // New Product Form State
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [baseUnitId, setBaseUnitId] = useState('u_tin');
  const [brandId, setBrandId] = useState('brd_1');
  const [categoryId, setCategoryId] = useState('cat_emulsion');
  const [costLkr, setCostLkr] = useState('5000');
  const [retailLkr, setRetailLkr] = useState('6800');
  const [wholesaleLkr, setWholesaleLkr] = useState('6200');
  const [openingQty, setOpeningQty] = useState('20');
  const [allowFractional, setAllowFractional] = useState(false);

  // Adjust Stock State
  const [adjType, setAdjType] = useState<'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT' | 'DAMAGE' | 'WASTAGE'>('ADJUSTMENT_IN');
  const [adjQty, setAdjQty] = useState('1');
  const [adjNotes, setAdjNotes] = useState('');

  const targetBranchId = selectedBranchId === 'ALL' ? branches[0]?.id || 'br_waikkala' : selectedBranchId;

  async function loadAll() {
    const [pRes, mRes, movRes] = await Promise.all([
      apiFetch<{ products: Record<string, unknown>[] }>(`/api/products?branch_id=${encodeURIComponent(selectedBranchId)}`),
      apiFetch<{ units: Record<string, unknown>[]; brands: Record<string, unknown>[]; categories: Record<string, unknown>[] }>('/api/products/meta'),
      apiFetch<{ movements: Record<string, unknown>[] }>(`/api/products/movements?branch_id=${encodeURIComponent(selectedBranchId)}`),
    ]);
    setProducts(pRes.products);
    setMeta(mRes);
    setMovements(movRes.movements);
    if (user.can_view_cost_and_profit) {
      const bRes = await apiFetch<{ batches: Record<string, unknown>[] }>(`/api/products/batches?branch_id=${encodeURIComponent(selectedBranchId)}`);
      setBatches(bRes.batches);
    }
  }

  useEffect(() => {
    loadAll();
  }, [selectedBranchId]);

  async function handleCreateProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          sku,
          name,
          brand_id: brandId,
          category_id: categoryId,
          base_unit_id: baseUnitId,
          allow_fractional: allowFractional,
          allow_custom_qty: allowFractional,
          default_cost_cents: Math.round(Number(costLkr) * 100),
          default_retail_cents: Math.round(Number(retailLkr) * 100),
          default_wholesale_cents: Math.round(Number(wholesaleLkr) * 100),
          opening_branch_id: targetBranchId,
          opening_qty_milli: Math.round(Number(openingQty) * 1000),
        }),
      });
      pushToast({ type: 'success', title: 'Product Registered', description: `${name} added with FIFO opening batch` });
      setCreateOpen(false);
      setSku('');
      setName('');
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function handleAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustProd) return;
    try {
      await apiFetch('/api/products/adjust', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: targetBranchId,
          product_id: adjustProd.id,
          adjustment_type: adjType,
          qty_base_milli: Math.round(Number(adjQty) * 1000),
          notes: adjNotes || 'Manual stock adjustment',
        }),
      });
      pushToast({ type: 'success', title: 'Stock Adjusted' });
      setAdjustProd(null);
      setAdjNotes('');
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Adjustment Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function handleExportCsv() {
    const res = await fetch('/api/products/export/csv', {
      headers: { Authorization: `Bearer ${getAuthToken()}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sureshan-paint-products.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Inventory, Fractional & FIFO Engine</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Single-stock multi-unit selling, Case/Pack unpack conversions, and batch-level FIFO valuation
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={handleExportCsv}>
            <Download className="w-4 h-4" /> Export CSV
          </Button>
          <Button variant="gold" onClick={() => setCreateOpen(true)}>
            <Plus className="w-4 h-4" /> Register Product
          </Button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200 dark:border-navy-800 pb-2">
        {(['products', ...(user.can_view_cost_and_profit ? ['batches'] : []), 'movements'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t as 'products' | 'batches' | 'movements')}
            className={`px-4 py-2 rounded-xl text-xs font-bold capitalize transition ${
              tab === t ? 'bg-navy-900 text-gold-400 dark:bg-gold-500 dark:text-navy-950' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
          >
            {t === 'batches' ? 'FIFO Cost Batches' : t === 'movements' ? 'Stock Movement Ledger' : 'Products & Units'}
          </button>
        ))}
      </div>

      {tab === 'products' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                <tr>
                  <th className="p-3.5">Product / SKU</th>
                  <th className="p-3.5">Category & Units</th>
                  <th className="p-3.5 text-right">On Hand</th>
                  <th className="p-3.5 text-right">In Transit</th>
                  <th className="p-3.5 text-right">Retail / Wholesale</th>
                  <th className="p-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                {products.map((p) => {
                  const sus = (p.selling_units || []) as Record<string, unknown>[];
                  return (
                    <tr key={String(p.id)} className="hover:bg-slate-50/70 dark:hover:bg-navy-800/30">
                      <td className="p-3.5">
                        <div className="flex items-center gap-2.5">
                          {Boolean(p.colour_hex) && (
                            <span className="h-4 w-4 rounded-full border border-slate-300 shrink-0" style={{ backgroundColor: String(p.colour_hex) }} />
                          )}
                          <div>
                            <div className="font-bold text-navy-900 dark:text-white">{String(p.name)}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {String(p.sku)} • {String(p.barcode || '')}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3.5">
                        <div>{String(p.category_name || '')}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {Number(p.allow_fractional) === 1 && <Badge tone="gold">Fractional ({String(p.base_unit_code)})</Badge>}
                          {Number(p.is_case_pack_managed) === 1 && <Badge tone="info">Case/Pack/Single</Badge>}
                          {sus.length > 0 && <Badge>{sus.length} Selling Units</Badge>}
                        </div>
                      </td>
                      <td className="p-3.5 text-right font-mono font-bold">
                        {formatQtyMilli(Number(p.on_hand_milli), String(p.base_unit_code))}
                      </td>
                      <td className="p-3.5 text-right font-mono text-blue-600 dark:text-blue-400">
                        {formatQtyMilli(Number(p.in_transit_milli), String(p.base_unit_code))}
                      </td>
                      <td className="p-3.5 text-right font-mono">
                        <div className="font-bold">{formatLkr(Number(p.default_retail_cents))}</div>
                        <div className="text-[10px] text-slate-400">WS: {formatLkr(Number(p.default_wholesale_cents))}</div>
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setAdjustProd(p)}>
                            <SlidersHorizontal className="w-3.5 h-3.5" /> Adjust
                          </Button>
                          {Number(p.is_case_pack_managed) === 1 && (
                            <Button size="sm" variant="gold" onClick={() => setUnpackProd(p)}>
                              <Boxes className="w-3.5 h-3.5" /> Unpack
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'batches' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                <tr>
                  <th className="p-3.5">Batch #</th>
                  <th className="p-3.5">Product</th>
                  <th className="p-3.5">Branch</th>
                  <th className="p-3.5 text-right">Remaining Qty</th>
                  <th className="p-3.5 text-right">Preserved Unit Cost</th>
                  <th className="p-3.5">Received</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                {batches.map((b) => (
                  <tr key={String(b.id)}>
                    <td className="p-3.5 font-mono font-bold text-gold-600 dark:text-gold-400">{String(b.batch_number)}</td>
                    <td className="p-3.5 font-semibold">{String(b.product_name)}</td>
                    <td className="p-3.5">{String(b.branch_name)}</td>
                    <td className="p-3.5 text-right font-mono">{formatQtyMilli(Number(b.remaining_qty_milli))}</td>
                    <td className="p-3.5 text-right font-mono font-bold">{formatLkr(Number(b.unit_cost_cents))}</td>
                    <td className="p-3.5 text-slate-500">{formatDateLK(String(b.received_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {tab === 'movements' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                <tr>
                  <th className="p-3.5">Type</th>
                  <th className="p-3.5">Product</th>
                  <th className="p-3.5">Branch</th>
                  <th className="p-3.5 text-right">Qty Delta</th>
                  <th className="p-3.5">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
                {movements.map((m) => (
                  <tr key={String(m.id)}>
                    <td className="p-3.5"><Badge tone={Number(m.qty_delta_milli) >= 0 ? 'success' : 'warning'}>{String(m.movement_type)}</Badge></td>
                    <td className="p-3.5 font-semibold">{String(m.product_name)}</td>
                    <td className="p-3.5">{String(m.branch_name)}</td>
                    <td className="p-3.5 text-right font-mono font-bold">{formatQtyMilli(Number(m.qty_delta_milli))}</td>
                    <td className="p-3.5 text-slate-500">{String(m.notes || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Register Product Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Register New Paint / Hardware Product">
        <form onSubmit={handleCreateProduct} className="grid sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">SKU</label>
            <input required value={sku} onChange={(e) => setSku(e.target.value)} placeholder="SPC-DLX-099" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Product Name</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Dulux EasyCare Interior 4L" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Brand</label>
            <select value={brandId} onChange={(e) => setBrandId(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              {meta.brands.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.name)}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Category</label>
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              {meta.categories.map((c) => <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Base Stock Unit</label>
            <select value={baseUnitId} onChange={(e) => setBaseUnitId(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              {meta.units.map((u) => <option key={String(u.id)} value={String(u.id)}>{String(u.name)} ({String(u.code)})</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Opening Stock ({targetBranchId})</label>
            <input type="number" step="any" value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Unit Cost (LKR)</label>
            <input type="number" step="any" value={costLkr} onChange={(e) => setCostLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Retail Price (LKR)</label>
            <input type="number" step="any" value={retailLkr} onChange={(e) => setRetailLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Wholesale Price (LKR)</label>
            <input type="number" step="any" value={wholesaleLkr} onChange={(e) => setWholesaleLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <label className="flex items-center gap-2 pt-5 font-semibold">
            <input type="checkbox" checked={allowFractional} onChange={(e) => setAllowFractional(e.target.checked)} />
            Enable Fractional / Custom Quantity Selling
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Save Product</Button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal open={Boolean(adjustProd)} onClose={() => setAdjustProd(null)} title={`Adjust Stock: ${String(adjustProd?.name || '')}`}>
        <form onSubmit={handleAdjust} className="space-y-4 text-xs">
          <select value={adjType} onChange={(e) => setAdjType(e.target.value as typeof adjType)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            <option value="ADJUSTMENT_IN">Stock Addition / Count Surplus (+)</option>
            <option value="ADJUSTMENT_OUT">Stock Reduction / Count Deficit (-)</option>
            <option value="DAMAGE">Damaged Stock Write-Off (-)</option>
            <option value="WASTAGE">Spillage / Wastage (-)</option>
          </select>
          <input type="number" step="any" min="0.001" required value={adjQty} onChange={(e) => setAdjQty(e.target.value)} placeholder="Quantity in base units" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input required value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} placeholder="Audit reason (required)" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdjustProd(null)}>Cancel</Button>
            <Button type="submit" variant="gold">Commit Adjustment</Button>
          </div>
        </form>
      </Modal>

      {/* Unpack Case/Pack Modal */}
      <Modal open={Boolean(unpackProd)} onClose={() => setUnpackProd(null)} title={`Unpack Sealed Case/Pack: ${String(unpackProd?.name || '')}`}>
        {unpackProd && (
          <div className="space-y-3 text-xs">
            <p className="text-slate-500">
              Unpacking moves sealed container inventory to opened loose counter stock without double-counting total on-hand inventory.
            </p>
            <div className="flex flex-wrap gap-2">
              {((unpackProd.selling_units || []) as Record<string, unknown>[])
                .filter((u) => Number(u.conversion_factor_milli) > 1000)
                .map((u) => (
                  <Button
                    key={String(u.id)}
                    variant="gold"
                    onClick={async () => {
                      try {
                        await apiFetch('/api/products/unpack', {
                          method: 'POST',
                          body: JSON.stringify({
                            branch_id: targetBranchId,
                            product_id: unpackProd.id,
                            selling_unit_id: u.id,
                            containers_to_open: 1,
                          }),
                        });
                        pushToast({ type: 'success', title: `Unpacked 1 x ${String(u.label)}`, description: 'Opened stock recorded with zero double-count' });
                        setUnpackProd(null);
                        loadAll();
                      } catch (err) {
                        pushToast({ type: 'error', title: 'Unpack Failed', description: err instanceof Error ? err.message : 'Error' });
                      }
                    }}
                  >
                    <Layers className="w-4 h-4" /> Open 1 × {String(u.label)}
                  </Button>
                ))}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
