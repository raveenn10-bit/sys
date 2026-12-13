import React, { useState } from 'react';
import { Printer } from 'lucide-react';
import { Button, Modal } from './ui';
import { formatDateTimeLK, formatLkr, formatQtyMilli } from '../lib/format';

export interface PrintableInvoiceData {
  invoice: Record<string, unknown>;
  items: Record<string, unknown>[];
  branding: {
    name: string;
    phone: string;
    logo_url?: string | null;
    invoice_footer?: string;
  };
}

export function InvoicePrintModal({
  open,
  onClose,
  data,
}: {
  open: boolean;
  onClose: () => void;
  data: PrintableInvoiceData | null;
}) {
  const [format, setFormat] = useState<'80mm' | '58mm' | 'A4'>('80mm');

  if (!data) return null;
  const { invoice, items, branding } = data;
  const widthClass = format === '58mm' ? 'max-w-[230px] text-[11px]' : format === '80mm' ? 'max-w-[320px] text-xs' : 'max-w-[740px] text-sm';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Invoice ${String(invoice.invoice_number || '')}`}
      subtitle="Select 58mm Thermal, 80mm Thermal, or A4 Commercial Invoice layout"
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5 pb-4 border-b border-slate-200 dark:border-navy-700">
        <div className="flex gap-2">
          {(['58mm', '80mm', 'A4'] as const).map((f) => (
            <Button key={f} size="sm" variant={format === f ? 'gold' : 'secondary'} onClick={() => setFormat(f)}>
              {f === 'A4' ? 'A4 / PDF Invoice' : `${f} Thermal`}
            </Button>
          ))}
        </div>
        <Button variant="primary" onClick={() => window.print()}>
          <Printer className="w-4 h-4" /> Print / Save PDF
        </Button>
      </div>

      <div className="flex justify-center bg-slate-100 dark:bg-navy-950 p-6 rounded-xl overflow-x-auto">
        <div
          id="printable-invoice"
          className={`w-full ${widthClass} bg-white text-slate-900 p-5 rounded-lg shadow border border-slate-200 font-mono`}
        >
          <div className="text-center border-b border-dashed border-slate-400 pb-3 mb-3">
            {branding.logo_url && (
              <img src={branding.logo_url} alt={branding.name} className="h-12 mx-auto mb-2 object-contain" />
            )}
            <h2 className="font-bold text-base uppercase tracking-wide">{branding.name}</h2>
            <p className="text-[11px] text-slate-600">{String(invoice.branch_name || '')}</p>
            {Boolean(invoice.branch_address) && <p className="text-[11px] text-slate-600">{String(invoice.branch_address)}</p>}
            <p className="text-[11px] text-slate-600">Tel: {String(invoice.branch_phone || branding.phone)}</p>
          </div>

          <div className="space-y-1 text-[11px] mb-3 border-b border-dashed border-slate-400 pb-2">
            <div className="flex justify-between">
              <span>Invoice #:</span>
              <span className="font-bold">{String(invoice.invoice_number)}</span>
            </div>
            <div className="flex justify-between">
              <span>Date:</span>
              <span>{formatDateTimeLK(String(invoice.created_at || new Date().toISOString()))}</span>
            </div>
            <div className="flex justify-between">
              <span>Customer:</span>
              <span>{String(invoice.customer_name || 'Walk-In Retail')}</span>
            </div>
            <div className="flex justify-between">
              <span>Tier / Status:</span>
              <span>
                {String(invoice.price_tier)} • {String(invoice.payment_status)}
              </span>
            </div>
          </div>

          <table className="no-cards w-full mb-3">
            <thead>
              <tr className="border-b border-slate-400 text-left">
                <th className="py-1">Item</th>
                <th className="py-1 px-2 text-right">Qty</th>
                <th className="py-1 pl-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it, idx) => (
                <tr key={idx} className="border-b border-dotted border-slate-300">
                  <td className="py-1.5 pr-2">
                    <div className="font-semibold">{String(it.product_name_snapshot)}</div>
                    <div className="text-[10px] text-slate-500">
                      {String(it.unit_label_snapshot)} @ {formatLkr(Number(it.unit_price_cents))}
                    </div>
                  </td>
                  <td className="py-1.5 px-2 text-right whitespace-nowrap">
                    {formatQtyMilli(Number(it.qty_milli))}
                  </td>
                  <td className="py-1.5 pl-2 text-right whitespace-nowrap font-semibold">
                    {formatLkr(Number(it.line_total_cents))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1 border-t border-dashed border-slate-400 pt-2">
            <div className="flex justify-between">
              <span>Subtotal:</span>
              <span>{formatLkr(Number(invoice.subtotal_cents))}</span>
            </div>
            {Number(invoice.item_discount_cents) + Number(invoice.invoice_discount_cents) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discounts:</span>
                <span>-{formatLkr(Number(invoice.item_discount_cents) + Number(invoice.invoice_discount_cents))}</span>
              </div>
            )}
            {Number(invoice.loyalty_discount_cents) > 0 && (
              <div className="flex justify-between text-amber-700">
                <span>Loyalty Redeemed ({String(invoice.loyalty_points_redeemed)} pts):</span>
                <span>-{formatLkr(Number(invoice.loyalty_discount_cents))}</span>
              </div>
            )}
            <div className="flex justify-between font-bold text-sm border-t border-slate-400 pt-1.5">
              <span>GRAND TOTAL:</span>
              <span>{formatLkr(Number(invoice.total_cents))}</span>
            </div>
            <div className="flex justify-between">
              <span>Paid:</span>
              <span>{formatLkr(Number(invoice.paid_cents))}</span>
            </div>
            {Number(invoice.change_cents) > 0 && (
              <div className="flex justify-between">
                <span>Change:</span>
                <span>{formatLkr(Number(invoice.change_cents))}</span>
              </div>
            )}
            {Number(invoice.balance_due_cents) > 0 && (
              <div className="flex justify-between font-bold text-red-700">
                <span>Credit Balance Due:</span>
                <span>{formatLkr(Number(invoice.balance_due_cents))}</span>
              </div>
            )}
            {Number(invoice.loyalty_points_earned) > 0 && (
              <div className="text-center text-[10px] pt-2 text-slate-600">
                Loyalty Points Earned: +{String(invoice.loyalty_points_earned)} pts
              </div>
            )}
          </div>

          <p className="text-center text-[10px] text-slate-500 mt-4 pt-2 border-t border-dashed border-slate-400">
            {branding.invoice_footer || 'Thank you for shopping with us!'}
          </p>
        </div>
      </div>
    </Modal>
  );
}
