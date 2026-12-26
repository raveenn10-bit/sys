import React, { useEffect, useRef, useState } from 'react';
import { apiFetch, createIdempotencyKey } from '../lib/api';
import { formatLkr, formatQtyMilli } from '../lib/format';
import { Button, Modal, Skeleton, useToast } from './ui';

type Line = { id: string; product_name_snapshot: string; unit_label_snapshot: string; base_unit_code: string; base_qty_milli: number; returned_base_qty_milli: number };
type Detail = { invoice: Record<string, unknown>; items: Line[] };
const input = 'px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950';

/** Full or part return with a reason and the condition of the goods. The server works out the exact refund. */
export function ReturnModal({ invoiceId, onClose, onDone }: { invoiceId: string | null; onClose: () => void; onDone: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [condition, setCondition] = useState<'GOOD' | 'DAMAGED' | 'WASTAGE'>('GOOD');
  const [method, setMethod] = useState('CASH');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef('');
  const { pushToast } = useToast();

  useEffect(() => {
    setDetail(null);
    setQty({});
    setReason('');
    setCondition('GOOD');
    if (!invoiceId) return;
    key.current = createIdempotencyKey('ret');
    apiFetch<Detail>(`/api/pos/invoices/${invoiceId}`)
      .then((d) => {
        setDetail(d);
        setMethod(Number(d.invoice.balance_due_cents) >= Number(d.invoice.total_cents) ? 'CREDIT_NOTE' : 'CASH');
      })
      .catch((err) => {
        pushToast({ type: 'error', title: 'Could not open invoice', description: err instanceof Error ? err.message : '' });
        onClose();
      });
  }, [invoiceId]);

  const left = (l: Line) => (Number(l.base_qty_milli) - Number(l.returned_base_qty_milli)) / 1000;
  const items = (detail?.items ?? []).filter((l) => Number(qty[l.id]) > 0).map((l) => ({ invoice_item_id: l.id, return_base_qty_milli: Math.round(Number(qty[l.id]) * 1000), restock_condition: condition }));
  const due = Number(detail?.invoice.balance_due_cents ?? 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const r = await apiFetch<{ return_number: string; total_refund_cents: number; paid_out_cents: number; credit_cancelled_cents: number }>('/api/pos/returns', {
        method: 'POST',
        body: JSON.stringify({ invoice_id: invoiceId, refund_method: method, reason, idempotency_key: key.current, items }),
      });
      pushToast({
        type: 'success',
        title: `Return ${r.return_number} saved`,
        description: r.paid_out_cents > 0 ? `Give the customer ${formatLkr(r.paid_out_cents)}` : `Credit reduced by ${formatLkr(r.credit_cancelled_cents ?? r.total_refund_cents)}. No money to pay out.`,
      });
      onDone();
    } catch (err) {
      pushToast({ type: 'error', title: 'Return not saved', description: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={Boolean(invoiceId)} onClose={onClose} title={`Return ${String(detail?.invoice.invoice_number ?? '')}`} subtitle="Enter how much of each item came back">
      {!detail ? (
        <Skeleton className="h-40" />
      ) : (
        <form onSubmit={submit} className="space-y-4 text-xs">
          <div className="space-y-2">
            {detail.items.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-navy-700">
                <div className="min-w-0 flex-1 basis-40">
                  <div className="font-bold">{l.product_name_snapshot}</div>
                  <div className="text-slate-500">
                    {l.unit_label_snapshot} • can return {formatQtyMilli(left(l) * 1000, l.base_unit_code)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number" step="any" min="0" max={left(l)} disabled={left(l) <= 0} placeholder="0" aria-label={`Return quantity of ${l.product_name_snapshot}`}
                    value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} className={`w-24 font-mono ${input}`}
                  />
                  <span>{l.base_unit_code}</span>
                  <Button type="button" size="sm" variant="secondary" disabled={left(l) <= 0} onClick={() => setQty({ ...qty, [l.id]: String(left(l)) })}>All</Button>
                </div>
              </div>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="font-semibold">
              Condition
              <select value={condition} onChange={(e) => setCondition(e.target.value as typeof condition)} className={`mt-1 w-full ${input}`}>
                <option value="GOOD">Good: put back in stock</option>
                <option value="DAMAGED">Damaged: do not put back</option>
                <option value="WASTAGE">Used or wasted: do not put back</option>
              </select>
            </label>
            <label className="font-semibold">
              Refund by
              <select value={method} onChange={(e) => setMethod(e.target.value)} className={`mt-1 w-full ${input}`}>
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
                <option value="EXCHANGE">Exchange for other goods</option>
                {due > 0 && <option value="CREDIT_NOTE">Reduce customer credit</option>}
              </select>
            </label>
          </div>
          {due > 0 && <p className="text-amber-700 dark:text-amber-400">{formatLkr(due)} of this bill is still unpaid. That is cancelled first; only paid money is given back.</p>}
          <label className="block font-semibold">
            Reason
            <input required minLength={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong colour" className={`mt-1 w-full ${input}`} />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="danger" disabled={busy || !items.length}>{busy ? 'Saving…' : 'Save return'}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
