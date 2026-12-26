import React, { useEffect, useState } from 'react';
import { Download, Upload, Undo2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatDateTimeLK } from '../lib/format';
import { IMPORT_FIELDS, guessMapping, readTable, toRows, type ImportField, type ImportMapping } from '../lib/import-file';
import { Badge, Button, Modal, useToast } from './ui';

type PreviewRow = { line: number; action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR'; incomplete: boolean; messages: string[]; sku: string; name: string };
type Summary = { total: number; create: number; update: number; skip: number; error: number; incomplete: number };
type Problem = { line: number; sku: string; action: string; messages: string[] };
type History = { id: string; file_name: string; created_at: string; created_by_name: string; created_count: number; updated_count: number; skipped_count: number; rolled_back_at: string | null; problems: Problem[] };
const input = 'w-full px-2 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-xs';

const csvCell = (v: unknown) => `"${String(v).replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
function download(name: string, rows: unknown[][]) {
  const url = URL.createObjectURL(new Blob(['\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
const errorReport = (rows: Problem[]) => download('import-problems.csv', [['Row', 'Product code', 'Result', 'Reason'], ...rows.map((r) => [r.line, r.sku, r.action === 'ERROR' ? 'Not saved' : 'Saved, needs checking', r.messages.join('; ')])]);

export function ImportProducts({ open, onClose, branchId, branchPicker, onDone }: { open: boolean; onClose: () => void; branchId: string; branchPicker: React.ReactNode; onDone: () => void }) {
  const [tab, setTab] = useState<'file' | 'codes' | 'history'>('file');
  const [table, setTable] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [mode, setMode] = useState<'SKIP' | 'UPDATE'>('SKIP');
  const [codes, setCodes] = useState('');
  const [preview, setPreview] = useState<{ summary: Summary; rows: PreviewRow[] } | null>(null);
  const [history, setHistory] = useState<History[]>([]);
  const [busy, setBusy] = useState(false);
  const { pushToast } = useToast();

  // A changed file, column, branch or option makes the old check invalid
  useEffect(() => setPreview(null), [table, mapping, mode, codes, tab, branchId]);
  const loadHistory = () => apiFetch<{ imports: History[] }>('/api/products/imports').then((r) => setHistory(r.imports)).catch(() => undefined);
  useEffect(() => {
    if (open) loadHistory();
  }, [open]);

  const rows = tab === 'codes' ? [...new Set(codes.split(/[\s,;]+/).filter(Boolean))].map((sku) => ({ sku })) : table ? toRows(table, mapping) : [];
  const body = () => JSON.stringify({ branch_id: branchId, file_name: tab === 'codes' ? 'Typed or scanned codes' : fileName, mode, rows });

  async function pickFile(f: File | undefined) {
    if (!f) return;
    try {
      const t = await readTable(f);
      if (t.length < 2) throw new Error('The file needs a heading row and at least one product row');
      if (t.length > 1001) throw new Error(`This file has ${t.length - 1} rows. Split it into files of 1000 rows or less`);
      setTable(t);
      setFileName(f.name);
      setMapping(guessMapping(t[0]));
    } catch (err) {
      setTable(null);
      pushToast({ type: 'error', title: 'Could not read the file', description: err instanceof Error ? err.message : '' });
    }
  }
  async function run(action: 'preview' | 'save') {
    setBusy(true);
    try {
      if (action === 'preview') setPreview(await apiFetch('/api/products/imports/preview', { method: 'POST', body: body() }));
      else {
        const r = await apiFetch<{ summary: Summary }>('/api/products/imports', { method: 'POST', body: body() });
        pushToast({ type: 'success', title: 'Products imported', description: `${r.summary.create} added, ${r.summary.update} updated, ${r.summary.skip + r.summary.error} left out` });
        setTable(null);
        setCodes('');
        setTab('history');
        loadHistory();
        onDone();
      }
    } catch (err) {
      pushToast({ type: 'error', title: action === 'preview' ? 'Check failed' : 'Nothing was imported', description: err instanceof Error ? err.message : '' });
    } finally {
      setBusy(false);
    }
  }
  async function undo(h: History) {
    if (!window.confirm(`Undo "${h.file_name}"? Added products are removed and changed products get their old details back. Products already sold stay.`)) return;
    try {
      const r = await apiFetch<{ removed: number; restored: number; kept: string[] }>(`/api/products/imports/${h.id}/rollback`, { method: 'POST', body: '{}' });
      pushToast({ type: r.kept.length ? 'warning' : 'success', title: 'Import undone', description: `${r.removed} removed, ${r.restored} restored${r.kept.length ? `. Kept because already used or edited: ${r.kept.slice(0, 5).join(', ')}` : ''}` });
      loadHistory();
      onDone();
    } catch (err) {
      pushToast({ type: 'error', title: 'Could not undo', description: err instanceof Error ? err.message : '' });
    }
  }

  const s = preview?.summary;
  const saveCount = s ? s.create + s.update : 0;
  return (
    <Modal open={open} onClose={onClose} title="Import products" subtitle="Excel or CSV, or just product codes" maxWidth="max-w-4xl">
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap gap-2">
          {([['file', 'Excel / CSV'], ['codes', 'Codes only'], ['history', 'History']] as const).map(([k, label]) => (
            <Button key={k} size="sm" variant={tab === k ? 'gold' : 'secondary'} onClick={() => setTab(k)}>{label}</Button>
          ))}
        </div>

        {tab !== 'history' && branchPicker}
        {tab === 'file' && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <input type="file" accept=".xlsx,.csv,.txt,.tsv" aria-label="Product file" onChange={(e) => pickFile(e.target.files?.[0])} className="flex-1 min-w-0" />
              <Button size="sm" variant="secondary" onClick={() => download('product-list-template.csv', [IMPORT_FIELDS.map((f) => f[1])])}>
                <Download className="w-3.5 h-3.5" /> Empty template
              </Button>
            </div>
            {table && (
              <div>
                <div className="font-bold mb-2">Which column is which? ({table.length - 1} rows)</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                  {IMPORT_FIELDS.map(([key, label]) => (
                    <label key={key} className="font-semibold">
                      {label}
                      <select value={mapping[key] ?? -1} onChange={(e) => setMapping({ ...mapping, [key as ImportField]: Number(e.target.value) < 0 ? undefined : Number(e.target.value) })} className={`mt-1 ${input}`}>
                        <option value={-1}>Not in file</option>
                        {table[0].map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
        {tab === 'codes' && (
          <label className="block font-semibold">
            Scan or type one code per line
            <textarea rows={6} value={codes} onChange={(e) => setCodes(e.target.value)} className={`mt-1 font-mono ${input}`} />
            <span className="font-normal text-slate-500">New codes are saved as “needs checking” with no price, so they cannot be sold until you fill in the details.</span>
          </label>
        )}
        {tab === 'file' && table && (
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={mode === 'UPDATE'} onChange={(e) => setMode(e.target.checked ? 'UPDATE' : 'SKIP')} />
            Also update products that are already in the system (only filled-in cells change)
          </label>
        )}

        {tab !== 'history' && rows.length > 0 && !preview && (
          <Button variant="gold" disabled={busy || (tab === 'file' && mapping.sku === undefined && mapping.barcode === undefined)} onClick={() => run('preview')}>
            {busy ? 'Checking…' : `Check ${rows.length} rows`}
          </Button>
        )}
        {preview && s && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge tone="success">{s.create} new</Badge>
              {s.update > 0 && <Badge tone="info">{s.update} to update</Badge>}
              {s.incomplete > 0 && <Badge tone="warning">{s.incomplete} need checking</Badge>}
              {s.skip > 0 && <Badge>{s.skip} already there</Badge>}
              {s.error > 0 && <Badge tone="danger">{s.error} with errors</Badge>}
            </div>
            <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-navy-700 divide-y divide-slate-100 dark:divide-navy-800">
              {[...preview.rows].sort((a, b) => Number(b.action === 'ERROR') - Number(a.action === 'ERROR')).slice(0, 200).map((r) => (
                <div key={r.line} className="flex flex-wrap gap-x-3 gap-y-1 p-2.5">
                  <span className="w-14 text-slate-500">Row {r.line}</span>
                  <Badge tone={r.action === 'ERROR' ? 'danger' : r.incomplete ? 'warning' : r.action === 'SKIP' ? 'neutral' : 'success'}>{r.action}</Badge>
                  <span className="font-mono">{r.sku}</span>
                  <span className="flex-1 min-w-[8rem]">{r.name}</span>
                  {r.messages.length > 0 && <span className="basis-full text-slate-500">{r.messages.join(' • ')}</span>}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              {(s.error > 0 || s.incomplete > 0) && (
                <Button variant="secondary" onClick={() => errorReport(preview.rows.filter((r) => r.action === 'ERROR' || r.incomplete))}>
                  <Download className="w-4 h-4" /> Problem list
                </Button>
              )}
              <Button variant="gold" disabled={busy || !saveCount} onClick={() => run('save')}>
                <Upload className="w-4 h-4" /> {busy ? 'Saving…' : `Save ${saveCount} products`}
              </Button>
            </div>
          </div>
        )}

        {tab === 'history' &&
          (history.length === 0 ? (
            <p className="py-6 text-center text-slate-500">No imports yet.</p>
          ) : (
            history.map((h) => (
              <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-navy-700">
                <div>
                  <div className="font-bold">{h.file_name}</div>
                  <div className="text-slate-500">
                    {formatDateTimeLK(h.created_at)} • {h.created_by_name} • {h.created_count} added, {h.updated_count} updated, {h.skipped_count} left out
                  </div>
                </div>
                <div className="flex gap-2">
                  {h.problems.length > 0 && <Button size="sm" variant="secondary" onClick={() => errorReport(h.problems)}>Problem list</Button>}
                  {h.rolled_back_at ? <Badge>Undone</Badge> : <Button size="sm" variant="secondary" onClick={() => undo(h)}><Undo2 className="w-3.5 h-3.5" /> Undo</Button>}
                </div>
              </div>
            ))
          ))}
      </div>
    </Modal>
  );
}
