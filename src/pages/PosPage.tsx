import { motion, AnimatePresence } from 'framer-motion';
import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Barcode,
  Trash2,
  PauseCircle,
  PlayCircle,
  Printer,
  RotateCcw,
  Award,
  CheckCircle2,
  Droplets,
  Boxes,
  Clock,
  Plus,
} from 'lucide-react';
import {
  NetworkError,
  apiFetch,
  createIdempotencyKey,
  getOfflineQueue,
  removeQueuedInvoice,
  deleteLocalDraftBill,
  enqueueOfflineInvoice,
  getLocalDraftBills,
  saveLocalDraftBill,
} from '../lib/api';
import { formatDateTimeLK, formatLkr, formatQtyMilli } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
import { InvoicePrintModal, type PrintableInvoiceData } from '../components/InvoicePrintModal';
import { useWriteBranch } from '../components/BranchPicker';
import { ReturnModal } from '../components/ReturnModal';
import { ShiftBar } from '../components/ShiftBar';
import type { BranchSummary, UserProfile } from '../components/Layout';

interface SellingUnit {
  id: string;
  label: string;
  unit_code: string;
  conversion_factor_milli: number;
  retail_cents: number;
  wholesale_cents: number;
  mrp_cents: number;
  barcode?: string | null;
}

interface ProductItem {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  brand_name: string;
  category_name: string;
  base_unit_code: string;
  allow_fractional: number;
  allow_custom_qty: number;
  is_case_pack_managed: number;
  colour_code: string | null;
  colour_hex: string | null;
  size_label: string | null;
  image_url: string | null;
  default_retail_cents: number;
  default_wholesale_cents: number;
  default_mrp_cents: number;
  on_hand_milli: number;
  selling_units: SellingUnit[];
}

interface CartLine {
  key: string;
  product: ProductItem;
  sellingUnit: SellingUnit | null;
  qty: number; // selling unit count OR custom base qty
  isCustomFractional: boolean;
  unitPriceCents: number;
  discountType: 'FIXED' | 'PERCENT';
  discountInput: number; // LKR if FIXED, % if PERCENT
}

export function PosPage({
  selectedBranchId,
  branches,
  branding,
  isOnline,
  user,
  onQueueChange,
}: {
  selectedBranchId: string;
  branches: BranchSummary[];
  branding: { name: string; phone: string; logo_url?: string | null; invoice_footer?: string };
  isOnline: boolean;
  user: UserProfile;
  onQueueChange: () => void;
}) {
  const { branchId: activeBranchId, picker: branchPicker } = useWriteBranch(selectedBranchId, branches);
  const canOverridePrice = user.role_slug === 'super_admin' || Boolean(user.permissions.pos?.includes('approve'));
  const [taxBps, setTaxBps] = useState(0);
  const [returnInvoiceId, setReturnInvoiceId] = useState<string | null>(null);
  const [shiftTick, setShiftTick] = useState(0);
  // One key per bill: pressing Finalize again after an error can never create a second invoice
  const billKey = useRef<string | null>(null);
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [customers, setCustomers] = useState<Record<string, unknown>[]>([]);
  const [invoices, setInvoices] = useState<Record<string, unknown>[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [priceTier, setPriceTier] = useState<'RETAIL' | 'WHOLESALE' | 'MRP'>('RETAIL');
  const [customerId, setCustomerId] = useState('cust_walkin');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [invDiscType, setInvDiscType] = useState<'FIXED' | 'PERCENT'>('FIXED');
  const [invDiscVal, setInvDiscVal] = useState(0);
  const [payMethod, setPayMethod] = useState<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'CHEQUE' | 'CREDIT'>('CASH');
  const [tenderedLkr, setTenderedLkr] = useState('');
  const [splitSecondMethod, setSplitSecondMethod] = useState<'NONE' | 'CARD' | 'BANK_TRANSFER' | 'CREDIT'>('NONE');
  const [splitSecondLkr, setSplitSecondLkr] = useState('');
  const [loyaltyPhone, setLoyaltyPhone] = useState('');
  const [loyaltyBalance, setLoyaltyBalance] = useState<number | null>(null);
  const [loyaltyRedeemPts, setLoyaltyRedeemPts] = useState(0);
  const [loyaltyRate, setLoyaltyRate] = useState(100);

  // Fractional / Unit Selector Modal
  const [unitModalProd, setUnitModalProd] = useState<ProductItem | null>(null);
  const [customQtyStr, setCustomQtyStr] = useState('');

  // Held Bills, History & Print
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  // Phone: hide the floating 'View Bill' bar while the bill itself is on screen
  const [billInView, setBillInView] = useState(true);
  useEffect(() => {
    const el = document.getElementById('pos-cart');
    if (!el || !('IntersectionObserver' in window)) return;
    const io = new IntersectionObserver(([entry]) => setBillInView(entry.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [printData, setPrintData] = useState<PrintableInvoiceData | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { pushToast } = useToast();

  async function loadPosData() {
    try {
      const [pRes, cRes, iRes] = await Promise.all([
        apiFetch<{ products: ProductItem[] }>(`/api/products?branch_id=${encodeURIComponent(activeBranchId)}`),
        apiFetch<{ customers: Record<string, unknown>[] }>(`/api/customers`),
        apiFetch<{ invoices: Record<string, unknown>[] }>(`/api/pos/invoices?branch_id=${encodeURIComponent(activeBranchId)}`),
      ]);
      setProducts(pRes.products);
      setCustomers(cRes.customers);
      setInvoices(iRes.invoices);
    } catch (err) {
      if (!(err instanceof NetworkError)) pushToast({ type: 'error', title: 'Could not load products', description: err instanceof Error ? err.message : '' });
    }
  }

  async function loadInvoices(q = '') {
    try {
      const r = await apiFetch<{ invoices: Record<string, unknown>[] }>(`/api/pos/invoices?branch_id=${encodeURIComponent(activeBranchId)}&q=${encodeURIComponent(q)}`);
      setInvoices(r.invoices);
    } catch {
      // the list keeps its last content
    }
  }

  useEffect(() => {
    if (activeBranchId) loadPosData();
  }, [activeBranchId]);
  useEffect(() => {
    apiFetch<{ settings: { tax_enabled: number; tax_rate_bps: number } }>('/api/settings')
      .then((r) => setTaxBps(Number(r.settings.tax_enabled) === 1 ? Number(r.settings.tax_rate_bps) : 0))
      .catch(() => undefined);
  }, []);

  function priceForTier(p: ProductItem, su: SellingUnit | null, tier = priceTier): number {
    if (su) {
      return tier === 'WHOLESALE' ? su.wholesale_cents : tier === 'MRP' ? su.mrp_cents : su.retail_cents;
    }
    return tier === 'WHOLESALE'
      ? p.default_wholesale_cents
      : tier === 'MRP'
        ? p.default_mrp_cents
        : p.default_retail_cents;
  }

  function changeTier(tier: typeof priceTier) {
    setPriceTier(tier);
    // Items already on the bill follow the new price list (prices typed by a manager stay)
    setCart((prev) =>
      prev.map((l) => {
        if (l.unitPriceCents !== priceForTier(l.product, l.sellingUnit)) return l;
        return { ...l, unitPriceCents: priceForTier(l.product, l.sellingUnit, tier) || l.unitPriceCents };
      })
    );
  }

  function resetBill() {
    billKey.current = null;
    setCart([]);
    setTenderedLkr('');
    setSplitSecondMethod('NONE');
    setSplitSecondLkr('');
    setInvDiscVal(0);
    setLoyaltyRedeemPts(0);
    setLoyaltyPhone('');
    setLoyaltyBalance(null);
    setPayMethod('CASH');
    setCustomerId('cust_walkin');
  }

  function addProductToCart(p: ProductItem, su: SellingUnit | null = null, qty = 1, isCustomFractional = false) {
    if (!su && !isCustomFractional && (p.selling_units.length > 0 || p.allow_custom_qty === 1)) {
      setUnitModalProd(p);
      setCustomQtyStr('');
      return;
    }
    const key = `${p.id}::${su ? su.id : isCustomFractional ? 'custom' : 'base'}`;
    const unitPriceCents = priceForTier(p, su);
    if (unitPriceCents <= 0) {
      pushToast({ type: 'warning', title: 'Price not set', description: `Set a price for ${p.name} in Inventory → Price first.` });
      return;
    }
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.key === key);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = { ...copy[idx], qty: Number((copy[idx].qty + qty).toFixed(3)) };
        return copy;
      }
      return [...prev, { key, product: p, sellingUnit: su, qty, isCustomFractional, unitPriceCents, discountType: 'FIXED', discountInput: 0 }];
    });
    setUnitModalProd(null);
  }

  function handleBarcodeScan(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' || !search.trim()) return;
    const code = search.trim().toLowerCase();
    // A size can have its own barcode (e.g. the 250ml bottle): scanning it adds exactly that size
    for (const p of products) {
      const su = p.selling_units.find((u) => u.barcode && u.barcode.toLowerCase() === code);
      if (su) {
        addProductToCart(p, su);
        setSearch('');
        return;
      }
    }
    const match = products.find((p) => (p.barcode || '').toLowerCase() === code || p.sku.toLowerCase() === code);
    if (match) {
      addProductToCart(match);
      setSearch('');
    } else if (filteredProducts.length === 0) {
      pushToast({ type: 'warning', title: 'Product not found', description: search.trim() });
    }
  }

  // Exact Integer-Cent Totals
  const lineTotals = cart.map((l) => {
    const qtyMilli = Math.round(l.qty * 1000);
    const gross = Math.round((qtyMilli * l.unitPriceCents) / 1000);
    const disc =
      l.discountType === 'PERCENT'
        ? Math.round((gross * Math.min(10000, Math.round(l.discountInput * 100))) / 10000)
        : Math.min(gross, Math.round(l.discountInput * 100));
    return { gross, disc, net: Math.max(0, gross - disc) };
  });

  const subtotalCents = lineTotals.reduce((a, b) => a + b.gross, 0);
  const itemDiscCents = lineTotals.reduce((a, b) => a + b.disc, 0);
  const afterItemDisc = subtotalCents - itemDiscCents;
  const invDiscCents =
    invDiscType === 'PERCENT'
      ? Math.round((afterItemDisc * Math.min(10000, Math.round(invDiscVal * 100))) / 10000)
      : Math.min(afterItemDisc, Math.round(invDiscVal * 100));
  const taxCents = Math.round(((afterItemDisc - invDiscCents) * taxBps) / 10000);
  const loyaltyDiscCents = Math.min(afterItemDisc - invDiscCents + taxCents, loyaltyRedeemPts * loyaltyRate);
  const grandTotalCents = afterItemDisc - invDiscCents + taxCents - loyaltyDiscCents;

  const splitCents = splitSecondMethod !== 'NONE' && splitSecondMethod !== 'CREDIT' && splitSecondLkr ? Math.round(Number(splitSecondLkr) * 100) : 0;
  // Left empty, the first amount is whatever the second payment does not cover
  const primaryTenderCents =
    payMethod === 'CREDIT' ? 0 : tenderedLkr !== '' ? Math.round(Number(tenderedLkr) * 100) : Math.max(0, grandTotalCents - (splitSecondMethod !== 'NONE' && splitSecondLkr ? Math.round(Number(splitSecondLkr) * 100) : splitCents));
  const secondTenderCents = splitSecondMethod !== 'NONE' && splitSecondLkr ? Math.round(Number(splitSecondLkr) * 100) : 0;
  const paidNowCents = primaryTenderCents + (payMethod === 'CREDIT' ? 0 : splitCents);
  const changeCents = Math.max(0, paidNowCents - grandTotalCents);
  const creditCents = Math.max(0, grandTotalCents - paidNowCents);

  async function lookupLoyalty() {
    if (!loyaltyPhone.trim()) return;
    try {
      const res = await apiFetch<{ account: { points_balance: number } | null; config: { redeemCentsPerPoint: number } }>(`/api/loyalty/lookup/${encodeURIComponent(loyaltyPhone.trim())}`);
      setLoyaltyRate(res.config.redeemCentsPerPoint);
      if (res.account) {
        setLoyaltyBalance(res.account.points_balance);
        pushToast({ type: 'info', title: 'Loyalty Account Found', description: `${res.account.points_balance} active points available` });
      } else {
        setLoyaltyBalance(0);
        pushToast({ type: 'warning', title: 'New Loyalty Member', description: 'Account will be auto-created on invoice completion' });
      }
    } catch {
      pushToast({ type: 'error', title: 'Lookup failed' });
    }
  }

  async function handleCheckout() {
    if (cart.length === 0 || submitting) return;
    if (creditCents > 0 && customerId === 'cust_walkin') {
      pushToast({ type: 'warning', title: `${formatLkr(creditCents)} is not paid`, description: 'Enter the full amount, or choose a registered customer to sell on credit.' });
      return;
    }
    setSubmitting(true);
    billKey.current ??= createIdempotencyKey('pos');
    const idempotencyKey = billKey.current;

    const payments: Array<{ method: string; amount_cents: number }> = [
      { method: payMethod, amount_cents: payMethod === 'CREDIT' ? creditCents : primaryTenderCents },
    ];
    if (payMethod !== 'CREDIT' && splitSecondMethod !== 'NONE' && secondTenderCents > 0) {
      payments.push({ method: splitSecondMethod, amount_cents: secondTenderCents });
    }

    const payload = {
      branch_id: activeBranchId,
      customer_id: customerId || null,
      price_tier: priceTier,
      items: cart.map((l) => ({
        product_id: l.product.id,
        selling_unit_id: l.sellingUnit?.id ?? null,
        qty_milli: Math.round(l.qty * 1000),
        custom_base_qty_milli: l.isCustomFractional ? Math.round(l.qty * 1000) : undefined,
        unit_price_cents: l.unitPriceCents,
        discount_type: l.discountType,
        discount_value: l.discountType === 'PERCENT' ? Math.min(10000, Math.round(l.discountInput * 100)) : Math.round(l.discountInput * 100),
      })),
      invoice_discount_type: invDiscType,
      invoice_discount_value: invDiscType === 'PERCENT' ? Math.min(10000, Math.round(invDiscVal * 100)) : Math.round(invDiscVal * 100),
      loyalty_phone: loyaltyPhone.trim() || null,
      loyalty_points_to_redeem: loyaltyRedeemPts,
      payments,
      idempotency_key: idempotencyKey,
    };

    const saveOffline = () => {
      enqueueOfflineInvoice(payload);
      onQueueChange();
      resetBill();
      pushToast({ type: 'warning', title: 'Bill saved on this computer', description: 'It will be sent by itself when the internet is back. Do not enter it again.' });
    };
    if (!isOnline) {
      saveOffline();
      setSubmitting(false);
      return;
    }

    try {
      const res = await apiFetch<Omit<PrintableInvoiceData, 'branding'>>('/api/pos/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      pushToast({
        type: 'success',
        title: `Invoice ${String(res.invoice.invoice_number)} Finalized`,
        description: `Total ${formatLkr(Number(res.invoice.total_cents))}`,
      });
      setPrintData({ ...res, branding });
      // Update stock on screen from the bill instead of downloading the whole catalogue after every sale
      const sold = new Map<string, number>();
      for (const it of res.items) sold.set(String(it.product_id), (sold.get(String(it.product_id)) ?? 0) + Number(it.base_qty_milli));
      setProducts((prev) => prev.map((p) => (sold.has(p.id) ? { ...p, on_hand_milli: p.on_hand_milli - sold.get(p.id)! } : p)));
      resetBill();
      loadInvoices();
      setShiftTick((t) => t + 1);
    } catch (err) {
      // The bill may already be saved on the server, so it is queued under the same key: sent again, never billed twice
      if (err instanceof NetworkError) saveOffline();
      else pushToast({ type: 'error', title: 'Checkout Blocked', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setSubmitting(false);
    }
  }

  function handleHoldBill() {
    if (!cart.length) return;
    saveLocalDraftBill({
      id: `hold_${Date.now()}`,
      label: `Held Bill (${cart.length} items • ${formatLkr(grandTotalCents)})`,
      branchId: activeBranchId,
      createdAt: new Date().toISOString(),
      data: { cart, customerId, priceTier, invDiscType, invDiscVal, loyaltyPhone },
    });
    resetBill();
    pushToast({ type: 'info', title: 'Bill Held', description: 'Resume anytime from Held Bills' });
  }

  const categories = ['ALL', ...Array.from(new Set(products.map((p) => p.category_name).filter(Boolean)))];
  const filteredProducts = products.filter((p) => {
    const matchCat = categoryFilter === 'ALL' || p.category_name === categoryFilter;
    const q = search.toLowerCase();
    const matchQ =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      (p.barcode || '').includes(q) ||
      (p.colour_code || '').toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  const shownProducts = filteredProducts.slice(0, 120);
  const heldBills = getLocalDraftBills().filter((h) => h.branchId === activeBranchId);
  const waiting = getOfflineQueue();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
      {/* Left: Fast Product Grid & Barcode Search */}
      <div id="pos-products" className="lg:col-span-7 xl:col-span-8 space-y-4 min-w-0 scroll-mt-20">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {branchPicker}
            <ShiftBar branchId={activeBranchId} refresh={shiftTick} />
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-0 basis-full sm:basis-auto sm:min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                ref={searchRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleBarcodeScan}
                placeholder="Scan barcode or search paint, colour code, SKU…"
                className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-sm focus:outline-none focus:border-gold-500"
              />
              <Barcode className="w-4 h-4 text-gold-500 absolute right-3.5 top-3" />
            </div>

            <div className="flex gap-1 bg-slate-100 dark:bg-navy-800 p-1 rounded-xl">
              {(['RETAIL', 'WHOLESALE', 'MRP'] as const).map((tier) => (
                <button
                  key={tier}
                  onClick={() => changeTier(tier)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    priceTier === tier ? 'bg-navy-900 text-gold-400 dark:bg-gold-500 dark:text-navy-950' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>

            <Button size="sm" variant="secondary" onClick={() => setHeldModalOpen(true)}>
              <PlayCircle className="w-4 h-4" /> Held ({heldBills.length}){waiting.length > 0 ? ` • ${waiting.length} unsent` : ''}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => { setHistoryModalOpen(true); loadInvoices(); }}>
              <Clock className="w-4 h-4" /> History
            </Button>
          </div>

          <div className="chip-scroll flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1 snap-x">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setCategoryFilter(cat)}
                className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition ${
                  categoryFilter === cat
                    ? 'bg-gold-500 text-navy-950'
                    : 'bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-navy-700'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </Card>

        {/* Touch-Friendly Product Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
          {shownProducts.map((p) => {
            const outOfStock = p.on_hand_milli <= 0;
            return (
              <button
                key={p.id}
                disabled={outOfStock}
                onClick={() => addProductToCart(p)}
                className="pos-card group text-left rounded-2xl border border-slate-200 dark:border-navy-700 bg-white dark:bg-navy-900 p-3 hover:border-gold-500 hover:shadow-gold hover:-translate-y-1 active:scale-[0.97] transition-all duration-300 disabled:opacity-75 disabled:hover:translate-y-0 disabled:hover:shadow-none disabled:hover:border-slate-200 relative flex flex-col justify-between"
              >
                <div>
                  <div className="relative h-24 rounded-xl overflow-hidden bg-slate-100 dark:bg-navy-950 mb-2.5">
                    <img
                      src={p.image_url || '/assets/cat-paints.webp'}
                      alt={p.name}
                      loading="lazy"
                      className={`w-full h-full group-hover:scale-110 transition-transform duration-500 ease-out ${
                        (p.image_url || '').startsWith('/assets/products/') ? 'object-contain bg-white p-1' : 'object-cover'
                      }`}
                    />
                    {p.colour_hex && (
                      <span
                        className="absolute top-2 left-2 h-5 w-5 rounded-full border-2 border-white shadow"
                        style={{ backgroundColor: p.colour_hex }}
                        title={p.colour_code || ''}
                      />
                    )}
                    {outOfStock && (
                      <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-red-500/90 text-white text-[9px] font-bold uppercase tracking-wide">
                        Out of stock
                      </span>
                    )}
                    {p.allow_fractional === 1 && (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-navy-950/85 text-gold-400 text-[10px] font-bold flex items-center gap-0.5">
                        <Droplets className="w-2.5 h-2.5" /> Fractional
                      </span>
                    )}
                    {p.is_case_pack_managed === 1 && (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-blue-950/90 text-blue-300 text-[10px] font-bold flex items-center gap-0.5">
                        <Boxes className="w-2.5 h-2.5" /> Case/Pack
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] font-semibold text-gold-600 dark:text-gold-400 uppercase">{p.brand_name}</div>
                  <div className="text-xs font-bold text-navy-900 dark:text-white line-clamp-2 mt-0.5">{p.name}</div>
                </div>
                <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-navy-800 flex items-center justify-between">
                  <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400">
                    {priceForTier(p, p.selling_units[0] || null) > 0 ? (
                      formatLkr(priceForTier(p, p.selling_units[0] || null))
                    ) : (
                      <span className="font-sans text-[10px] text-amber-600 dark:text-amber-400">Price not set</span>
                    )}
                  </span>
                  <span className={`text-[10px] font-semibold ${outOfStock ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}`}>
                    {formatQtyMilli(p.on_hand_milli, p.base_unit_code)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
        {filteredProducts.length > shownProducts.length && (
          <p className="text-center text-xs text-slate-500">Showing {shownProducts.length} of {filteredProducts.length}. Type a name or code, or scan, to find the rest.</p>
        )}
        {products.length > 0 && filteredProducts.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No product matches “{search}”.</p>}
      </div>

      {/* Right: Billing Cart & Split/Credit/Loyalty Checkout */}
      <Card id="pos-cart" className="order-first lg:order-none lg:col-span-5 xl:col-span-4 p-4 space-y-4 lg:sticky lg:top-20 min-w-0 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display font-bold text-base whitespace-nowrap">Active Bill</h2>
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="gold"
              className="lg:hidden"
              onClick={() => document.getElementById('pos-products')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            >
              <Plus className="w-3.5 h-3.5" /> Add Items
            </Button>
            <Button size="sm" variant="secondary" onClick={handleHoldBill} disabled={!cart.length}>
              <PauseCircle className="w-3.5 h-3.5" /> Hold
            </Button>
            <Button size="sm" variant="ghost" onClick={resetBill} disabled={!cart.length}>
              Clear
            </Button>
          </div>
        </div>

        {/* Customer Selector */}
        <div className="space-y-2">
          <select
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
            className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs font-semibold"
          >
            {customers.map((c) => (
              <option key={String(c.id)} value={String(c.id)}>
                {String(c.name)} ({String(c.customer_type)}) {Number(c.credit_limit_cents) > 0 ? `• Limit ${formatLkr(Number(c.credit_limit_cents))}` : ''}
              </option>
            ))}
          </select>

          {/* Loyalty Phone Bar */}
          <div className="flex gap-1.5">
            <input
              value={loyaltyPhone}
              onChange={(e) => setLoyaltyPhone(e.target.value)}
              placeholder="Loyalty Phone (e.g. 0774561234)"
              className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs"
            />
            <Button size="sm" variant="secondary" onClick={lookupLoyalty}>
              <Award className="w-3.5 h-3.5 text-gold-500" /> Check
            </Button>
          </div>
          {loyaltyBalance !== null && loyaltyBalance > 0 && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-xl bg-gold-500/10 border border-gold-500/30 text-xs">
              <span className="font-semibold text-gold-600 dark:text-gold-400">Pts Available: {loyaltyBalance}</span>
              <input
                type="number"
                min={0}
                max={loyaltyBalance}
                value={loyaltyRedeemPts}
                onChange={(e) => setLoyaltyRedeemPts(Math.min(loyaltyBalance, Math.max(0, Number(e.target.value))))}
                className="w-20 px-2 py-0.5 rounded bg-white dark:bg-navy-900 border border-gold-500/40 text-right font-mono"
                placeholder="Redeem"
              />
            </div>
          )}
        </div>

        {/* Cart Lines */}
        <div className="max-h-[260px] overflow-y-auto divide-y divide-slate-100 dark:divide-navy-800">
          {cart.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">Tap any paint, thinner, or tool to add to bill</div>
          ) : (
            cart.map((l, idx) => (
              <div key={l.key} className="py-2.5 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold truncate">{l.product.name}</div>
                    <div className="text-[10px] text-slate-500">
                      {l.sellingUnit ? l.sellingUnit.label : `${l.qty} ${l.product.base_unit_code}`} •{' '}
                      {canOverridePrice ? (
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          aria-label={`Unit price of ${l.product.name}`}
                          defaultValue={(l.unitPriceCents / 100).toFixed(2)}
                          key={`${l.key}_${l.unitPriceCents}`}
                          onBlur={(e) => {
                            const v = Math.round(Number(e.target.value) * 100);
                            if (v > 0) setCart((prev) => prev.map((x) => (x.key === l.key ? { ...x, unitPriceCents: v } : x)));
                          }}
                          className="w-20 px-1.5 py-0.5 rounded border border-slate-200 dark:border-navy-700 bg-transparent font-mono text-[11px]"
                        />
                      ) : (
                        formatLkr(l.unitPriceCents)
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => setCart((prev) => prev.filter((x) => x.key !== l.key))}
                    aria-label={`Remove ${l.product.name}`}
                    className="p-1.5 -m-1.5 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      step={l.product.allow_fractional === 1 || l.product.allow_custom_qty === 1 ? 'any' : 1}
                      min={l.product.allow_fractional === 1 || l.product.allow_custom_qty === 1 ? '0.001' : 1}
                      aria-label={`Quantity of ${l.product.name}`}
                      value={l.qty || ''}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value));
                        setCart((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: v } : x)));
                      }}
                      className="w-16 px-2 py-1 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 font-mono text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, discountType: x.discountType === 'FIXED' ? 'PERCENT' : 'FIXED' } : x))
                        )
                      }
                      className="px-1.5 py-1 rounded bg-slate-100 dark:bg-navy-800 text-[10px] font-bold"
                      title="Toggle Rs. / % Line Discount"
                    >
                      {l.discountType === 'FIXED' ? 'Rs' : '%'}
                    </button>
                    <input
                      type="number"
                      min={0}
                      value={l.discountInput || ''}
                      placeholder="Disc"
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value));
                        setCart((prev) => prev.map((x, i) => (i === idx ? { ...x, discountInput: v } : x)));
                      }}
                      className="w-14 px-1.5 py-1 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 font-mono text-[11px]"
                    />
                  </div>
                  <span className="font-mono font-bold">{formatLkr(lineTotals[idx].net)}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Invoice Discount & Totals */}
        <div className="pt-3 border-t border-slate-200 dark:border-navy-800 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Invoice Discount:</span>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setInvDiscType(invDiscType === 'FIXED' ? 'PERCENT' : 'FIXED')}
                className="px-2 py-1 rounded bg-slate-100 dark:bg-navy-800 font-bold"
              >
                {invDiscType === 'FIXED' ? 'Rs.' : '%'}
              </button>
              <input
                type="number"
                min={0}
                value={invDiscVal || ''}
                onChange={(e) => setInvDiscVal(Math.max(0, Number(e.target.value)))}
                className="w-20 px-2 py-1 rounded-lg bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-right font-mono"
              />
            </div>
          </div>

          {taxCents > 0 && (
            <div className="flex justify-between text-slate-500">
              <span>Tax ({taxBps / 100}%)</span>
              <span className="font-mono">{formatLkr(taxCents)}</span>
            </div>
          )}
          <div className="flex justify-between font-display text-lg font-bold text-navy-900 dark:text-gold-400 pt-1">
            <span>TOTAL</span>
            <span>{formatLkr(grandTotalCents)}</span>
          </div>
        </div>

        {/* Payment & Split Payment Controls */}
        <div className="space-y-2">
          <div className="grid grid-cols-5 gap-1">
            {(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'CREDIT'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setPayMethod(m)}
                className={`py-1.5 rounded-lg text-[10px] font-bold transition ${
                  payMethod === m ? 'bg-navy-900 text-gold-400 dark:bg-gold-500 dark:text-navy-950' : 'bg-slate-100 dark:bg-navy-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {m === 'BANK_TRANSFER' ? 'BANK' : m}
              </button>
            ))}
          </div>

          {payMethod !== 'CREDIT' && (
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                value={tenderedLkr}
                onChange={(e) => setTenderedLkr(e.target.value)}
                placeholder={`Tendered (${(primaryTenderCents / 100).toFixed(2)})`}
                aria-label="Amount received"
                min={0}
                className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 font-mono text-xs"
              />
              <select
                value={splitSecondMethod}
                onChange={(e) => setSplitSecondMethod(e.target.value as 'NONE' | 'CARD' | 'BANK_TRANSFER' | 'CREDIT')}
                className="px-2 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 text-xs"
              >
                <option value="NONE">+ Split Payment</option>
                <option value="CARD">Split: Card</option>
                <option value="BANK_TRANSFER">Split: Bank</option>
                <option value="CREDIT">Split: Credit</option>
              </select>
            </div>
          )}

          {splitSecondMethod !== 'NONE' && payMethod !== 'CREDIT' && (
            <input
              type="number"
              value={splitSecondLkr}
              onChange={(e) => setSplitSecondLkr(e.target.value)}
              placeholder={`Second payment (${splitSecondMethod}) LKR`}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 font-mono text-xs"
            />
          )}

          {changeCents > 0 && (
            <div className="flex justify-between px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-xs font-bold">
              <span>Change to Return:</span>
              <span>{formatLkr(changeCents)}</span>
            </div>
          )}

          {creditCents > 0 && cart.length > 0 && (
            <div className="flex justify-between px-3 py-1.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 text-xs font-bold">
              <span>On credit:</span>
              <span>{formatLkr(creditCents)}</span>
            </div>
          )}

          <Button variant="gold" size="lg" className="w-full" disabled={cart.length === 0 || submitting || cart.some((l) => l.qty <= 0)} onClick={handleCheckout}>
            <CheckCircle2 className="w-4 h-4" /> {submitting ? 'Finalizing…' : `Finalize & Print (${formatLkr(grandTotalCents)})`}
          </Button>
        </div>
      </Card>

      {/* Fractional / Multi-Unit Selling Modal */}
      <Modal
        open={Boolean(unitModalProd)}
        onClose={() => setUnitModalProd(null)}
        title={unitModalProd?.name || ''}
        subtitle={`Available Stock: ${formatQtyMilli(unitModalProd?.on_hand_milli || 0, unitModalProd?.base_unit_code || '')}`}
      >
        {unitModalProd && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {unitModalProd.selling_units.map((su) => (
                <button
                  key={su.id}
                  onClick={() => addProductToCart(unitModalProd, su, 1, false)}
                  className="p-3 rounded-xl border border-slate-200 dark:border-navy-700 hover:border-gold-500 text-left transition bg-slate-50 dark:bg-navy-950"
                >
                  <div className="font-bold text-sm">{su.label}</div>
                  <div className="text-xs text-blue-600 dark:text-gold-400 font-mono font-bold mt-1">
                    {formatLkr(priceForTier(unitModalProd, su))}
                  </div>
                </button>
              ))}
            </div>

            {unitModalProd.allow_custom_qty === 1 && (
              <div className="pt-4 border-t border-slate-200 dark:border-navy-700">
                {['L', 'kg'].includes(unitModalProd.base_unit_code) && (
                  <div className="flex flex-wrap gap-1.5 mb-3">
                    {[0.25, 0.5, 0.75, 1, 4, 5, 10, 20].map((q) => (
                      <Button key={q} size="sm" variant="secondary" onClick={() => addProductToCart(unitModalProd, null, q, true)}>
                        {q < 1 ? `${q * 1000}${unitModalProd.base_unit_code === 'L' ? 'ml' : 'g'}` : `${q}${unitModalProd.base_unit_code}`}
                      </Button>
                    ))}
                  </div>
                )}
                <label className="block text-xs font-bold mb-2">
                  Custom Fractional Quantity ({unitModalProd.base_unit_code}) — e.g. 350 ml, 1.25 L, 2.75 kg, 3.5 m
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    value={customQtyStr}
                    onChange={(e) => setCustomQtyStr(e.target.value)}
                    placeholder={`Enter exact ${unitModalProd.base_unit_code}…`}
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-700 font-mono text-sm"
                  />
                  <Button
                    variant="gold"
                    disabled={!(Number(customQtyStr) > 0)}
                    onClick={() => addProductToCart(unitModalProd, null, Number(customQtyStr), true)}
                  >
                    Add Custom Qty
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Held Bills Modal */}
      <Modal open={heldModalOpen} onClose={() => setHeldModalOpen(false)} title="Held Bills" subtitle="Resume or discard parked transactions">
        {waiting.length > 0 && (
          <div className="mb-4 space-y-2">
            <div className="text-xs font-bold">Bills not sent to the server yet</div>
            {waiting.map((w) => (
              <div key={w.idempotency_key} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-amber-300 dark:border-amber-700 text-xs">
                <div className="min-w-0">
                  <div className="font-bold">{formatDateTimeLK(w.created_at)} • {(w.payload.items as unknown[]).length} items</div>
                  <div className="text-slate-500">{w.status === 'CONFLICT' ? `Refused: ${w.error}` : 'Waiting for internet'}</div>
                </div>
                {w.status === 'CONFLICT' && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      if (!window.confirm('Delete this unsent bill? The sale will not be recorded.')) return;
                      removeQueuedInvoice(w.idempotency_key);
                      onQueueChange();
                      setHeldModalOpen(false);
                    }}
                  >
                    Delete
                  </Button>
                )}
              </div>
            ))}
            <p className="text-[11px] text-slate-500">Fix the reason (stock, price or credit), then press the sync button at the top to send again.</p>
          </div>
        )}
        {heldBills.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">No held bills at the moment.</p>
        ) : (
          <div className="space-y-2">
            {heldBills.map((h) => (
              <div key={h.id} className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-navy-700">
                <div>
                  <div className="font-bold text-sm">{h.label}</div>
                  <div className="text-xs text-slate-500">{formatDateTimeLK(h.createdAt)}</div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="gold"
                    onClick={() => {
                      const saved = h.data as { cart: CartLine[]; customerId: string; priceTier: 'RETAIL' | 'WHOLESALE' | 'MRP'; invDiscType?: 'FIXED' | 'PERCENT'; invDiscVal?: number; loyaltyPhone?: string };
                      if (cart.length) {
                        pushToast({ type: 'warning', title: 'Finish or hold the current bill first' });
                        return;
                      }
                      resetBill();
                      setCart(saved.cart);
                      setInvDiscType(saved.invDiscType ?? 'FIXED');
                      setInvDiscVal(saved.invDiscVal ?? 0);
                      setLoyaltyPhone(saved.loyaltyPhone ?? '');
                      setCustomerId(saved.customerId);
                      setPriceTier(saved.priceTier);
                      deleteLocalDraftBill(h.id);
                      setHeldModalOpen(false);
                    }}
                  >
                    Resume
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      deleteLocalDraftBill(h.id);
                      setHeldModalOpen(false);
                    }}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* Invoice History & Reprint / Return Modal */}
      <Modal open={historyModalOpen} onClose={() => setHistoryModalOpen(false)} title="Recent POS Invoices" maxWidth="max-w-4xl">
        <input
          onChange={(e) => loadInvoices(e.target.value)}
          placeholder="Search invoice number, customer or phone"
          aria-label="Search invoices"
          className="w-full mb-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-navy-700 bg-slate-50 dark:bg-navy-950 text-sm"
        />
        <div className="space-y-2 max-h-[60vh] overflow-y-auto">
          {invoices.map((inv) => (
            <div key={String(inv.id)} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-navy-950 border border-slate-200 dark:border-navy-800 text-xs">
              <div>
                <span className="font-mono font-bold text-sm">{String(inv.invoice_number)}</span>
                <span className="ml-2 text-slate-500">{String(inv.customer_name || 'Walk-In')}</span>
                <div className="text-[11px] text-slate-400">{formatDateTimeLK(String(inv.created_at))}</div>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={inv.payment_status === 'PAID' ? 'success' : 'warning'}>{String(inv.payment_status)}</Badge>
                <span className="font-mono font-bold">{formatLkr(Number(inv.total_cents))}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const detail = await apiFetch<Omit<PrintableInvoiceData, 'branding'>>(`/api/pos/invoices/${String(inv.id)}`);
                      setPrintData({ ...detail, branding });
                    } catch (err) {
                      pushToast({ type: 'error', title: 'Could not open invoice', description: err instanceof Error ? err.message : '' });
                    }
                  }}
                >
                  <Printer className="w-3.5 h-3.5" /> Reprint
                </Button>
                {inv.status !== 'COMPLETED' && <Badge tone="danger">{inv.status === 'RETURNED' ? 'RETURNED' : 'PART RETURNED'}</Badge>}
                {(inv.status === 'COMPLETED' || inv.status === 'PARTIALLY_RETURNED') && (
                  <Button size="sm" variant="ghost" onClick={() => setReturnInvoiceId(String(inv.id))}>
                    <RotateCcw className="w-3.5 h-3.5" /> Return
                  </Button>
                )}
              </div>
            </div>
          ))}
          {invoices.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No invoices found.</p>}
        </div>
      </Modal>

      <ReturnModal
        invoiceId={returnInvoiceId}
        onClose={() => setReturnInvoiceId(null)}
        onDone={() => {
          setReturnInvoiceId(null);
          loadPosData();
          setShiftTick((t) => t + 1);
        }}
      />

      <InvoicePrintModal open={Boolean(printData)} onClose={() => setPrintData(null)} data={printData} />

      {/* Phone: floating cart bar */}
      <AnimatePresence>
        {cart.length > 0 && !billInView && (
          <motion.button
            type="button"
            initial={{ y: 80, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 80, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            onClick={() => document.getElementById('pos-cart')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            className="pos-cart-bar lg:hidden fixed inset-x-3 z-30 flex items-center justify-between gap-3 rounded-2xl bg-navy-900 text-white px-4 py-3 shadow-2xl border border-gold-500/40"
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <motion.span
                key={cart.length}
                initial={{ scale: 1.5 }}
                animate={{ scale: 1 }}
                className="grid place-items-center w-7 h-7 rounded-full bg-gold-500 text-navy-950 text-xs font-bold"
              >
                {cart.length}
              </motion.span>
              View Bill
            </span>
            <span className="font-mono font-bold text-gold-300">{formatLkr(grandTotalCents)}</span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
