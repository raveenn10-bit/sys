import React, { useEffect, useState } from 'react';
import { Settings, Download, Sparkles, RotateCcw, Save } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { Button, Card, useToast } from '../components/ui';

export function SettingsPage({ onBrandingUpdated }: { onBrandingUpdated: () => void }) {
  const [settings, setSettings] = useState<Record<string, unknown> | null>(null);
  const [demoResetEnabled, setDemoResetEnabled] = useState(false);
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [hours, setHours] = useState('');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(true);
  const [invoiceFooter, setInvoiceFooter] = useState('');
  const { pushToast } = useToast();

  async function load() {
    const res = await apiFetch<{ settings: Record<string, unknown>; demo_reset_enabled: boolean }>('/api/settings');
    const s = res.settings;
    setSettings(s);
    setDemoResetEnabled(res.demo_reset_enabled);
    setName(String(s.name || ''));
    setTagline(String(s.tagline || ''));
    setPhone(String(s.phone || ''));
    setEmail(String(s.email || ''));
    setHours(String(s.business_hours || ''));
    setLogoUrl(s.logo_url ? String(s.logo_url) : null);
    setLoyaltyEnabled(Number(s.loyalty_enabled) === 1);
    setInvoiceFooter(String(s.invoice_footer || ''));
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await apiFetch('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        name,
        tagline,
        phone,
        email,
        business_hours: hours,
        logo_url: logoUrl,
        loyalty_enabled: loyaltyEnabled,
        invoice_footer: invoiceFooter,
      }),
    });
    pushToast({ type: 'success', title: 'Business Settings Saved', description: `Active brand: ${name}` });
    onBrandingUpdated();
  }

  async function handleBackupDownload() {
    const res = await fetch('/api/settings/backup', {
      headers: { Authorization: `Bearer ${getAuthToken()}` },
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sureshan-paint-erp-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ type: 'success', title: 'Cloud Backup Downloaded' });
  }

  async function handleDemoReset() {
    await apiFetch('/api/settings/demo-reset', { method: 'POST', body: '{}' });
    pushToast({ type: 'info', title: 'Demo Environment Refreshed' });
  }

  if (!settings) return null;

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold flex items-center gap-2">
            <Settings className="w-6 h-6 text-gold-500" /> Business Settings, Branding & Backups
          </h1>
          <p className="text-xs text-slate-500">Dynamically switch branding, logo, currency, loyalty rules, and export full cloud backups</p>
        </div>
        <Button variant="secondary" onClick={handleBackupDownload}>
          <Download className="w-4 h-4" /> Download JSON Backup
        </Button>
      </div>

      {/* Configurable Branding Preset Switcher (Sureshan vs. Proposed Abhineth Paint Center) */}
      <Card className="p-5 space-y-3 border-gold-500/40">
        <div className="flex items-center gap-2 font-bold text-sm">
          <Sparkles className="w-4 h-4 text-gold-500" /> Configurable Brand Identity Presets
        </div>
        <p className="text-xs text-slate-500">
          Switch between Sureshan Paint Center and the proposed Abhineth Paint Center branding without modifying source code.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Button
            type="button"
            variant={name === 'Sureshan Paint Center' ? 'gold' : 'secondary'}
            onClick={() => {
              setName('Sureshan Paint Center');
              setLogoUrl(null);
            }}
          >
            Sureshan Paint Center (Default)
          </Button>
          <Button
            type="button"
            variant={name === 'Abhineth Paint Center' ? 'gold' : 'secondary'}
            onClick={() => {
              setName('Abhineth Paint Center');
              setLogoUrl('/assets/abhineth-logo.webp');
            }}
          >
            Abhineth Paint Center (Uploaded Logo)
          </Button>
        </div>
        {logoUrl && (
          <div className="pt-2">
            <img src={logoUrl} alt="Active Brand Logo Preview" className="h-16 rounded-xl bg-white p-2 border border-slate-200 object-contain" />
          </div>
        )}
      </Card>

      <Card className="p-6">
        <form onSubmit={handleSave} className="grid sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-semibold mb-1">Business Name</label>
            <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Tagline</label>
            <input value={tagline} onChange={(e) => setTagline(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Owner Telephone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Owner Email</label>
            <input value={email} onChange={(e) => setEmail(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Business Hours</label>
            <input value={hours} onChange={(e) => setHours(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <label className="flex items-center gap-2 pt-5 font-semibold">
            <input type="checkbox" checked={loyaltyEnabled} onChange={(e) => setLoyaltyEnabled(e.target.checked)} />
            Enable Cross-Branch Loyalty Module (1 Pt = Rs. 1.00)
          </label>
          <div className="sm:col-span-2">
            <label className="block font-semibold mb-1">Invoice Footer Message</label>
            <input value={invoiceFooter} onChange={(e) => setInvoiceFooter(e.target.value)} className="w-full px-3 py-2 rounded-xl border dark:bg-navy-950 dark:border-navy-700" />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between pt-3">
            {demoResetEnabled ? (
              <Button type="button" variant="danger" onClick={handleDemoReset}>
                <RotateCcw className="w-4 h-4" /> Reset Demo Data Only
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" variant="gold">
              <Save className="w-4 h-4" /> Save Configuration
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
