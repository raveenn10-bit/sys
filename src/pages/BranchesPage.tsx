import React, { useEffect, useState } from 'react';
import { Building2, Plus, Power, Pencil, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatLkr } from '../lib/format';
import { Badge, Button, Card, ConfirmRemoveModal, EditRecordModal, Modal, useToast } from '../components/ui';
import type { EditField } from '../components/ui';

export function BranchesPage({ onBranchesChanged }: { onBranchesChanged: () => void }) {
  const [branches, setBranches] = useState<Record<string, unknown>[]>([]);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [type, setType] = useState<'SHOWROOM' | 'SHOP' | 'WAREHOUSE'>('SHOWROOM');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('0771343737');
  const [prefix, setPrefix] = useState('');
  const { pushToast } = useToast();
  const [editBr, setEditBr] = useState<Record<string, unknown> | null>(null);
  const [removeBr, setRemoveBr] = useState<Record<string, unknown> | null>(null);
  async function saveBr(payload: Record<string, unknown>) {
    try {
      await apiFetch(`/api/branches/${encodeURIComponent(String(editBr?.id))}`, { method: 'PATCH', body: JSON.stringify(payload) });
      pushToast({ type: 'success', title: 'Branch Updated' });
      setEditBr(null);
      load();
      onBranchesChanged();
    } catch (err) {
      pushToast({ type: 'error', title: 'Update Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }
  async function confirmRemoveBr() {
    try {
      await apiFetch(`/api/branches/${encodeURIComponent(String(removeBr?.id))}`, { method: 'DELETE' });
      pushToast({ type: 'success', title: 'Branch Removed' });
      setRemoveBr(null);
      load();
      onBranchesChanged();
    } catch (err) {
      pushToast({ type: 'error', title: 'Remove Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function load() {
    const res = await apiFetch<{ branches: Record<string, unknown>[] }>('/api/branches');
    setBranches(res.branches);
  }

  useEffect(() => {
    load();
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/branches', {
        method: 'POST',
        body: JSON.stringify({ code, name, branch_type: type, address, phone, invoice_prefix: prefix }),
      });
      pushToast({ type: 'success', title: 'Branch Created', description: `${name} provisioned with Cash Drawer & Invoice Prefix ${prefix.toUpperCase()}` });
      setOpen(false);
      setCode('');
      setName('');
      setAddress('');
      setPrefix('');
      load();
      onBranchesChanged();
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', description: err instanceof Error ? err.message : 'Error' });
    }
  }

  async function toggleBranch(b: Record<string, unknown>) {
    await apiFetch(`/api/branches/${String(b.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: Number(b.is_active) !== 1 }),
    });
    pushToast({ type: 'info', title: 'Branch Status Updated', description: 'Historical transactions remain fully preserved' });
    load();
    onBranchesChanged();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Dynamic Multi-Branch Management</h1>
          <p className="text-xs text-slate-500">Add unlimited showrooms, shops, and warehouses with zero code changes</p>
        </div>
        <Button variant="gold" onClick={() => setOpen(true)}>
          <Plus className="w-4 h-4" /> Add New Branch
        </Button>
      </div>

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {branches.map((b) => (
          <Card key={String(b.id)} className="p-5 space-y-3">
            <div className="flex items-start justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-gold-500" />
                  <h3 className="font-bold text-base">{String(b.name)}</h3>
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{String(b.address)}</div>
              </div>
              <Badge tone={Number(b.is_active) === 1 ? 'success' : 'danger'}>
                {Number(b.is_active) === 1 ? 'Active' : 'Inactive'}
              </Badge>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-100 dark:border-navy-800">
              <div><span className="text-slate-400">Code:</span> <b className="font-mono">{String(b.code)}</b></div>
              <div><span className="text-slate-400">Invoice Prefix:</span> <b className="font-mono">{String(b.invoice_prefix)}</b></div>
              <div><span className="text-slate-400">Type:</span> <b>{String(b.branch_type)}</b></div>
              <div><span className="text-slate-400">Staff:</span> <b>{String(b.employee_count || 0)}</b></div>
              <div className="col-span-2">
                <span className="text-slate-400">Lifetime Sales:</span>{' '}
                <b className="font-mono text-blue-600 dark:text-gold-400">{formatLkr(Number(b.lifetime_sales_cents || 0))}</b>
              </div>
            </div>
            <div className="flex justify-end gap-1.5 pt-2">
                      <Button size="sm" variant="secondary" onClick={() => setEditBr(b)}>
                        <Pencil className="w-3.5 h-3.5" /> Edit
                      </Button>
                      <Button size="sm" variant="ghost" className="text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40" onClick={() => setRemoveBr(b)}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
              <Button size="sm" variant="secondary" onClick={() => toggleBranch(b)}>
                <Power className="w-3.5 h-3.5" /> {Number(b.is_active) === 1 ? 'Deactivate' : 'Activate'}
              </Button>
            </div>
          </Card>
        ))}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Add New Showroom / Branch / Warehouse">
        <form onSubmit={handleCreate} className="grid sm:grid-cols-2 gap-4 text-xs">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Branch Name (e.g. Sureshan Paint Center — Chilaw)" className="sm:col-span-2 px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Branch Code (e.g. SPC-CHW)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <input required value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Invoice Prefix (e.g. CW)" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700 font-mono" />
          <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700">
            <option value="SHOWROOM">Showroom</option>
            <option value="SHOP">Retail Shop</option>
            <option value="WAREHOUSE">Warehouse</option>
          </select>
          <input required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Branch Phone" className="px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <input required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Full Address" className="sm:col-span-2 px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          <div className="sm:col-span-2 flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant="gold">Provision Branch</Button>
          </div>
        </form>
      </Modal>
      <EditRecordModal
        open={Boolean(editBr)}
        title={`Edit Branch: ${String(editBr?.name || '')}`}
        fields={[
          { key: 'name', label: 'Branch Name', required: true },
          { key: 'code', label: 'Code', required: true },
          { key: 'branch_type', label: 'Type', type: 'select', required: true, options: ['SHOWROOM', 'SHOP', 'WAREHOUSE', 'HQ'].map((v) => ({ value: v, label: v })) },
          { key: 'invoice_prefix', label: 'Invoice Prefix', required: true },
          { key: 'phone', label: 'Phone', required: true },
          { key: 'opening_hours', label: 'Opening Hours', required: true },
          { key: 'address', label: 'Address', type: 'textarea', required: true },
        ] as EditField[]}
        initial={editBr}
        onClose={() => setEditBr(null)}
        onSave={saveBr}
      />
      <ConfirmRemoveModal
        open={Boolean(removeBr)}
        name={String(removeBr?.name || '')}
        onClose={() => setRemoveBr(null)}
        onConfirm={confirmRemoveBr}
      />

    </div>
  );
}
