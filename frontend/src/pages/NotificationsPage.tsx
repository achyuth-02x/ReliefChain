import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, CheckCheck, AlertTriangle, HeartPulse, Truck, Clock, PackageCheck, Boxes, CloudRain, ScanSearch, Info, ClipboardList } from 'lucide-react';
import { api } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import type { Notification } from '../lib/types';
import { dateTime, timeAgo, titleCase } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorState, Loading, PageHeader, Select, StaleBanner, Tabs, cx } from '../components/ui';

const ICONS: Record<string, ReactNode> = {
  disaster_alert: <AlertTriangle size={16} />, critical_victim: <HeartPulse size={16} />, allocation: <ClipboardList size={16} />, dispatch: <Truck size={16} />,
  delay: <Clock size={16} />, delivered: <PackageCheck size={16} />, low_stock: <Boxes size={16} />, weather_risk: <CloudRain size={16} />, assessment: <ScanSearch size={16} />, system: <Info size={16} />,
};
const TONE = { critical: 'bg-red-100 text-red-700', warning: 'bg-orange-100 text-orange-700', success: 'bg-emerald-100 text-emerald-700', info: 'bg-blue-100 text-blue-700' } as const;

function linkFor(n: Notification) {
  if (!n.entity_id) return null;
  switch (n.entity_type) {
    case 'allocation': return `/tracking?id=${n.entity_id}`;
    case 'victim': return `/victims?id=${n.entity_id}`;
    case 'disaster': return `/map?focus=${n.entity_id}`;
    case 'resource': return `/inventory?highlight=${n.entity_id}`;
    case 'assessment': return '/ai';
    case 'weather': return '/weather';
    default: return null;
  }
}

export default function NotificationsPage() {
  const [view, setView] = useState<'all' | 'unread'>('all');
  const [type, setType] = useState('');
  const qs = new URLSearchParams({ limit: '200' });
  if (view === 'unread') qs.set('unread', 'true');
  if (type) qs.set('type', type);
  const q = useApiQuery<{ notifications: Notification[]; unread: number }>(`/api/notifications?${qs}`, { live: ['notification', 'disaster', 'allocation', 'victim', 'resource', 'weather', 'assessment'] });

  const markRead = async (id: string) => { await api(`/api/notifications/${id}/read`, { method: 'POST' }).catch(() => {}); void q.refetch(); };

  return (
    <div>
      <PageHeader title="Notifications" subtitle="Live alerts for incidents, critical cases, deliveries, stock and weather risk" icon={<Bell size={22} />}
        actions={<Button variant="secondary" icon={<CheckCheck size={15} />} disabled={!q.data?.unread} onClick={async () => { await api('/api/notifications/read-all', { method: 'POST' }); void q.refetch(); }}>Mark all read</Button>} />
      {q.stale && <StaleBanner lastUpdated={q.lastUpdated} error={q.error} onRetry={q.refetch} />}
      <Card bodyClassName="p-0 sm:p-0">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center">
          <Tabs value={view} onChange={setView} tabs={[{ value: 'all', label: 'All' }, { value: 'unread', label: 'Unread', count: q.data?.unread }]} />
          <Select value={type} onChange={(e) => setType(e.target.value)} className="sm:ml-auto sm:w-56" aria-label="Type">
            <option value="">All types</option>
            {Object.keys(ICONS).map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}
          </Select>
        </div>
        {!q.data ? (q.error ? <div className="p-4"><ErrorState error={q.error} onRetry={q.refetch} /></div> : <Loading />) : q.data.notifications.length === 0 ? <EmptyState icon={<Bell size={22} />} title={view === 'unread' ? 'You are all caught up' : 'No notifications'} /> : (
          <ul className="divide-y divide-slate-100">
            {q.data.notifications.map((n) => {
              const href = linkFor(n);
              return (
                <li key={n.id} className={cx('flex gap-3 px-4 py-3.5 sm:px-5', !n.is_read && 'bg-blue-50/40')}>
                  <span className={cx('mt-0.5 h-fit rounded-lg p-2', TONE[n.severity])}>{ICONS[n.type] ?? ICONS.system}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-slate-800">{n.title}</p>
                      <Badge tone={n.severity === 'critical' ? 'red' : n.severity === 'warning' ? 'orange' : n.severity === 'success' ? 'green' : 'blue'}>{n.severity}</Badge>
                      {!n.is_read && <span className="h-2 w-2 rounded-full bg-blue-600" aria-label="unread" />}
                    </div>
                    <p className="mt-0.5 text-sm text-slate-600">{n.message}</p>
                    <p className="mt-1 text-xs text-slate-400" title={new Date(n.created_at).toISOString()}>{dateTime(n.created_at)} · {timeAgo(n.created_at)} · {titleCase(n.type)} · {n.is_read ? `Read ${timeAgo(n.read_at)}` : 'Unread'}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    {href && <Link to={href} onClick={() => markRead(n.id)} className="text-xs font-medium text-blue-700 hover:underline">Open</Link>}
                    {!n.is_read && <button onClick={() => markRead(n.id)} className="text-xs text-slate-500 hover:text-slate-800">Mark read</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
