import React, { createContext, useContext, useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';
import { clsx } from 'clsx';

export function Card({
  children,
  className,
  id,
}: {
  children: React.ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <div
      id={id}
      className={clsx(
        'ui-card rounded-2xl border border-slate-300/90 dark:border-navy-600/80 bg-white dark:bg-navy-900/90 shadow-sm',
        className
      )}
    >
      {children}
    </div>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'gold' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  const variants = {
    primary: 'bg-navy-900 hover:bg-navy-800 text-white dark:bg-brand-blue dark:hover:bg-blue-700 shadow-sm',
    gold: 'bg-gold-500 hover:bg-gold-600 text-navy-950 font-semibold shadow-gold',
    secondary:
      'bg-slate-100 hover:bg-slate-200 text-slate-800 dark:bg-navy-800 dark:hover:bg-navy-700 dark:text-slate-100 border border-slate-200 dark:border-navy-700',
    danger: 'bg-red-600 hover:bg-red-700 text-white',
    ghost: 'hover:bg-slate-100 dark:hover:bg-navy-800 text-slate-600 dark:text-slate-300',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-lg',
    md: 'px-4 py-2 text-sm rounded-xl',
    lg: 'px-5 py-3 text-sm rounded-xl',
  };
  return (
    <button
      {...props}
      className={clsx(
        'btn-shine relative overflow-hidden inline-flex items-center justify-center gap-2 font-medium transition-all duration-200 hover:-translate-y-px active:translate-y-0 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500/60 focus-visible:ring-offset-1 disabled:opacity-50 disabled:pointer-events-none',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'gold';
}) {
  const map = {
    neutral: 'bg-slate-100 text-slate-700 dark:bg-navy-800 dark:text-slate-300',
    success: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/50',
    warning: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200/70 dark:border-amber-800/50',
    danger: 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-400 border border-red-200/70 dark:border-red-800/50',
    info: 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-400 border border-blue-200/70 dark:border-blue-800/50',
    gold: 'bg-gold-500/15 text-gold-600 dark:text-gold-400 border border-gold-500/30',
  };
  return (
    <span className={clsx('inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap', map[tone])}>
      {children}
    </span>
  );
}

export function AnimatedCounter({ value, formatter }: { value: number; formatter: (v: number) => string }) {
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    let frame = 0;
    const totalFrames = 24;
    const start = display;
    const delta = value - start;
    let rafId = 0;
    const tick = () => {
      frame++;
      const progress = 1 - Math.pow(1 - frame / totalFrames, 3);
      setDisplay(Math.round(start + delta * progress));
      if (frame < totalFrames) rafId = requestAnimationFrame(tick);
      else setDisplay(value);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);
  return <span>{formatter(display)}</span>;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'max-w-2xl',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-navy-950/70 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 40 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: 40 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className={clsx(
              'modal-panel relative z-10 w-full rounded-t-3xl sm:rounded-2xl bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-600 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh]',
              maxWidth
            )}
          >
            <div className="sm:hidden mx-auto mt-2 h-1.5 w-12 rounded-full bg-slate-300 dark:bg-navy-600" aria-hidden="true" />
            <div className="flex items-center justify-between px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 dark:border-navy-700/80 bg-gradient-to-r from-gold-500/10 via-transparent to-transparent">
              <div>
                <h3 className="text-lg font-bold text-navy-900 dark:text-white">{title}</h3>
                {subtitle && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>}
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-navy-800 transition-transform duration-200 hover:rotate-90"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton-shimmer rounded-xl bg-slate-200/80 dark:bg-navy-800/80', className)} />;
}

// Toast Notification System
interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  description?: string;
}

const ToastContext = createContext<{ pushToast: (t: Omit<ToastItem, 'id'>) => void }>({
  pushToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = (t: Omit<ToastItem, 'id'>) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { ...t, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  };

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div className="fixed top-4 inset-x-4 sm:left-auto sm:right-4 z-[60] flex flex-col gap-2 sm:max-w-sm sm:w-full pointer-events-none">
        <AnimatePresence>
          {toasts.map((t) => {
            const Icon =
              t.type === 'success'
                ? CheckCircle2
                : t.type === 'error'
                  ? XCircle
                  : t.type === 'warning'
                    ? AlertTriangle
                    : Info;
            const color =
              t.type === 'success'
                ? 'border-emerald-500/40 bg-emerald-950/95 text-emerald-50'
                : t.type === 'error'
                  ? 'border-red-500/40 bg-red-950/95 text-red-50'
                  : t.type === 'warning'
                    ? 'border-amber-500/40 bg-amber-950/95 text-amber-50'
                    : 'border-gold-500/40 bg-navy-900/95 text-white';
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, x: 60, scale: 0.95 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: 60, scale: 0.95 }}
                transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                className={clsx('toast-item relative overflow-hidden flex items-start gap-3 p-3.5 rounded-xl border shadow-xl backdrop-blur-md', color)}
              >
                <Icon className="w-5 h-5 shrink-0 mt-0.5" />
                <div className="flex-1 text-sm">
                  <p className="font-semibold">{t.title}</p>
                  {t.description && <p className="text-xs opacity-80 mt-0.5">{t.description}</p>}
                </div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

/* ---------------------------------------------------------------------------
   Generic record editor + remove confirmation (used across ERP modules)
--------------------------------------------------------------------------- */
export type EditField = {
  key: string;
  label: string;
  type?: 'text' | 'email' | 'number' | 'money' | 'select' | 'textarea' | 'password' | 'pin';
  options?: Array<{ value: string; label: string }>;
  required?: boolean;
  placeholder?: string;
  /** omit from payload when left empty (e.g. new password / PIN) */
  optional?: boolean;
};

const fieldClass =
  'mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-navy-600 bg-white dark:bg-navy-950 text-sm';

export function EditRecordModal({
  open,
  title,
  fields,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  title: string;
  fields: EditField[];
  initial: Record<string, unknown> | null;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!initial) return;
    const v: Record<string, string> = {};
    for (const f of fields) {
      const raw = initial[f.key];
      if (f.optional) v[f.key] = '';
      else if (f.type === 'money') v[f.key] = raw == null ? '' : (Number(raw) / 100).toString();
      else v[f.key] = raw == null ? '' : String(raw);
    }
    setValues(v);
  }, [initial]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      const v = (values[f.key] ?? '').trim();
      if (f.optional && v === '') continue;
      if (f.type === 'number') payload[f.key] = Number(v || 0);
      else if (f.type === 'money') payload[f.key] = Math.round(Number(v || 0) * 100);
      else payload[f.key] = v === '' && !f.required ? null : v;
    }
    setSaving(true);
    try {
      await onSave(payload);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {fields.map((f) => (
            <label key={f.key} className={clsx('block text-xs font-semibold', f.type === 'textarea' && 'sm:col-span-2')}>
              {f.label}
              {f.required && <span className="text-rose-500"> *</span>}
              {f.type === 'select' ? (
                <select
                  className={fieldClass}
                  value={values[f.key] ?? ''}
                  required={f.required}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                >
                  {!f.required && <option value="">—</option>}
                  {(f.options || []).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : f.type === 'textarea' ? (
                <textarea
                  rows={3}
                  className={fieldClass}
                  value={values[f.key] ?? ''}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                />
              ) : (
                <input
                  className={clsx(fieldClass, (f.type === 'number' || f.type === 'money' || f.type === 'pin') && 'font-mono')}
                  type={f.type === 'money' || f.type === 'number' ? 'number' : f.type === 'pin' ? 'text' : f.type || 'text'}
                  inputMode={f.type === 'pin' ? 'numeric' : undefined}
                  pattern={f.type === 'pin' ? '\\d{4}' : undefined}
                  maxLength={f.type === 'pin' ? 4 : undefined}
                  minLength={f.type === 'password' ? 6 : undefined}
                  step={f.type === 'money' ? '0.01' : f.type === 'number' ? 'any' : undefined}
                  min={f.type === 'money' || f.type === 'number' ? 0 : undefined}
                  required={f.required}
                  placeholder={f.placeholder}
                  value={values[f.key] ?? ''}
                  onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                />
              )}
            </label>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="gold" disabled={saving}>
            {saving ? 'Saving…' : 'Save Changes'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmRemoveModal({
  open,
  name,
  note,
  onClose,
  onConfirm,
}: {
  open: boolean;
  name: string;
  note?: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Modal open={open} onClose={onClose} title="Remove record?">
      <div className="space-y-4">
        <p className="text-sm">
          Remove <strong>{name}</strong>? It will disappear from lists and can no longer be used.
        </p>
        <p className="text-xs text-slate-500">{note || 'Past invoices, payments and the audit log keep their history.'}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Removing…' : 'Remove'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
