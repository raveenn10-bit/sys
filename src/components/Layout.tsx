import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  ArrowLeftRight,
  Users,
  Truck,
  Landmark,
  Award,
  Building2,
  ShieldCheck,
  Settings,
  Menu,
  X,
  Sun,
  Moon,
  Search,
  LogOut,
  Wifi,
  WifiOff,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Globe,
  BarChart3,
} from 'lucide-react';
import { I18N, type Lang } from '../lib/format';
import { clsx } from 'clsx';
import { motion, AnimatePresence } from 'framer-motion';

export type NavPage =
  | 'dashboard'
  | 'pos'
  | 'inventory'
  | 'transfers'
  | 'customers'
  | 'suppliers'
  | 'accounting'
  | 'loyalty'
  | 'reports'
  | 'branches'
  | 'team'
  | 'settings';

export interface BranchSummary {
  id: string;
  code: string;
  name: string;
  branch_type: string;
  is_active: number;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  role_slug: string;
  role_name: string;
  can_access_all_branches: boolean;
  can_view_cost_and_profit: boolean;
  permissions: Record<string, string[]>;
  assigned_branch_ids: string[];
  default_branch_id: string | null;
}

const NAV_ITEMS: Array<{ id: NavPage; icon: React.ComponentType<{ className?: string }>; permModule?: string }> = [
  { id: 'dashboard', icon: LayoutDashboard },
  { id: 'pos', icon: ShoppingCart, permModule: 'pos' },
  { id: 'inventory', icon: Package, permModule: 'inventory' },
  { id: 'transfers', icon: ArrowLeftRight, permModule: 'transfers' },
  { id: 'customers', icon: Users, permModule: 'customers' },
  { id: 'suppliers', icon: Truck, permModule: 'suppliers' },
  { id: 'accounting', icon: Landmark, permModule: 'accounting' },
  { id: 'reports', icon: BarChart3, permModule: 'reports' },
  { id: 'loyalty', icon: Award, permModule: 'loyalty' },
  { id: 'branches', icon: Building2, permModule: 'branches' },
  { id: 'team', icon: ShieldCheck, permModule: 'team' },
  { id: 'settings', icon: Settings, permModule: 'settings' },
];

/** UI guard mirroring the server-side RBAC (the API still enforces every permission). */
export function canSeePage(user: UserProfile, page: NavPage): boolean {
  const item = NAV_ITEMS.find((n) => n.id === page);
  if (!item) return false;
  if (user.role_slug === 'super_admin' || !item.permModule) return true;
  return Boolean(user.permissions[item.permModule]?.includes('view'));
}

export function Layout({
  activePage,
  onNavigate,
  user,
  branches,
  selectedBranchId,
  onSelectBranch,
  branding,
  darkMode,
  onToggleDark,
  lang,
  onToggleLang,
  isOnline,
  pendingSyncCount,
  onSyncNow,
  onLogout,
  children,
}: {
  activePage: NavPage;
  onNavigate: (p: NavPage) => void;
  user: UserProfile;
  branches: BranchSummary[];
  selectedBranchId: string;
  onSelectBranch: (id: string) => void;
  branding: { name: string; logo_url?: string | null; tagline?: string };
  darkMode: boolean;
  onToggleDark: () => void;
  lang: Lang;
  onToggleLang: () => void;
  isOnline: boolean;
  pendingSyncCount: number;
  onSyncNow: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState('');
  const t = I18N[lang];

  const allowedNav = NAV_ITEMS.filter((item) => canSeePage(user, item.id));

  // Phones: tables become stacked cards; copy column headers into each cell as labels
  useEffect(() => {
    const label = () => {
      document.querySelectorAll<HTMLTableElement>('main table:not(.no-cards)').forEach((table) => {
        const heads = Array.from(table.querySelectorAll('thead th')).map((th) => (th.textContent || '').trim());
        if (!heads.length) return;
        table.classList.add('rt');
        table.querySelectorAll('tbody tr').forEach((tr) => {
          Array.from(tr.children).forEach((td, idx) => {
            const h = heads[idx] || '';
            if (td.getAttribute('data-label') !== h) td.setAttribute('data-label', h);
          });
        });
      });
    };
    label();
    const mo = new MutationObserver(() => window.requestAnimationFrame(label));
    const main = document.querySelector('main');
    if (main) mo.observe(main, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
      if (e.key === 'Escape') setCmdOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filteredCmd = allowedNav.filter((item) =>
    (t[item.id] || item.id).toLowerCase().includes(cmdQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-navy-950 text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={clsx(
          'hidden lg:flex flex-col bg-navy-900 text-slate-200 border-r border-navy-800 transition-all duration-200 shrink-0 sticky top-0 h-screen',
          collapsed ? 'w-[76px]' : 'w-[258px]'
        )}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-navy-800/90">
          <div className="flex items-center gap-2.5 overflow-hidden">
            {branding.logo_url ? (
              <img src={branding.logo_url} alt={branding.name} className="h-9 w-9 rounded-lg object-contain bg-white p-0.5 shrink-0" />
            ) : (
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-gold-400 to-gold-600 text-navy-950 font-display font-bold flex items-center justify-center shrink-0 shadow-gold">
                {branding.name.slice(0, 2).toUpperCase()}
              </div>
            )}
            {!collapsed && (
              <div className="truncate">
                <div className="font-display font-bold text-sm text-white truncate">{branding.name}</div>
                <div className="text-[10px] text-gold-400 tracking-wider uppercase font-semibold">Cloud POS & ERP</div>
              </div>
            )}
          </div>
          <button
            onClick={() => setCollapsed(!collapsed)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-navy-800"
            title="Toggle Sidebar"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {allowedNav.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onNavigate(item.id)}
                className={clsx(
                  'nav-item group relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors duration-200',
                  active ? 'text-gold-300' : 'text-slate-300 hover:bg-navy-800/80 hover:text-white'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="nav-active-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-gold-500/25 to-gold-500/5 border border-gold-500/50 shadow-[0_0_18px_-6px_rgba(214,174,101,0.6)]"
                  >
                    <span className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-gold-400" />
                  </motion.span>
                )}
                <Icon
                  className={clsx(
                    'relative w-4 h-4 shrink-0 transition-transform duration-200 group-hover:scale-110',
                    active ? 'text-gold-400' : 'text-slate-400 group-hover:text-gold-300'
                  )}
                />
                {!collapsed && <span className="relative truncate transition-transform duration-200 group-hover:translate-x-0.5">{t[item.id]}</span>}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-navy-800">
          <div className={clsx('flex items-center gap-2.5 p-2 rounded-xl bg-navy-800/60', collapsed && 'justify-center')}>
            <div className="h-8 w-8 rounded-full bg-gold-500/20 text-gold-300 font-bold text-xs flex items-center justify-center shrink-0">
              {user.full_name.slice(0, 2).toUpperCase()}
            </div>
            {!collapsed && (
              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-white truncate">{user.full_name}</div>
                <div className="text-[10px] text-gold-400 truncate">{user.role_name}</div>
              </div>
            )}
            {!collapsed && (
              <button onClick={onLogout} className="p-1.5 text-slate-400 hover:text-red-400 rounded-lg" title={t.logout}>
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 lg:pb-0">
        {/* Top Bar */}
        <header className="h-16 sticky top-0 z-30 bg-white/90 dark:bg-navy-900/90 backdrop-blur-md border-b border-slate-200 dark:border-navy-800 px-4 lg:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-navy-800"
            >
              <Menu className="w-5 h-5" />
            </button>

            {/* Global Branch Switcher */}
            <div className="flex items-center gap-2 bg-slate-100 dark:bg-navy-800 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 min-w-0">
              <Building2 className="w-4 h-4 text-gold-600 dark:text-gold-400 shrink-0" />
              <select
                value={selectedBranchId}
                onChange={(e) => onSelectBranch(e.target.value)}
                className="bg-transparent text-xs sm:text-sm font-semibold text-navy-900 dark:text-white focus:outline-none w-full max-w-[120px] sm:max-w-[260px] truncate"
              >
                {user.can_access_all_branches && <option value="ALL" className="text-slate-900">{t.allBranches}</option>}
                {branches.map((b) => (
                  <option key={b.id} value={b.id} className="text-slate-900">
                    {b.name} ({b.code})
                  </option>
                ))}
              </select>
            </div>

            {/* Command Palette Trigger */}
            <button
              onClick={() => setCmdOpen(true)}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-navy-700 text-xs text-slate-500 dark:text-slate-400 hover:border-gold-500/60 bg-slate-50 dark:bg-navy-950/60"
            >
              <Search className="w-3.5 h-3.5" />
              <span>{t.searchPlaceholder}</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Network & Pending Sync Pill */}
            <button
              onClick={onSyncNow}
              className={clsx(
                'flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition',
                isOnline
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-300 dark:border-amber-700'
              )}
              title="Cloud sync status"
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isOnline ? t.online : t.offline}</span>
              {pendingSyncCount > 0 && (
                <span className="inline-flex items-center gap-1 ml-1 px-1.5 py-0.5 rounded-md bg-amber-500 text-navy-950 text-[10px]">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin" /> {pendingSyncCount}
                </span>
              )}
            </button>

            {/* EN / SI Language Toggle */}
            <button
              onClick={onToggleLang}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-navy-700 hover:border-gold-500"
              title="Switch English / Sinhala"
            >
              <Globe className="w-3.5 h-3.5 text-gold-600 dark:text-gold-400" />
              {lang === 'en' ? 'EN' : 'සිං'}
            </button>

            {/* Dark / Light Mode Toggle */}
            <button
              onClick={onToggleDark}
              className="p-2 rounded-xl border border-slate-200 dark:border-navy-700 hover:border-gold-500 text-slate-600 dark:text-gold-400"
              title="Toggle Dark / Light Theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1600px] w-full mx-auto">
          <AnimatePresence mode="wait">
            <motion.div
              key={activePage}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0, transitionEnd: { transform: 'none' } }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="page-enter"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="fixed inset-0 bg-navy-950/70 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
          <motion.div
            initial={{ x: -300 }}
            animate={{ x: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="relative z-10 w-72 bg-navy-900 text-white h-full flex flex-col p-4 border-r border-gold-500/20"
          >
            <div className="flex items-center justify-between mb-6">
              <span className="font-display font-bold text-gold-400">{branding.name}</span>
              <button onClick={() => setMobileMenuOpen(false)}>
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto">
              {allowedNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onNavigate(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={clsx(
                      'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm',
                      activePage === item.id ? 'bg-gold-500/20 text-gold-300' : 'text-slate-300'
                    )}
                  >
                    <Icon className="w-4 h-4" />
                    {t[item.id]}
                  </button>
                );
              })}
            </div>
            <button onClick={onLogout} className="mt-4 flex items-center gap-2 px-3 py-2 rounded-xl bg-red-500/10 text-red-300 text-sm">
              <LogOut className="w-4 h-4" /> {t.logout}
            </button>
          </motion.div>
        </div>
      )}

      {/* Mobile Bottom Quick Nav */}
      <nav className="mobile-bottom-nav lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-navy-900/95 backdrop-blur-md border-t border-slate-200 dark:border-navy-800 flex justify-around pt-1.5">
        {(['dashboard', 'pos', 'inventory', 'customers', 'accounting'] as NavPage[])
          .filter((id) => allowedNav.some((n) => n.id === id))
          .map((id) => {
            const Icon = NAV_ITEMS.find((n) => n.id === id)!.icon;
            const active = activePage === id;
            return (
              <button
                key={id}
                onClick={() => onNavigate(id)}
                className={clsx(
                  'relative flex-1 flex flex-col items-center gap-0.5 px-1 py-1.5 text-[10px] font-semibold transition-colors active:scale-95',
                  active ? 'text-gold-600 dark:text-gold-400' : 'text-slate-500'
                )}
              >
                {active && (
                  <motion.span
                    layoutId="bottom-nav-pill"
                    transition={{ type: 'spring', stiffness: 500, damping: 36 }}
                    className="absolute inset-x-2 inset-y-0.5 rounded-xl bg-gold-500/15"
                  />
                )}
                <motion.span animate={{ y: active ? -2 : 0, scale: active ? 1.12 : 1 }} className="relative">
                  <Icon className="w-5 h-5" />
                </motion.span>
                <span className="relative">{id === 'dashboard' ? 'Dashboard' : t[id] ? String(t[id]).split(' ')[0] : id}</span>
              </button>
            );
          })}
      </nav>

      {/* Command Palette Modal */}
      {cmdOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 p-4">
          <div className="fixed inset-0 bg-navy-950/60 backdrop-blur-sm" onClick={() => setCmdOpen(false)} />
          <motion.div initial={{ opacity: 0, y: -12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }} className="relative z-10 w-full max-w-lg rounded-2xl bg-white dark:bg-navy-900 border border-slate-300 dark:border-navy-600 shadow-2xl overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-200 dark:border-navy-800">
              <Search className="w-4 h-4 text-gold-500" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Jump to module…"
                className="flex-1 bg-transparent text-sm focus:outline-none"
              />
            </div>
            <div className="p-2 max-h-72 overflow-y-auto">
              {filteredCmd.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onNavigate(item.id);
                      setCmdOpen(false);
                      setCmdQuery('');
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm hover:bg-slate-100 dark:hover:bg-navy-800 text-left"
                  >
                    <Icon className="w-4 h-4 text-gold-500" />
                    <span>{t[item.id]}</span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
