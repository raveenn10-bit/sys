import React, { Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { lazyWithRecovery } from './lib/chunk-recovery';
import { ApiError, apiFetch, getAuthToken, getOfflineQueue, setAuthToken, syncOfflineQueue } from './lib/api';
import { Layout, canSeePage, type BranchSummary, type NavPage, type UserProfile } from './components/Layout';
import { Skeleton, ToastProvider, useToast } from './components/ui';
import { LoginPage } from './pages/LoginPage';
import type { Lang } from './lib/format';

// Route-based code splitting for fast initial load
const DashboardPage = lazyWithRecovery(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const PosPage = lazyWithRecovery(() => import('./pages/PosPage').then((m) => ({ default: m.PosPage })));
const InventoryPage = lazyWithRecovery(() => import('./pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const TransfersPage = lazyWithRecovery(() => import('./pages/TransfersPage').then((m) => ({ default: m.TransfersPage })));
const CustomersPage = lazyWithRecovery(() => import('./pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const SuppliersPage = lazyWithRecovery(() => import('./pages/SuppliersPage').then((m) => ({ default: m.SuppliersPage })));
const AccountingPage = lazyWithRecovery(() => import('./pages/AccountingPage').then((m) => ({ default: m.AccountingPage })));
const LoyaltyPage = lazyWithRecovery(() => import('./pages/LoyaltyPage').then((m) => ({ default: m.LoyaltyPage })));
const BranchesPage = lazyWithRecovery(() => import('./pages/BranchesPage').then((m) => ({ default: m.BranchesPage })));
const TeamPage = lazyWithRecovery(() => import('./pages/TeamPage').then((m) => ({ default: m.TeamPage })));
const ReportsPage = lazyWithRecovery(() => import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazyWithRecovery(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

function AppShell() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [booting, setBooting] = useState(true);
  const PAGES: NavPage[] = ['dashboard', 'pos', 'inventory', 'transfers', 'customers', 'suppliers', 'accounting', 'reports', 'loyalty', 'branches', 'team', 'settings'];
  const pageFromHash = (): NavPage | null => {
    const h = window.location.hash.replace(/^#\/?/, '') as NavPage;
    return PAGES.includes(h) ? h : null;
  };
  const [activePage, setActivePageState] = useState<NavPage>(() => pageFromHash() || 'dashboard');
  // Keep the open module in the URL (#/pos) so refresh, reload-after-update and the phone Back button work
  const setActivePage = (page: NavPage) => {
    setActivePageState(page);
    if (pageFromHash() !== page) window.history.pushState(null, '', `#/${page}`);
  };
  useEffect(() => {
    const onPop = () => setActivePageState(pageFromHash() || 'dashboard');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [branches, setBranches] = useState<BranchSummary[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('ALL');
  const [branding, setBranding] = useState<{ name: string; phone: string; logo_url?: string | null; tagline?: string; business_hours?: string; invoice_footer?: string }>({
    name: 'Sureshan Paint Center',
    phone: '0771343737',
    business_hours: '8.30 AM – 6.00 PM',
  });
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('spc_theme') === 'dark');
  const [lang, setLang] = useState<Lang>(() => (localStorage.getItem('spc_lang') === 'si' ? 'si' : 'en'));
  const [isOnline, setIsOnline] = useState<boolean>(navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(getOfflineQueue().length);
  const { pushToast } = useToast();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('spc_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem('spc_lang', lang);
  }, [lang]);

  const USER_KEY = 'spc_user_profile';
  const BRANCH_KEY = 'spc_branches';
  const endSession = () => {
    setAuthToken(null);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(BRANCH_KEY);
    setUser(null);
    // Products (with cost) and customers cached for offline use must not stay for the next person on this computer
    void caches?.keys().then((keys) =>
      keys.forEach(async (k) => {
        const c = await caches.open(k);
        for (const r of await c.keys()) if (new URL(r.url).pathname.startsWith('/api/')) await c.delete(r);
      })
    );
  };
  useEffect(() => {
    const onExpired = () => {
      endSession();
      pushToast({ type: 'warning', title: 'Please sign in again', description: 'Your session ended. Saved bills are kept.' });
    };
    window.addEventListener('spc:session-expired', onExpired);
    return () => window.removeEventListener('spc:session-expired', onExpired);
  }, []);

  async function loadBranding() {
    try {
      const res = await apiFetch<{ branding: typeof branding }>('/api/settings/public-branding');
      if (res.branding) setBranding(res.branding);
    } catch {
      // ignore offline
    }
  }

  async function loadBranches(u: UserProfile) {
    const res = await apiFetch<{ branches: BranchSummary[] }>('/api/branches');
    setBranches(res.branches);
    localStorage.setItem(BRANCH_KEY, JSON.stringify(res.branches));
    if (!u.can_access_all_branches && res.branches.length > 0) {
      setSelectedBranchId(res.branches[0].id);
    } else if (u.can_access_all_branches) {
      setSelectedBranchId('ALL');
    }
  }

  async function handleSyncNow(silent = false) {
    if (!navigator.onLine) {
      if (!silent) pushToast({ type: 'warning', title: 'Still Offline', description: 'Will auto-sync when internet returns' });
      return;
    }
    const res = await syncOfflineQueue(!silent);
    setPendingSyncCount(getOfflineQueue().length);
    if (res.synced > 0) {
      pushToast({ type: 'success', title: `Synced ${res.synced} Offline Invoice(s)` });
    }
    if (res.conflicts > 0) {
      pushToast({ type: 'error', title: `${res.conflicts} Sync Conflict(s) Require Review`, description: 'Stock or credit validation blocked replay' });
    }
  }

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      handleSyncNow(true);
    };
    // Internet can come back without an 'online' event (router up, line down), so waiting bills are retried
    const timer = window.setInterval(() => {
      if (getAuthToken() && getOfflineQueue().some((q) => q.status === 'PENDING')) handleSyncNow(true);
    }, 30_000);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    (async () => {
      await loadBranding();
      if (getAuthToken()) {
        try {
          const me = await apiFetch<{ user: UserProfile }>('/api/auth/me');
          setUser(me.user);
          localStorage.setItem(USER_KEY, JSON.stringify(me.user));
          await loadBranches(me.user);
          handleSyncNow(true);
          if (me.user.role_slug === 'cashier' && !pageFromHash()) setActivePage('pos');
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) endSession();
          else {
            // Offline or server problem: keep the till signed in with the last known profile
            const saved = localStorage.getItem(USER_KEY);
            const savedBranches = JSON.parse(localStorage.getItem(BRANCH_KEY) || '[]') as BranchSummary[];
            if (saved) {
              const u = JSON.parse(saved) as UserProfile;
              setUser(u);
              setBranches(savedBranches);
              if (!u.can_access_all_branches && savedBranches[0]) setSelectedBranchId(savedBranches[0].id);
            }
          }
        }
      }
      setBooting(false);
    })();
  }, []);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // ignore
    }
    endSession();
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-navy-950 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="h-12 w-12 mx-auto rounded-2xl bg-gold-500 text-navy-950 font-display font-bold flex items-center justify-center animate-pulse">
            SP
          </div>
          <p className="text-xs text-slate-400">Loading Sureshan Paint Center Cloud ERP…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        branding={branding}
        onSuccess={async (u) => {
          setUser(u);
          localStorage.setItem(USER_KEY, JSON.stringify(u));
          await loadBranches(u);
          handleSyncNow(true);
          setActivePage(u.role_slug === 'cashier' ? 'pos' : 'dashboard');
        }}
      />
    );
  }

  return (
    <Layout
      activePage={activePage}
      onNavigate={setActivePage}
      user={user}
      branches={branches}
      selectedBranchId={selectedBranchId}
      onSelectBranch={setSelectedBranchId}
      branding={branding}
      darkMode={darkMode}
      onToggleDark={() => setDarkMode((d) => !d)}
      lang={lang}
      onToggleLang={() => setLang((l) => (l === 'en' ? 'si' : 'en'))}
      isOnline={isOnline}
      pendingSyncCount={pendingSyncCount}
      onSyncNow={() => handleSyncNow()}
      onLogout={handleLogout}
    >
      {!canSeePage(user, activePage) ? (
        <div className="p-8 text-center text-sm text-slate-500">You do not have access to this module.</div>
      ) : (
      <ErrorBoundary scope={activePage} key={activePage}>
      <Suspense fallback={<Skeleton className="h-96" />}>
        {activePage === 'dashboard' && <DashboardPage selectedBranchId={selectedBranchId} />}
        {activePage === 'pos' && (
          <PosPage
            selectedBranchId={selectedBranchId}
            branches={branches}
            branding={branding}
            isOnline={isOnline}
            user={user}
            onQueueChange={() => setPendingSyncCount(getOfflineQueue().length)}
          />
        )}
        {activePage === 'reports' && <ReportsPage selectedBranchId={selectedBranchId} branding={branding} />}
        {activePage === 'inventory' && <InventoryPage selectedBranchId={selectedBranchId} branches={branches} user={user} />}
        {activePage === 'transfers' && <TransfersPage selectedBranchId={selectedBranchId} branches={branches} />}
        {activePage === 'customers' && <CustomersPage selectedBranchId={selectedBranchId} branches={branches} user={user} branding={branding} />}
        {activePage === 'suppliers' && <SuppliersPage selectedBranchId={selectedBranchId} branches={branches} />}
        {activePage === 'accounting' && <AccountingPage selectedBranchId={selectedBranchId} branches={branches} />}
        {activePage === 'loyalty' && <LoyaltyPage />}
        {activePage === 'branches' && <BranchesPage onBranchesChanged={() => loadBranches(user)} />}
        {activePage === 'team' && <TeamPage branches={branches} />}
        {activePage === 'settings' && <SettingsPage onBrandingUpdated={loadBranding} />}
      </Suspense>
      </ErrorBoundary>
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
