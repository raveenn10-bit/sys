import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Lock, Mail, KeyRound, ShieldCheck, ArrowRight, Sparkles } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { Button, useToast } from '../components/ui';
import type { UserProfile } from '../components/Layout';

export function LoginPage({
  branding,
  onSuccess,
}: {
  branding: { name: string; logo_url?: string | null; tagline?: string; business_hours?: string };
  onSuccess: (user: UserProfile) => void;
}) {
  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [email, setEmail] = useState('nishanhansana@gmail.com');
  const [password, setPassword] = useState('Admin@2026');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const { pushToast } = useToast();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const endpoint = mode === 'password' ? '/api/auth/login' : '/api/auth/pin-login';
      const payload = mode === 'password' ? { email, password } : { email, pin };
      const res = await apiFetch<{ token: string; user: UserProfile }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      pushToast({ type: 'success', title: `Welcome back, ${res.user.full_name}`, description: `${res.user.role_name} session active` });
      onSuccess(res.user);
    } catch (err) {
      pushToast({ type: 'error', title: 'Authentication Failed', description: err instanceof Error ? err.message : 'Check credentials' });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-navy-950 text-white">
      {/* Left Architectural Paint Showroom Visual */}
      <div className="hidden lg:flex lg:col-span-7 relative overflow-hidden">
        <img
          src="/assets/login-hero.webp"
          alt="Modern Paint Showroom"
          className="login-kenburns absolute inset-0 w-full h-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-tr from-navy-950 via-navy-950/75 to-navy-900/30" />
        <div className="relative z-10 p-12 flex flex-col justify-between w-full">
          <div className="flex items-center gap-3">
            {branding.logo_url ? (
              <img src={branding.logo_url} alt={branding.name} className="h-12 rounded-xl bg-white p-1.5 shadow-lg" />
            ) : (
              <div className="h-12 w-12 rounded-2xl bg-gradient-to-br from-gold-400 to-gold-600 text-navy-950 font-display font-bold text-xl flex items-center justify-center shadow-gold">
                SP
              </div>
            )}
            <div>
              <h1 className="font-display text-xl font-bold tracking-tight text-white">{branding.name}</h1>
              <p className="text-xs text-gold-400 uppercase tracking-widest font-semibold">Multi-Branch Cloud POS & ERP</p>
            </div>
          </div>

          <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} className="max-w-xl login-stagger">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-gold-500/15 border border-gold-500/30 text-gold-300 text-xs font-semibold mb-4">
              <Sparkles className="w-3.5 h-3.5" /> Next-Generation Paint & Hardware ERP
            </div>
            <h2 className="font-display text-4xl font-bold leading-tight mb-4">
              Precision fractional stock, FIFO costing & multi-branch control in one cloud platform.
            </h2>
            <p className="text-slate-300 text-sm leading-relaxed mb-6">
              Engineered for high-speed showroom billing, exact millilitre/kilogram/metre dispensing, Case/Pack/Single conversions, inter-branch stock transfers, and real-time executive P&L.
            </p>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-navy-900/70 border border-white/15 backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-gold-500/50">
                <div className="text-gold-400 font-bold">Branch 01</div>
                <div className="text-slate-200 font-medium mt-0.5">Waikkala Showroom</div>
              </div>
              <div className="p-3 rounded-xl bg-navy-900/70 border border-white/15 backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-gold-500/50">
                <div className="text-gold-400 font-bold">Branch 02</div>
                <div className="text-slate-200 font-medium mt-0.5">Maradagahamula</div>
              </div>
              <div className="p-3 rounded-xl bg-navy-900/70 border border-white/15 backdrop-blur transition-all duration-300 hover:-translate-y-1 hover:border-gold-500/50">
                <div className="text-gold-400 font-bold">Unlimited Scale</div>
                <div className="text-slate-200 font-medium mt-0.5">Dynamic Branches</div>
              </div>
            </div>
          </motion.div>

          <div className="text-xs text-slate-400 flex items-center justify-between">
            <span>Business Hours: {branding.business_hours || '8.30 AM – 6.00 PM'} • Asia/Colombo (LKR)</span>
            <span className="flex items-center gap-1 text-emerald-400">
              <ShieldCheck className="w-4 h-4" /> Server-Side RBAC & Branch Isolation
            </span>
          </div>
        </div>
      </div>

      {/* Right Authentication Panel */}
      <div className="lg:col-span-5 relative overflow-hidden flex items-center justify-center p-6 sm:p-10 bg-navy-950">
        <div className="login-orb login-orb-a" aria-hidden="true" />
        <div className="login-orb login-orb-b" aria-hidden="true" />
        <motion.div
          initial={{ opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
          className="relative z-10 w-full max-w-md space-y-6 login-stagger"
        >
          <div className="lg:hidden flex items-center gap-3 mb-4">
            <div className="h-10 w-10 rounded-xl bg-gold-500 text-navy-950 font-bold flex items-center justify-center">SP</div>
            <div>
              <div className="font-display font-bold">{branding.name}</div>
              <div className="text-xs text-gold-400">Cloud POS & ERP</div>
            </div>
          </div>

          <div>
            <h2 className="font-display text-2xl font-bold text-white">Sign in to Command Center</h2>
            <p className="text-sm text-slate-400 mt-1">Use your staff credentials or 4-digit Cashier Quick-PIN</p>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 p-1 rounded-xl bg-navy-900 border border-navy-800">
            <button
              type="button"
              onClick={() => setMode('password')}
              className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                mode === 'password' ? 'bg-gold-500 text-navy-950 shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Lock className="w-3.5 h-3.5" /> Password Login
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('pin');
                setEmail('dilshan.wk@sureshanpaints.lk');
                setPin('2222');
              }}
              className={`py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                mode === 'pin' ? 'bg-gold-500 text-navy-950 shadow' : 'text-slate-400 hover:text-white'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> 4-Digit Cashier PIN
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Staff Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-navy-900 border border-navy-700 text-sm text-white focus:outline-none focus:border-gold-500"
                />
              </div>
            </div>

            {mode === 'password' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-navy-900 border border-navy-700 text-sm text-white focus:outline-none focus:border-gold-500"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">4-Digit Cashier Quick-PIN</label>
                <input
                  type="password"
                  maxLength={4}
                  pattern="\d{4}"
                  required
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full text-center tracking-[0.8em] font-mono text-2xl py-3 rounded-xl bg-navy-900 border border-navy-700 text-gold-400 focus:outline-none focus:border-gold-500"
                />
              </div>
            )}

            <Button type="submit" variant="gold" size="lg" className="w-full" disabled={loading}>
              {loading ? 'Authenticating…' : 'Sign In'} <ArrowRight className="w-4 h-4" />
            </Button>
          </form>

          {/* Demo Role Quick-Fill (Test Environment Only) */}
          <div className="pt-4 border-t border-navy-800">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Demo Environment Quick Access
            </p>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setEmail('nishanhansana@gmail.com');
                  setPassword('Admin@2026');
                }}
                className="p-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 border border-navy-600 hover:border-gold-500/60 hover:-translate-y-0.5 transition-all duration-200 text-left"
              >
                <div className="font-semibold text-gold-400">Super Admin</div>
                <div className="text-[10px] text-slate-400">All Branches • Full P&L</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setEmail('dilshan.wk@sureshanpaints.lk');
                  setPin('2222');
                }}
                className="p-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 border border-navy-600 hover:border-gold-500/60 hover:-translate-y-0.5 transition-all duration-200 text-left"
              >
                <div className="font-semibold text-blue-400">Waikkala Cashier</div>
                <div className="text-[10px] text-slate-400">PIN: 2222 • Branch-Scoped</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('pin');
                  setEmail('sanduni.mg@sureshanpaints.lk');
                  setPin('3333');
                }}
                className="p-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 border border-navy-600 hover:border-gold-500/60 hover:-translate-y-0.5 transition-all duration-200 text-left"
              >
                <div className="font-semibold text-emerald-400">Maradagahamula</div>
                <div className="text-[10px] text-slate-400">PIN: 3333 • Cashier</div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('password');
                  setEmail('accounts@sureshanpaints.lk');
                  setPassword('Account@2026');
                }}
                className="p-2.5 rounded-xl bg-navy-900 hover:bg-navy-800 border border-navy-600 hover:border-gold-500/60 hover:-translate-y-0.5 transition-all duration-200 text-left"
              >
                <div className="font-semibold text-purple-400">Accountant</div>
                <div className="text-[10px] text-slate-400">Combined Finance & P&L</div>
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
