import React, { useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, KeyRound, Pencil, Trash2, Plus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK, formatLkr } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import type { EditField } from '../components/ui';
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
  const [editUser, setEditUser] = useState<Record<string, unknown> | null>(null);
  const [removeUser, setRemoveUser] = useState<Record<string, unknown> | null>(null);
  async function saveUser(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/team/users/${encodeURIComponent(String(editUser?.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
      pushToast({ type: 'success', title: 'Employee Updated' });
      setEditUser(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Update Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveUser() {
    try {
      await apiFetch(`/api/team/users/${encodeURIComponent(String(removeUser?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Employee Removed' });
      setRemoveUser(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  const MODULES = ['dashboard', 'pos', 'inventory', 'transfers', 'customers', 'suppliers', 'accounting', 'loyalty', 'branches', 'team', 'reports', 'settings'];
  const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const;
  const [roleModal, setRoleModal] = useState<Record<string, unknown> | null>(null);
  const [removeRole, setRemoveRole] = useState<Record<string, unknown> | null>(null);
  const [roleForm, setRoleForm] = useState<{ name: string; description: string; all: boolean; cost: boolean; perms: Record<string, string[]> }>({
    name: '',
    description: '',
    all: false,
    cost: false,
    perms: {},
  });
  function openRole(r: Record<string, unknown> | null) {
    setRoleForm(
      r
        ? {
            name: String(r.name || ''),
            description: String(r.description || ''),
            all: Number(r.can_access_all_branches) === 1,
            cost: Number(r.can_view_cost_and_profit) === 1,
            perms: (r.permissions as Record<string, string[]>) || {},
          }
        : { name: '', description: '', all: false, cost: false, perms: { dashboard: ['view'], pos: ['view', 'create'] } }
    );
    setRoleModal(r || { id: '' });
  }
  function togglePerm(mod: string, act: string) {
    const cur = new Set(roleForm.perms[mod] || []);
    if (cur.has(act)) cur.delete(act);
    else cur.add(act);
    setRoleForm({ ...roleForm, perms: { ...roleForm.perms, [mod]: Array.from(cur) } });
  }
  function toggleRow(mod: string) {
    const full = (roleForm.perms[mod] || []).length === ACTIONS.length;
    setRoleForm({ ...roleForm, perms: { ...roleForm.perms, [mod]: full ? [] : [...ACTIONS] } });
  }
  async function saveRole(e: React.FormEvent) {
    e.preventDefault();
    const perms = Object.fromEntries(Object.entries(roleForm.perms).filter(([, v]) => v.length > 0));
    const body = JSON.stringify({
      name: roleForm.name,
      description: roleForm.description,
      can_access_all_branches: roleForm.all,
      can_view_cost_and_profit: roleForm.cost,
      permissions: perms,
    });
    try {
      if (roleModal?.id) await apiFetch(`/api/team/roles/${encodeURIComponent(String(roleModal.id))}`, { method: 'PATCH', body });
      else await apiFetch('/api/team/roles', { method: 'POST', body });
      pushToast({ type: 'success', title: roleModal?.id ? 'Role Updated' : 'Role Created' });
      setRoleModal(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Role Save Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveRole() {
    try {
      await apiFetch(`/api/team/roles/${encodeURIComponent(String(removeRole?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Role Removed' });
      setRemoveRole(null);
      load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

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
                <th className="p-3.5 text-right">Actions</th>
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
                  <td className="p-3.5">
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => setEditUser(u)}>
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveUser(u)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="font-display font-bold text-base flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-gold-500" /> Roles & Access
          </h3>
          <Button size="sm" variant="gold" onClick={() => openRole(null)}>
            <Plus className="w-3.5 h-3.5" /> New Role
          </Button>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {roles.map((r) => {
            const isOwner = String(r.slug) === 'super_admin';
            const mods = Object.keys((r.permissions as Record<string, string[]>) || {}).length;
            return (
              <div key={String(r.id)} className="rounded-xl border border-slate-200 dark:border-navy-700 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm">{String(r.name)}</span>
                  {isOwner ? <Badge tone="gold">Full access</Badge> : <Badge>{mods} modules</Badge>}
                </div>
                <p className="text-[11px] text-slate-500 line-clamp-2">{String(r.description || '')}</p>
                {!isOwner && (
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => openRole(r)}>
                      <Pencil className="w-3.5 h-3.5" /> Edit
                    </Button>
                    <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveRole(r)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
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
      <EditRecordModal
        open={Boolean(editUser)}
        title={`Edit Employee: ${String(editUser?.full_name || '')}`}
        fields={[
          { key: 'full_name', label: 'Full Name', required: true },
          { key: 'email', label: 'Email (login)', type: 'email', required: true },
          { key: 'phone', label: 'Phone' },
          { key: 'role_id', label: 'Role / Access', type: 'select', required: true, options: roles.map((r) => ({ value: String(r.id), label: String(r.name) })) },
          { key: 'new_password', label: 'New Password (leave empty to keep)', type: 'password', optional: true },
          { key: 'new_pin', label: 'New 4-digit PIN (leave empty to keep)', type: 'pin', optional: true },
        ] as EditField[]}
        initial={editUser}
        onClose={() => setEditUser(null)}
        onSave={saveUser}
      />
      <ConfirmRemoveModal
        open={Boolean(removeUser)}
        name={String(removeUser?.full_name || '')}
        onClose={() => setRemoveUser(null)}
        onConfirm={confirmRemoveUser}
      />
      <ConfirmRemoveModal
        open={Boolean(removeRole)}
        name={String(removeRole?.name || '')}
        note="Employees must be moved to another role first."
        onClose={() => setRemoveRole(null)}
        onConfirm={confirmRemoveRole}
      />
      <Modal open={Boolean(roleModal)} onClose={() => setRoleModal(null)} title={roleModal?.id ? `Edit Role: ${roleForm.name}` : 'New Role'} maxWidth="max-w-3xl">
        <form onSubmit={saveRole} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block text-xs font-semibold">
              Role Name <span className="text-rose-500">*</span>
              <input required minLength={2} value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-sm" />
            </label>
            <label className="block text-xs font-semibold">
              Description
              <input value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-sm" />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-xs font-semibold">
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={roleForm.all} onChange={(e) => setRoleForm({ ...roleForm, all: e.target.checked })} /> Access all branches</label>
            <label className="inline-flex items-center gap-2"><input type="checkbox" checked={roleForm.cost} onChange={(e) => setRoleForm({ ...roleForm, cost: e.target.checked })} /> See cost & profit</label>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-navy-700">
            <table className="no-cards w-full text-xs">
              <thead className="bg-slate-50 dark:bg-navy-800/70 text-slate-500 uppercase">
                <tr>
                  <th className="p-2 text-left">Module</th>
                  {ACTIONS.map((a) => <th key={a} className="p-2 capitalize">{a}</th>)}
                  <th className="p-2">All</th>
                </tr>
              </thead>
              <tbody>
                {MODULES.map((m) => (
                  <tr key={m} className="border-t border-slate-100 dark:border-navy-800">
                    <td className="p-2 font-semibold capitalize">{m}</td>
                    {ACTIONS.map((a) => (
                      <td key={a} className="p-2 text-center">
                        <input type="checkbox" className="accent-amber-500 w-4 h-4" checked={(roleForm.perms[m] || []).includes(a)} onChange={() => togglePerm(m, a)} />
                      </td>
                    ))}
                    <td className="p-2 text-center">
                      <input type="checkbox" className="accent-amber-500 w-4 h-4" checked={(roleForm.perms[m] || []).length === ACTIONS.length} onChange={() => toggleRow(m)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRoleModal(null)}>Cancel</Button>
            <Button type="submit" variant="gold">Save Role</Button>
          </div>
        </form>
      </Modal>

    </div>
  );
}
