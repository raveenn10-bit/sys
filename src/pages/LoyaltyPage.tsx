import React, { useEffect, useState } from 'react';
import { Award, Clock, Plus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';

export function LoyaltyPage() {
  const [data, setData] = useState<{ config: Record<string, unknown>; accounts: Record<string, unknown>[]; transactions: Record<string, unknown>[] }>({
    config: {},
    accounts: [],
    transactions: [],
  });
  const [adjOpen, setAdjOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [delta, setDelta] = useState('100');
  const [notes, setNotes] = useState('');
  const { pushToast } = useToast();

  async function load() {
    const res = await apiFetch<typeof data>('/api/loyalty');
    setData(res);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleAdjust(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/loyalty/adjust', {
        method: 'POST',
        body: JSON.stringify({ phone, points_delta: Number(delta), notes }),
      });
      pushToast({ type: 'success', title: 'Loyalty Points Adjusted' });
      setAdjOpen(false);
      setPhone('');
      setNotes('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Adjustment Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function handleRunExpiry() {
    const res = await apiFetch<{ expiredPoints: number }>('/api/loyalty/run-expiry', { method: 'POST', body: '{}' });
    pushToast({ type: 'info', title: '12-Month Expiry Scan Complete', description: `${res.expiredPoints} expired points cleared` });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Award className="w-6 h-6 text-gold-500" /> Cross-Branch Loyalty & Rewards
          </h1>
          <p className="text-xs text-slate-500">
            Phone-based accounts • 1 Point = {formatLkr(Number(data.config.redeemCentsPerPoint || 100))} • {String(data.config.expiryMonths || 12)}-Month FIFO Expiry
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={handleRunExpiry}>
            <Clock className="w-4 h-4" /> Run Expiry Check
          </Button>
          <Button variant="gold" onClick={() => setAdjOpen(true)}>
            <Plus className="w-4 h-4" /> Approved Adjustment
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
              <tr>
                <th className="p-3.5">Member / Phone</th>
                <th className="p-3.5">Membership #</th>
                <th className="p-3.5 text-right">Active Balance</th>
                <th className="p-3.5 text-right">LKR Value</th>
                <th className="p-3.5 text-right">Lifetime Earned</th>
                <th className="p-3.5 text-right">Redeemed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
              {data.accounts.map((a) => (
                <tr key={String(a.id)}>
                  <td className="p-3.5">
                    <div className="font-bold">{String(a.customer_name || 'Loyalty Member')}</div>
                    <div className="text-slate-400">{String(a.phone)}</div>
                  </td>
                  <td className="p-3.5 font-mono">{String(a.membership_number)}</td>
                  <td className="p-3.5 text-right font-mono font-bold text-gold-600 dark:text-gold-400">{String(a.points_balance)} pts</td>
                  <td className="p-3.5 text-right font-mono">{formatLkr(Number(a.points_balance) * Number(data.config.redeemCentsPerPoint || 100))}</td>
                  <td className="p-3.5 text-right font-mono">{String(a.lifetime_earned)}</td>
                  <td className="p-3.5 text-right font-mono">{String(a.lifetime_redeemed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-display font-bold text-base mb-3">Loyalty Ledger History</h3>
        <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
          {data.transactions.map((t) => (
            <div key={String(t.id)} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-navy-800/50">
              <div>
                <Badge tone={Number(t.points_delta) >= 0 ? 'success' : 'warning'}>{String(t.txn_type)}</Badge>
                <span className="ml-2 font-mono font-bold">{String(t.phone)}</span>
                <span className="ml-2 text-slate-500">{String(t.notes || '')}</span>
              </div>
              <div className="text-right">
                <div className="font-mono font-bold">{Number(t.points_delta) > 0 ? `+${String(t.points_delta)}` : String(t.points_delta)} pts</div>
                <div className="text-[10px] text-slate-400">{formatDateTimeLK(String(t.created_at))}</div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="Manual Loyalty Point Adjustment">
        <form onSubmit={handleAdjust} className="space-y-4 text-xs">
          <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Member Phone Number" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input type="number" required value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="Points Delta (positive or negative)" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input required value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Approval Reason" className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Apply Adjustment</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
