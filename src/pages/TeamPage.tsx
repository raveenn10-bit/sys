import React, { useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, KeyRound } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, Modal, useToast } from '../components/ui';
import type { BranchSummary } from '../components/Layout';

export function TeamPage({ branches }: { branches: BranchSummary[] }) {
  const [users, setUsers] = useState<Record<string, unknown>[]>([]);
  const [roles, setRoles] = useState<Record<string, unknown>[]>([]);
  const [logs, setLogs] = useState<Record<string, unknown>[]>([]);
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('Staff@2026');
  const [pin, setPin] = useState('');
  const [roleId, setRoleId] = useState('role_cashier');
  const [selectedBranches, setSelectedBranches] = useState<string[]>([branches[0]?.id || 'br_waikkala']);
  const { pushToast } = useToast();

  async function load() {
    const [uRes, rRes, lRes] = await Promise.all([
      apiFetch<{ users: Record<string, unknown>[] }>('/api/team/users'),
      apiFetch<{ roles: Record<string, unknown>[] }>('/api/team/roles'),
      apiFetch<{ logs: Record<string, unknown>[] }>('/api/team/audit-logs'),
    ]);
    setUsers(uRes.users);
    setRoles(rRes.roles);
    setLogs(lRes.logs);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/team/users', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName,
          email,
          password,
          pin: pin || null,
          role_id: roleId,
          branch_ids: selectedBranches,
        }),
      });
      pushToast({ type: 'success', title: 'Employee Added', description: 'PBKDF2 password & PIN credentials saved' });
      setOpen(false);
      setFullName('');
      setEmail('');
      setPin('');
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-gold-500" /> Team Management & Server-Side RBAC
          </h1>
          <p className="text-xs text-slate-500">9 default roles + custom roles, multi-branch staff assignment, 4-digit cashier PINs, and immutable audit trail</p>
        </div>
        <Button variant="gold" onClick={() => setOpen(true)}>
          <UserPlus className="w-4 h-4" /> Add Employee
        </Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
              <tr>
                <th className="p-3.5">Employee</th>
                <th className="p-3.5">Role</th>
                <th className="p-3.5">Quick PIN</th>
                <th className="p-3.5 text-right">POS Sales</th>
                <th className="p-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-navy-800">
              {users.map((u) => (
                <tr key={String(u.id)}>
                  <td className="p-3.5">
                    <div className="font-bold">{String(u.full_name)}</div>
                    <div className="text-slate-400">{String(u.email)}</div>
                  </td>
                  <td className="p-3.5"><Badge tone="gold">{String(u.role_name)}</Badge></td>
                  <td className="p-3.5">
                    {Number(u.has_pin) === 1 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                        <KeyRound className="w-3.5 h-3.5" /> Enabled
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="p-3.5 text-right font-mono font-bold">{formatLkr(Number(u.total_sales_cents || 0))}</td>
                  <td className="p-3.5"><Badge tone={Number(u.is_active) === 1 ? 'success' : 'danger'}>{Number(u.is_active) === 1 ? 'Active' : 'Disabled'}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-display font-bold text-base mb-3">Employee Security & Activity Audit Trail</h3>
        <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
          {logs.map((l) => (
            <div key={String(l.id)} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-navy-800/50">
              <div>
                <Badge tone="info">{String(l.action)}</Badge>
                <span className="ml-2 font-semibold">{String(l.user_name || 'System')}</span>
                <span className="ml-2 text-slate-400">{String(l.entity_type)}</span>
              </div>
              <span className="text-[10px] text-slate-400">{formatDateTimeLK(String(l.created_at))}</span>
            </div>
          ))}
        </div>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title="Add Team Member">
        <form onSubmit={handleCreate} className="grid sm:grid-cols-2 gap-4 text-xs">
          <input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full Name" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email Address" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Initial Password" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input maxLength={4} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="Optional 4-Digit POS PIN" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <select value={roleId} onChange={(e) => setRoleId(e.target.value)} className="sm:col-span-2 px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            {roles.map((r) => <option key={String(r.id)} value={String(r.id)}>{String(r.name)} — {String(r.description || '')}</option>)}
          </select>
          <div className="sm:col-span-2 space-y-1.5">
            <div className="font-semibold">Assigned Branches</div>
            <div className="flex flex-wrap gap-2">
              {branches.map((b) => {
                const checked = selectedBranches.includes(b.id);
                return (
                  <label key={b.id} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border dark:border-navy-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedBranches((prev) => (checked ? prev.filter((x) => x !== b.id) : [...prev, b.id]))
                      }
                    />
                    {b.name}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Create Employee</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
