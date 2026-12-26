import React, { useEffect, useState } from 'react';
import { Plus, Download, Boxes, SlidersHorizontal, Layers, Tag, Search, AlertCircle, Pencil, Trash2, Upload, Ruler } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { formatDateLK, formatLkr, formatQtyMilli } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import { useWriteBranch } from '../components/BranchPicker';
import { ImportProducts } from '../components/ImportProducts';
import { SellingSizes } from '../components/SellingSizes';
import { StockCount } from '../components/StockCount';
import type { EditField } from '../components/ui';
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
  const [tab, setTab] = useState<'products' | 'count' | 'batches' | 'movements'>('products');
  const can = (a: string) => user.role_slug === 'super_admin' || Boolean(user.permissions.inventory?.includes(a as never));
  const [importOpen, setImportOpen] = useState(false);
  const [sizesProd, setSizesProd] = useState<Record<string, unknown> | null>(null);
  const [countProducts, setCountProducts] = useState<Record<string, unknown>[]>([]);
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [saving, setSaving] = useState(false);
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
  const [priceProd, setPriceProd] = useState<Record<string, unknown> | null>(null);
  const [priceForm, setPriceForm] = useState<{ cost: string; retail: string; wholesale: string; mrp: string; units: Record<string, { retail: string; wholesale: string; mrp: string }> }>({
    cost: '',
    retail: '',
    wholesale: '',
    mrp: '',
    units: {},
  });
  const [savingPrice, setSavingPrice] = useState(false);
  const [search, setSearch] = useState('');
  const [onlyNoPrice, setOnlyNoPrice] = useState(false);
  const { pushToast } = useToast();
  const [editProd, setEditProd] = useState<Record<string, unknown> | null>(null);
  const [removeProd, setRemoveProd] = useState<Record<string, unknown> | null>(null);
  async function saveProd({ reorder_level, ...payload }: Record<string, unknown>) {
    payload.reorder_level_milli = Math.round(Number(reorder_level) * 1000);
    // Saving the details of an imported product means someone has checked it
    if (Number(editProd?.needs_verification) === 1) payload.needs_verification = false;
    try {
      await apiFetch(`/api/products/${encodeURIComponent(String(editProd?.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
      pushToast({ type: 'success', title: 'Product Updated' });
      setEditProd(null);
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Update Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveProd() {
    try {
      await apiFetch(`/api/products/${encodeURIComponent(String(removeProd?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Product Removed' });
      setRemoveProd(null);
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  // New Product Form State
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [baseUnitId, setBaseUnitId] = useState('u_l');
  const [brandId, setBrandId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [costLkr, setCostLkr] = useState('');
  const [retailLkr, setRetailLkr] = useState('');
  const [wholesaleLkr, setWholesaleLkr] = useState('');
  const [openingQty, setOpeningQty] = useState('');
  const [allowFractional, setAllowFractional] = useState(true);

  const [extra, setExtra] = useState({ barcode: '', mrp: '', colour_name: '', colour_code: '', size: '', reorder: '' });

  // Adjust Stock State
  const [adjType, setAdjType] = useState<'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT' | 'DAMAGE' | 'WASTAGE'>('ADJUSTMENT_IN');
  const [adjQty, setAdjQty] = useState('1');
  const [adjNotes, setAdjNotes] = useState('');

  const { branchId: targetBranchId, picker: branchPicker } = useWriteBranch(selectedBranchId, branches);

  async function loadCount() {
    const r = await apiFetch<{ products: Record<string, unknown>[] }>(`/api/products?branch_id=${encodeURIComponent(targetBranchId)}`);
    setCountProducts(r.products);
  }
  useEffect(() => {
    if (tab === 'count' && targetBranchId) loadCount().catch(() => undefined);
  }, [tab, targetBranchId]);

  async function loadAll() {
    try {
      await fetchAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Could not load inventory', description: err instanceof Error ? err.message : '' });
    }
  }

  async function fetchAll() {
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
    if (saving) return;
    setSaving(true);
    try {
      await apiFetch('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          sku,
          name,
          barcode: extra.barcode || null,
          brand_id: brandId || null,
          category_id: categoryId || null,
          colour_name: extra.colour_name || null,
          colour_code: extra.colour_code || null,
          size_label: extra.size || null,
          default_mrp_cents: Math.round(Number(extra.mrp) * 100),
          reorder_level_milli: Math.round(Number(extra.reorder) * 1000),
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
      setCostLkr('');
      setRetailLkr('');
      setWholesaleLkr('');
      setOpeningQty('');
      setExtra({ barcode: '', mrp: '', colour_name: '', colour_code: '', size: '', reorder: '' });
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setSaving(false);
    }
  }

  async function addMeta(kind: 'brands' | 'categories') {
    const label = kind === 'brands' ? 'brand' : 'category';
    const value = window.prompt(`New ${label} name`)?.trim();
    if (!value) return;
    try {
      const r = await apiFetch<{ id: string }>(`/api/products/${kind}`, { method: 'POST', body: JSON.stringify({ name: value }) });
      setMeta(await apiFetch<typeof meta>('/api/products/meta'));
      if (kind === 'brands') setBrandId(r.id);
      else setCategoryId(r.id);
    } catch (err) {
      pushToast({ type: 'error', title: `Could not add ${label}`, description: err instanceof Error ? err.message : '' });
    }
  }

  async function handleAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustProd || saving) return;
    setSaving(true);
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
    } finally {
      setSaving(false);
    }
  }

  const toLkrStr = (cents: unknown) => (Number(cents) > 0 ? (Number(cents) / 100).toFixed(2) : '');
  const toCents = (v: string) => Math.max(0, Math.round((Number(v) || 0) * 100));
  const hasNoPrice = (p: Record<string, unknown>) => {
    const sus = (p.selling_units || []) as Record<string, unknown>[];
    return sus.length > 0 ? sus.every((u) => Number(u.retail_cents) <= 0) : Number(p.default_retail_cents) <= 0;
  };

  function openPriceEditor(p: Record<string, unknown>) {
    const sus = (p.selling_units || []) as Record<string, unknown>[];
    setPriceForm({
      cost: toLkrStr(p.default_cost_cents),
      retail: toLkrStr(p.default_retail_cents),
      wholesale: toLkrStr(p.default_wholesale_cents),
      mrp: toLkrStr(p.default_mrp_cents),
      units: Object.fromEntries(
        sus.map((u) => [String(u.id), { retail: toLkrStr(u.retail_cents), wholesale: toLkrStr(u.wholesale_cents), mrp: toLkrStr(u.mrp_cents) }])
      ),
    });
    setPriceProd(p);
  }

  async function handleSavePrices(e: React.FormEvent) {
    e.preventDefault();
    if (!priceProd) return;
    setSavingPrice(true);
    try {
      const sus = (priceProd.selling_units || []) as Record<string, unknown>[];
      const unitRows = sus.map((u) => {
        const f = priceForm.units[String(u.id)] || { retail: '', wholesale: '', mrp: '' };
        const retail = toCents(f.retail);
        return {
          id: String(u.id),
          retail_cents: retail,
          wholesale_cents: f.wholesale ? toCents(f.wholesale) : retail,
          mrp_cents: f.mrp ? toCents(f.mrp) : retail,
        };
      });
      // Base-unit price: derived from the default selling unit when the product sells in packs/tins
      const def = sus.find((u) => Number(u.is_default) === 1) || sus[0];
      const defRow = def ? unitRows.find((r) => r.id === String(def.id)) : undefined;
      const factor = def ? Number(def.conversion_factor_milli) / 1000 : 1;
      const retail = defRow ? Math.round(defRow.retail_cents / factor) : toCents(priceForm.retail);
      const wholesale = defRow ? Math.round(defRow.wholesale_cents / factor) : priceForm.wholesale ? toCents(priceForm.wholesale) : retail;
      const mrp = defRow ? Math.round(defRow.mrp_cents / factor) : priceForm.mrp ? toCents(priceForm.mrp) : retail;
      await apiFetch(`/api/products/${encodeURIComponent(String(priceProd.id))}/prices`, {
        method: 'PUT',
        body: JSON.stringify({
          ...(user.can_view_cost_and_profit && priceForm.cost !== '' ? { default_cost_cents: toCents(priceForm.cost) } : {}),
          default_retail_cents: retail,
          default_wholesale_cents: wholesale,
          default_mrp_cents: mrp,
          selling_units: unitRows,
        }),
      });
      pushToast({ type: 'success', title: 'Prices Saved', description: String(priceProd.name) });
      setPriceProd(null);
      loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Price Update Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setSavingPrice(false);
    }
  }

  const visibleProducts = products.filter((p) => {
    if (onlyNoPrice && !hasNoPrice(p)) return false;
    if (onlyCheck && Number(p.needs_verification) !== 1) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [p.name, p.sku, p.barcode, p.colour_code, p.colour_name, p.brand_name, p.category_name].some((v) => String(v || '').toLowerCase().includes(q));
  });
  const checkCount = products.filter((p) => Number(p.needs_verification) === 1).length;
  const noPriceCount = products.filter(hasNoPrice).length;

  async function handleExportCsv() {
    const res = await fetch('/api/products/export/csv', {
      headers: { Authorization: `Bearer ${getAuthToken()}` },
    });
    if (!res.ok) {
      pushToast({ type: 'error', title: 'Export failed' });
      return;
    }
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
        <div className="flex flex-wrap gap-2">
          {can('export') && (
            <Button variant="secondary" onClick={handleExportCsv}>
              <Download className="w-4 h-4" /> Export CSV
            </Button>
          )}
          {can('create') && (
            <Button variant="secondary" onClick={() => setImportOpen(true)}>
              <Upload className="w-4 h-4" /> Import
            </Button>
          )}
          {can('create') && (
            <Button variant="gold" onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4" /> Register Product
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto border-b border-slate-200 dark:border-navy-800 pb-2">
        {(['products', ...(can('approve') ? ['count'] : []), ...(user.can_view_cost_and_profit ? ['batches'] : []), 'movements'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t as 'products' | 'count' | 'batches' | 'movements')}
            className={`px-4 py-2 rounded-xl text-xs font-bold capitalize whitespace-nowrap transition ${
              tab === t ? 'bg-navy-900 text-gold-400 dark:bg-gold-500 dark:text-navy-950' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-navy-800'
            }`}
          >
            {t === 'count' ? 'Stock Count' : t === 'batches' ? 'FIFO Cost Batches' : t === 'movements' ? 'Stock Movement Ledger' : 'Products & Units'}
          </button>
        ))}
      </div>

      {(tab === 'products' || tab === 'count') && (
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search product, SKU, brand or category…"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-900 text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => setOnlyNoPrice((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-bold border transition ${
              onlyNoPrice
                ? 'bg-amber-500 text-navy-950 border-amber-500'
                : 'border-amber-300 text-amber-700 dark:text-amber-400 dark:border-amber-700/60 hover:bg-amber-50 dark:hover:bg-amber-950/40'
            }`}
          >
            <AlertCircle className="w-3.5 h-3.5" /> Price not set ({noPriceCount})
          </button>
          {checkCount > 0 && (
            <button
              type="button"
              onClick={() => setOnlyCheck((v) => !v)}
              className={`px-3 py-2.5 rounded-xl text-xs font-bold border ${onlyCheck ? 'bg-red-600 text-white border-red-600' : 'border-red-300 text-red-700 dark:text-red-400'}`}
            >
              Needs checking ({checkCount})
            </button>
          )}
          <span className="text-xs text-slate-500 sm:ml-auto">{visibleProducts.length} products</span>
        </div>
      )}

      {tab === 'count' && (
        <StockCount
          key={targetBranchId}
          branchId={targetBranchId}
          picker={branchPicker}
          products={countProducts}
          search={search}
          reload={async () => {
            await loadCount().catch(() => undefined);
            loadAll();
          }}
        />
      )}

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
                {visibleProducts.slice(0, 200).map((p) => {
                  const sus = (p.selling_units || []) as Record<string, unknown>[];
                  const noPrice = hasNoPrice(p);
                  return (
                    <tr key={String(p.id)} className="hover:bg-slate-50/70 dark:hover:bg-navy-800/30">
                      <td className="p-3.5">
                        <div className="flex items-center gap-2.5">
                          {Boolean(p.image_url) && (
                            <img
                              src={String(p.image_url)}
                              alt=""
                              loading="lazy"
                              className="h-10 w-10 rounded-lg object-contain bg-white border border-slate-200 dark:border-navy-700 shrink-0"
                            />
                          )}
                          {Boolean(p.colour_hex) && (
                            <span className="h-4 w-4 rounded-full border border-slate-300 shrink-0" style={{ backgroundColor: String(p.colour_hex) }} />
                          )}
                          <div>
                            <div className="font-bold text-navy-900 dark:text-white">{String(p.name)}</div>
                            <div className="text-[11px] text-slate-400 font-mono">
                              {String(p.sku)}
                              {p.barcode ? ` • ${String(p.barcode)}` : ''}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3.5">
                        <div>{String(p.category_name || '')}</div>
                        <div className="flex flex-wrap gap-1 mt-1">
                          {Number(p.allow_fractional) === 1 && <Badge tone="gold">Fractional ({String(p.base_unit_code)})</Badge>}
                          {Number(p.is_case_pack_managed) === 1 && <Badge tone="info">Case/Pack/Single</Badge>}
                          {Number(p.needs_verification) === 1 && <Badge tone="danger">Needs checking</Badge>}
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
                        {noPrice ? (
                          <Badge tone="warning">Price not set</Badge>
                        ) : (
                          <>
                            <div className="font-bold">{formatLkr(Number(p.default_retail_cents))}</div>
                            <div className="text-[10px] text-slate-400">WS: {formatLkr(Number(p.default_wholesale_cents))}</div>
                          </>
                        )}
                      </td>
                      <td className="p-3.5 text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {can('edit') && (
                            <>
                              <Button size="sm" variant={noPrice ? 'gold' : 'secondary'} onClick={() => openPriceEditor(p)}>
                                <Tag className="w-3.5 h-3.5" /> Price
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setSizesProd(p)}>
                                <Ruler className="w-3.5 h-3.5" /> Sizes
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setAdjustProd(p)}>
                                <SlidersHorizontal className="w-3.5 h-3.5" /> Adjust
                              </Button>
                              <Button size="sm" variant="secondary" onClick={() => setEditProd({ ...p, reorder_level: Number(p.reorder_level_milli) / 1000 })}>
                                <Pencil className="w-3.5 h-3.5" /> Edit
                              </Button>
                            </>
                          )}
                          {can('delete') && (
                            <Button size="sm" variant="ghost" aria-label={`Remove ${String(p.name)}`} className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveProd(p)}>
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
                          )}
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

      {tab === 'products' && visibleProducts.length > 200 && (
        <p className="text-center text-xs text-slate-500">Showing 200 of {visibleProducts.length}. Search to find the rest.</p>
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
                {batches.slice(0, 300).map((b) => (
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
            <select value={brandId} onChange={(e) => (e.target.value === '+' ? addMeta('brands') : setBrandId(e.target.value))} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              <option value="">No brand</option>
              <option value="+">+ Add new brand</option>
              {meta.brands.map((b) => <option key={String(b.id)} value={String(b.id)}>{String(b.name)}</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Category</label>
            <select value={categoryId} onChange={(e) => (e.target.value === '+' ? addMeta('categories') : setCategoryId(e.target.value))} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
              <option value="">No category</option>
              <option value="+">+ Add new category</option>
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
            <label className="block font-semibold mb-1">Opening Stock (stock units)</label>
            <input type="number" step="any" min="0" placeholder="0" value={openingQty} onChange={(e) => setOpeningQty(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Purchase Price per stock unit (Rs.)</label>
            <input type="number" step="0.01" min="0" value={costLkr} onChange={(e) => setCostLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Retail Price per stock unit (Rs.)</label>
            <input type="number" step="0.01" min="0" value={retailLkr} onChange={(e) => setRetailLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Wholesale Price (Rs., empty = retail)</label>
            <input type="number" step="0.01" min="0" value={wholesaleLkr} onChange={(e) => setWholesaleLkr(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          </div>
          {(
            [
              ['mrp', 'MRP (Rs.)', 'number'],
              ['barcode', 'Barcode', 'text'],
              ['colour_name', 'Colour name', 'text'],
              ['colour_code', 'Colour code', 'text'],
              ['size', 'Size / pack', 'text'],
              ['reorder', 'Warn when stock is at or below', 'number'],
            ] as const
          ).map(([k, label, type]) => (
            <div key={k}>
              <label className="block font-semibold mb-1">{label}</label>
              <input type={type} step="any" min={type === 'number' ? 0 : undefined} value={extra[k]} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
            </div>
          ))}
          <div className="sm:col-span-2">{branchPicker}</div>
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={allowFractional} onChange={(e) => setAllowFractional(e.target.checked)} />
            Enable Fractional / Custom Quantity Selling
          </label>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={saving}>{saving ? 'Saving…' : 'Save Product'}</Button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={Boolean(priceProd)}
        onClose={() => setPriceProd(null)}
        title={`Set Prices: ${String(priceProd?.name || '')}`}
        subtitle="Leave Wholesale / MRP empty to use the Retail price"
      >
        {priceProd && (
          <form onSubmit={handleSavePrices} className="space-y-4">
            <div className="flex items-center gap-3">
              {Boolean(priceProd.image_url) && (
                <img src={String(priceProd.image_url)} alt="" className="h-16 w-16 rounded-xl object-contain bg-white border border-slate-200" />
              )}
              <div className="text-xs text-slate-500">
                <div className="font-mono">{String(priceProd.sku)}</div>
                <div>{String(priceProd.brand_name || '')} • {String(priceProd.category_name || '')}</div>
              </div>
            </div>
            {user.can_view_cost_and_profit && (
              <label className="block text-xs font-semibold">
                Cost per {String(priceProd.base_unit_code)} (Rs.)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={priceForm.cost}
                  onChange={(e) => setPriceForm({ ...priceForm, cost: e.target.value })}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 font-mono"
                />
              </label>
            )}
            {((priceProd.selling_units || []) as Record<string, unknown>[]).length > 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-navy-700 overflow-hidden">
                <div className="grid grid-cols-4 gap-2 px-3 py-2 bg-slate-50 dark:bg-navy-800/70 text-[10px] font-bold uppercase text-slate-500">
                  <span>Size</span>
                  <span>Retail (Rs.)</span>
                  <span>Wholesale</span>
                  <span>MRP</span>
                </div>
                {((priceProd.selling_units || []) as Record<string, unknown>[]).map((u) => {
                  const id = String(u.id);
                  const f = priceForm.units[id] || { retail: '', wholesale: '', mrp: '' };
                  const setF = (k: 'retail' | 'wholesale' | 'mrp', v: string) =>
                    setPriceForm({ ...priceForm, units: { ...priceForm.units, [id]: { ...f, [k]: v } } });
                  return (
                    <div key={id} className="grid grid-cols-4 gap-2 px-3 py-2 items-center border-t border-slate-100 dark:border-navy-800">
                      <span className="text-xs font-semibold">{String(u.label)}</span>
                      {(['retail', 'wholesale', 'mrp'] as const).map((k) => (
                        <input
                          key={k}
                          type="number"
                          min="0"
                          step="0.01"
                          required={k === 'retail'}
                          value={f[k]}
                          onChange={(e) => setF(k, e.target.value)}
                          placeholder={k === 'retail' ? '0.00' : 'same'}
                          className="w-full px-2 py-1.5 rounded-lg border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 font-mono text-xs"
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {(['retail', 'wholesale', 'mrp'] as const).map((k) => (
                  <label key={k} className="block text-xs font-semibold capitalize">
                    {k} (Rs.)
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required={k === 'retail'}
                      value={priceForm[k]}
                      onChange={(e) => setPriceForm({ ...priceForm, [k]: e.target.value })}
                      placeholder={k === 'retail' ? '0.00' : 'same'}
                      className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 font-mono"
                    />
                  </label>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setPriceProd(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="gold" disabled={savingPrice}>
                <Tag className="w-4 h-4" /> {savingPrice ? 'Saving…' : 'Save Prices'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={Boolean(adjustProd)} onClose={() => setAdjustProd(null)} title={`Adjust Stock: ${String(adjustProd?.name || '')}`}>
        <form onSubmit={handleAdjust} className="space-y-4 text-xs">
          {branchPicker}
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
            <Button type="submit" variant="gold" disabled={saving}>{saving ? 'Saving…' : 'Commit Adjustment'}</Button>
          </div>
        </form>
      </Modal>

      {/* Unpack Case/Pack Modal */}
      <Modal open={Boolean(unpackProd)} onClose={() => setUnpackProd(null)} title={`Unpack Sealed Case/Pack: ${String(unpackProd?.name || '')}`}>
        {unpackProd && (
          <div className="space-y-3 text-xs">
            {branchPicker}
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
      <EditRecordModal
        open={Boolean(editProd)}
        title={`Edit Product: ${String(editProd?.name || '')}`}
        fields={[
          { key: 'name', label: 'Product Name', required: true },
          { key: 'sku', label: 'SKU', required: true },
          { key: 'barcode', label: 'Barcode' },
          { key: 'size_label', label: 'Size / Pack' },
          { key: 'brand_id', label: 'Brand', type: 'select', options: meta.brands.map((b) => ({ value: String(b.id), label: String(b.name) })) },
          { key: 'category_id', label: 'Category', type: 'select', options: meta.categories.map((c) => ({ value: String(c.id), label: String(c.name) })) },
          { key: 'colour_name', label: 'Colour name' },
          { key: 'colour_code', label: 'Colour code' },
          { key: 'reorder_level', label: 'Warn when stock is at or below', type: 'number' },
          { key: 'image_url', label: 'Photo URL' },
          { key: 'colour_hex', label: 'Colour (hex, e.g. #1E3A8A)' },
          { key: 'description', label: 'Description', type: 'textarea' },
        ] as EditField[]}
        initial={editProd}
        onClose={() => setEditProd(null)}
        onSave={saveProd}
      />
      <SellingSizes
        product={sizesProd}
        units={meta.units}
        onClose={() => setSizesProd(null)}
        onSaved={() => {
          setSizesProd(null);
          loadAll();
        }}
      />
      <ImportProducts open={importOpen} onClose={() => setImportOpen(false)} branchId={targetBranchId} branchPicker={branchPicker} onDone={loadAll} />
      <ConfirmRemoveModal
        open={Boolean(removeProd)}
        name={String(removeProd?.name || '')}
        onClose={() => setRemoveProd(null)}
        onConfirm={confirmRemoveProd}
      />

    </div>
  );
}
