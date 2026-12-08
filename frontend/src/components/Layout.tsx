import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity, Bell, BarChart3, Boxes, ChevronDown, CloudSun, Home, LayoutDashboard, Link2, LogOut, Map as MapIcon, Menu,
  Network, ScanSearch, Search, Settings, ShieldCheck, Truck, Users, UserRound, HeartPulse, X, Loader2,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { useApiQuery, useDebounced } from '../lib/hooks';
import { api } from '../lib/api';
import type { Notification, Permission } from '../lib/types';
import { timeAgo } from '../lib/format';
import { Badge, cx } from './ui';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  permission?: Permission;
  staffOnly?: boolean;
  publicOnly?: boolean;
}

export const NAV: NavItem[] = [
  { to: '/', label: 'Command Centre', icon: <LayoutDashboard size={18} />, staffOnly: true },
  { to: '/', label: 'My Requests', icon: <Home size={18} />, publicOnly: true },
  { to: '/map', label: 'Live GIS Map', icon: <MapIcon size={18} /> },
  { to: '/weather', label: 'Weather & Risk', icon: <CloudSun size={18} /> },
  { to: '/ai', label: 'AI Damage Detection', icon: <ScanSearch size={18} />, permission: 'viewAssessments' },
  { to: '/victims', label: 'Victim Management', icon: <HeartPulse size={18} />, permission: 'viewVictims' },
  { to: '/inventory', label: 'Relief Inventory', icon: <Boxes size={18} />, permission: 'viewInventory' },
  { to: '/tracking', label: 'Live Resource Tracking', icon: <Truck size={18} />, permission: 'viewTracking' },
  { to: '/twin', label: 'Digital Twin', icon: <Network size={18} />, permission: 'viewTwin' },
  { to: '/blockchain', label: 'Blockchain Ledger', icon: <Link2 size={18} /> },
  { to: '/notifications', label: 'Notifications', icon: <Bell size={18} /> },
  { to: '/reports', label: 'Reports & Analytics', icon: <BarChart3 size={18} />, permission: 'viewReports' },
  { to: '/users', label: 'User Management', icon: <Users size={18} />, permission: 'manageUsers' },
  { to: '/settings', label: 'Settings', icon: <Settings size={18} /> },
];

export function useNavItems() {
  const { user, can } = useAuth();
  const isPublic = user?.role === 'public';
  return NAV.filter((n) => (n.staffOnly ? !isPublic : true) && (n.publicOnly ? isPublic : true) && (!n.permission || can(n.permission)));
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const items = useNavItems();
  const { roleLabel } = useAuth();
  return (
    <div className="flex h-full flex-col bg-navy-900 text-slate-300">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="rounded-xl bg-blue-600 p-2 text-white shadow-lg shadow-blue-900/40"><ShieldCheck size={20} /></div>
        <div>
          <p className="text-base font-bold tracking-tight text-white">ReliefChain</p>
          <p className="text-[11px] text-slate-400">AI · GIS · Blockchain</p>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-4" aria-label="Main navigation">
        {items.map((item) => (
          <NavLink
            key={item.to + item.label}
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            className={({ isActive }) =>
              cx(
                'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
                isActive ? 'bg-blue-600 text-white shadow-md shadow-blue-950/40' : 'hover:bg-white/5 hover:text-white',
              )
            }
          >
            {item.icon}
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-white/10 px-5 py-4 text-xs text-slate-400">
        Signed in as <span className="font-medium text-slate-200">{roleLabel}</span>
      </div>
    </div>
  );
}

function ConnectionDot() {
  const { status } = useRealtime();
  const map = { live: ['bg-emerald-500', 'Live updates connected'], connecting: ['bg-amber-400', 'Connecting to live updates…'], offline: ['bg-red-500', 'Live updates disconnected. Data refreshes when you reload.'] } as const;
  const [color, label] = map[status];
  return (
    <span className="hidden items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 md:inline-flex" title={label}>
      <span className={cx('h-2 w-2 rounded-full', color, status === 'live' && 'animate-pulse')} />
      {status === 'live' ? 'Live' : status === 'connecting' ? 'Connecting' : 'Offline'}
    </span>
  );
}

function GlobalSearch() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<{ label: string; sub: string; to: string; kind: string }[]>([]);
  const term = useDebounced(q.trim(), 300);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (term.length < 2) { setResults([]); return; }
    let cancelled = false;
    setLoading(true);
    const enc = encodeURIComponent(term);
    Promise.allSettled([
      api(`/api/disasters?search=${enc}`),
      can('viewVictims') ? api(`/api/victims?search=${enc}`) : Promise.resolve({ victims: [] }),
      can('viewInventory') ? api(`/api/resources?search=${enc}`) : Promise.resolve({ resources: [] }),
    ]).then(([d, v, r]) => {
      if (cancelled) return;
      const out: typeof results = [];
      if (d.status === 'fulfilled') d.value.disasters.slice(0, 5).forEach((x: any) => out.push({ kind: 'Incident', label: x.title, sub: `${x.code} · ${x.region ?? ''}`, to: `/map?focus=${x.id}` }));
      if (v.status === 'fulfilled') v.value.victims.slice(0, 5).forEach((x: any) => out.push({ kind: 'Victim', label: x.full_name ?? 'Anonymous case', sub: `${x.case_ref} · ${x.location_name}`, to: `/victims?id=${x.id}` }));
      if (r.status === 'fulfilled') r.value.resources.slice(0, 5).forEach((x: any) => out.push({ kind: 'Resource', label: x.name, sub: `${x.code} · ${x.warehouse_name}`, to: `/inventory?highlight=${x.id}` }));
      if (/^ALC-/i.test(term) && can('viewTracking')) out.unshift({ kind: 'Delivery', label: term.toUpperCase(), sub: 'Open delivery tracking', to: `/tracking?code=${term.toUpperCase()}` });
      if (/^BTX-/i.test(term)) out.unshift({ kind: 'Transaction', label: term.toUpperCase(), sub: 'Search the blockchain ledger', to: `/blockchain?search=${term.toUpperCase()}` });
      setResults(out);
    }).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [term, can]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  return (
    <div ref={box} className="relative w-full max-w-md">
      <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        placeholder="Search incidents, cases, resources, ALC-/BTX- codes…"
        aria-label="Search"
        className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-8 text-sm focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
      />
      {loading && <Loader2 size={14} className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-slate-400" />}
      {open && term.length >= 2 && (
        <div className="absolute left-0 right-0 top-full z-[1500] mt-1 max-h-96 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
          {results.length === 0 && !loading && <p className="px-4 py-3 text-sm text-slate-500">No matches for “{term}”.</p>}
          {results.map((r, i) => (
            <button key={i} onClick={() => { navigate(r.to); setOpen(false); setQ(''); }} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
              <Badge tone="slate">{r.kind}</Badge>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-800">{r.label}</span>
                <span className="block truncate text-xs text-slate-500">{r.sub}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NotificationBell() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const { data, refetch } = useApiQuery<{ notifications: Notification[]; unread: number }>('/api/notifications?limit=8', { live: ['notification'] });
  const { subscribe } = useRealtime();
  const [flash, setFlash] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => subscribe('notification:new', () => { void refetch(); setFlash(true); setTimeout(() => setFlash(false), 2500); }), [subscribe, refetch]);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const unread = data?.unread ?? 0;
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} className={cx('relative rounded-lg p-2 text-slate-600 hover:bg-slate-100', flash && 'animate-pulse')} aria-label={`Notifications (${unread} unread)`}>
        <Bell size={20} />
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-[1500] mt-2 w-[22rem] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
            <p className="text-sm font-semibold">Notifications</p>
            <button className="text-xs font-medium text-blue-600 hover:underline" onClick={async () => { await api('/api/notifications/read-all', { method: 'POST' }); void refetch(); }}>Mark all read</button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {(data?.notifications ?? []).length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">No notifications yet.</p>}
            {data?.notifications.map((n) => (
              <button key={n.id} onClick={async () => { await api(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {}); setOpen(false); navigate('/notifications'); }} className={cx('block w-full border-b border-slate-50 px-4 py-2.5 text-left hover:bg-slate-50', !n.is_read && 'bg-blue-50/40')}>
                <div className="flex items-center gap-2">
                  <Badge tone={n.severity === 'critical' ? 'red' : n.severity === 'warning' ? 'orange' : n.severity === 'success' ? 'green' : 'blue'}>{n.type.replace(/_/g, ' ')}</Badge>
                  <span className="ml-auto text-[11px] text-slate-400">{timeAgo(n.created_at)}</span>
                </div>
                <p className="mt-1 text-sm font-medium text-slate-800">{n.title}</p>
                <p className="line-clamp-2 text-xs text-slate-500">{n.message}</p>
              </button>
            ))}
          </div>
          <button onClick={() => { setOpen(false); navigate('/notifications'); }} className="block w-full bg-slate-50 py-2 text-center text-xs font-medium text-blue-700 hover:bg-slate-100">View all notifications</button>
        </div>
      )}
    </div>
  );
}

function UserMenu() {
  const { user, roleLabel, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);
  const initials = user?.full_name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  return (
    <div ref={box} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-slate-100" aria-label="Account menu">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-navy-800 text-xs font-bold text-white">{initials}</span>
        <span className="hidden text-left lg:block">
          <span className="block max-w-[10rem] truncate text-sm font-medium text-slate-800">{user?.full_name}</span>
          <span className="block text-[11px] text-slate-500">{roleLabel}</span>
        </span>
        <ChevronDown size={14} className="text-slate-400" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-[1500] mt-2 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-xl">
          <div className="border-b border-slate-100 px-4 py-2.5">
            <p className="truncate text-sm font-medium">{user?.full_name}</p>
            <p className="truncate text-xs text-slate-500">{user?.email}</p>
          </div>
          <button onClick={() => { setOpen(false); navigate('/settings'); }} className="flex w-full items-center gap-2 px-4 py-2 text-sm hover:bg-slate-50"><UserRound size={15} /> Profile & settings</button>
          <button onClick={() => { setOpen(false); void logout().then(() => navigate('/login')); }} className="flex w-full items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-red-50"><LogOut size={15} /> Sign out</button>
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setMobileOpen(false), [location.pathname]);
  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 lg:block"><Sidebar /></aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-[1800] lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
          <div className="animate-slide-up absolute inset-y-0 left-0 w-72"><Sidebar onNavigate={() => setMobileOpen(false)} /></div>
          <button className="absolute right-4 top-4 rounded-lg bg-white/10 p-2 text-white" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X size={20} /></button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-[1000] flex items-center gap-3 border-b border-slate-200 bg-white/90 px-3 py-2.5 backdrop-blur sm:px-5">
          <button className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1.5 sm:gap-3">
            <ConnectionDot />
            <NotificationBell />
            <UserMenu />
          </div>
        </header>
        <main className="flex-1 overflow-y-auto px-3 py-5 sm:px-6">
          <div className="mx-auto max-w-[1600px]"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}

export function FullPageMessage({ title, children, icon = <Activity /> }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center bg-navy-900 p-6">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-2xl">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">{icon}</div>
        <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
        <div className="mt-2 text-sm text-slate-600">{children}</div>
      </div>
    </div>
  );
}
