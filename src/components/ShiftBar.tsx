import React, { useEffect, useState } from 'react';
import { Lock, Wallet } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr } from '../lib/format';
import { Button, Modal, useToast } from './ui';

type Shift = { id: string; opened_at: string; closed_at: string; opening_float_cents: number; expected_cash_cents: number; counted_cash_cents: number; variance_cents: number; cashier_name: string; invoice_count: number; sales_cents: number };
const input = 'mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 font-mono text-sm';

/** Cashier drawer: open with a float, close with the counted cash, see recent closings. */
export function ShiftBar({ branchId, refresh }: { branchId: string; refresh: number }) {
  const [shift, setShift] = useState<Shift | null>(null);
  const [recent, setRecent] = useState<Shift[]>([]);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const { pushToast } = useToast();

  async function load() {
    if (!branchId) return;
    try {
      const r = await apiFetch<{ open_shift: Shift | null; recent: Shift[] }>(`/api/auth/shifts?branch_id=${encodeURIComponent(branchId)}`);
      setShift(r.open_shift);
      setRecent(r.recent);
    } catch {
      // offline: keep the last known state
    }
  }
  useEffect(() => {
    load();
  }, [branchId, refresh]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const cents = Math.round(Number(amount) * 100);
    try {
      if (shift) {
        const r = await apiFetch<{ shift: Shift }>(`/api/auth/shifts/${shift.id}/close`, { method: 'POST', body: JSON.stringify({ counted_cash_cents: cents, notes: notes || undefined }) });
        const v = Number(r.shift.variance_cents);
        pushToast({ type: v === 0 ? 'success' : 'warning', title: 'Drawer closed', description: v === 0 ? 'Cash matches exactly' : `${formatLkr(Math.abs(v))} ${v < 0 ? 'short' : 'over'}` });
      } else {
        await apiFetch('/api/auth/shifts/open', { method: 'POST', body: JSON.stringify({ branch_id: branchId, opening_float_cents: cents }) });
        pushToast({ type: 'success', title: 'Drawer opened' });
      }
      setOpen(false);
      setAmount('');
      setNotes('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Drawer not updated', description: err instanceof Error ? err.message : '' });
      load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant={shift ? 'secondary' : 'gold'} onClick={() => { load(); setOpen(true); }}>
        {shift ? <Lock className="w-3.5 h-3.5" /> : <Wallet className="w-3.5 h-3.5" />} {shift ? 'Close drawer' : 'Open drawer'}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={shift ? 'Close cash drawer' : 'Open cash drawer'} subtitle={shift ? `Open since ${formatDateTimeLK(shift.opened_at)}` : 'Count the change in the drawer before the first sale'}>
        <form onSubmit={submit} className="space-y-4 text-xs">
          {shift && (
            <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-slate-50 dark:bg-navy-950 text-sm">
              <span>Opening cash</span><b className="text-right font-mono">{formatLkr(shift.opening_float_cents)}</b>
              <span>Cash that should be there</span><b className="text-right font-mono">{formatLkr(shift.expected_cash_cents)}</b>
            </div>
          )}
          <label className="block font-semibold">
            {shift ? 'Cash counted now (Rs.)' : 'Opening cash (Rs.)'}
            <input type="number" min="0" step="0.01" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} className={input} />
          </label>
          {shift && amount !== '' && (
            <p className="font-bold text-sm">Difference: {formatLkr(Math.round(Number(amount) * 100) - Number(shift.expected_cash_cents))}</p>
          )}
          {shift && (
            <label className="block font-semibold">
              Notes
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className={input} />
            </label>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold" disabled={busy}>{busy ? 'Saving…' : shift ? 'Close drawer' : 'Open drawer'}</Button>
          </div>
        </form>
        {recent.length > 0 && (
          <div className="mt-6">
            <div className="text-xs font-bold mb-2">Recent closings</div>
            <div className="space-y-1.5">
              {recent.map((s) => (
                <div key={s.id} className="flex flex-wrap justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-navy-700 text-xs">
                  <span>{formatDateTimeLK(s.closed_at)} • {s.cashier_name} • {s.invoice_count} bills</span>
                  <span className="font-mono">
                    {formatLkr(s.counted_cash_cents)}{' '}
                    <b className={Number(s.variance_cents) === 0 ? 'text-emerald-600' : 'text-red-600'}>({Number(s.variance_cents) === 0 ? 'exact' : formatLkr(s.variance_cents)})</b>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
