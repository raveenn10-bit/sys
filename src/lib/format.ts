export type Lang = 'en' | 'si';

export function formatLkr(cents: number | null | undefined, symbol = 'Rs.'): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) return '—';
  const amount = cents / 100;
  return `${symbol} ${amount.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateLK(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(d);
}

export function formatDateTimeLK(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Colombo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatQtyMilli(milli: number, unitCode = ''): string {
  const val = milli / 1000;
  const formatted = Number.isInteger(val) ? val.toLocaleString('en-LK') : val.toLocaleString('en-LK', { maximumFractionDigits: 3 });
  return unitCode ? `${formatted} ${unitCode}` : formatted;
}

export const I18N: Record<Lang, Record<string, string>> = {
  en: {
    dashboard: 'Executive Dashboard',
    pos: 'POS Terminal',
    inventory: 'Inventory & Fractional',
    transfers: 'Stock Transfers',
    customers: 'Customers & Credit',
    suppliers: 'Suppliers & GRN',
    accounting: 'Accounting & P&L',
    reports: 'Sales Reports',
    loyalty: 'Loyalty Rewards',
    branches: 'Branches',
    team: 'Team & RBAC',
    settings: 'Settings & Branding',
    allBranches: 'All Branches',
    searchPlaceholder: 'Search products, invoices, customers… (Ctrl+K)',
    offline: 'Offline Mode',
    online: 'Cloud Synced',
    logout: 'Sign Out',
  },
  si: {
    dashboard: 'ප්‍රධාන පාලන පුවරුව',
    pos: 'බිල්පත් පද්ධතිය (POS)',
    inventory: 'තොග සහ කොටස් අලෙවිය',
    transfers: 'ශාඛා තොග හුවමාරු',
    customers: 'පාරිභෝගික සහ ණය',
    suppliers: 'සැපයුම්කරුවන්',
    accounting: 'ගිණුම් සහ ලාභ අලාභ',
    reports: 'විකුණුම් වාර්තා',
    loyalty: 'පාරිභෝගික ප්‍රසාද ලකුණු',
    branches: 'ශාඛා කළමනාකරණය',
    team: 'කාර්ය මණ්ඩලය',
    settings: 'සැකසුම් සහ සන්නාමය',
    allBranches: 'සියලුම ශාඛා',
    searchPlaceholder: 'භාණ්ඩ, බිල්පත්, පාරිභෝගිකයන් සොයන්න… (Ctrl+K)',
    offline: 'අන්තර්ජාලය විසන්ධි වී ඇත',
    online: 'ක්ලවුඩ් සම්බන්ධයි',
    logout: 'පිටවන්න',
  },
};
