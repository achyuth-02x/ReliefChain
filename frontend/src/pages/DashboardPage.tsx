import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity, AlertTriangle, ArrowRight, Boxes, CheckCircle2, Clock, HeartPulse, LayoutDashboard, LifeBuoy, Link2, PackageOpen, Truck, Users,
} from 'lucide-react';
import { useApiQuery } from '../lib/hooks';
import { CATEGORY_LABELS, COLORS, EVENT_LABELS, num, shortHash, timeAgo, titleCase } from '../lib/format';
import { Badge, Card, DemoBadge, EmptyState, ErrorState, LastUpdated, PageHeader, Skeleton, StaleBanner, StatCard, severityTone, statusTone } from '../components/ui';

interface Summary {
  stats: Record<string, number>;
  resourcesByCategory: { category: string; available: number; in_progress: number; delivered: number }[];
  victimsByPriority: { priority: string; count: number }[];
  disastersBySeverity: { severity: string; count: number }[];
  alerts: { id: string; type: string; severity: string; title: string; message: string; created_at: string }[];
  recentDisasters: { id: string; code: string; title: string; disaster_type: string; severity: string; status: string; region: string; affected_people: number; updated_at: string; is_demo: boolean }[];
  recentTransactions: { id: string; tx_label: string; event_type: string; chain_status: string; tx_hash: string | null; data_hash: string; created_at: string; resource_code: string; resource_name: string }[];
  activity: { day: string; victims: number; dispatches: number; confirmations: number }[];
  generatedAt: string;
}

const LIVE = ['disaster', 'victim', 'resource', 'allocation', 'blockchain', 'notification', 'assessment'];

export default function DashboardPage() {
  const q = useApiQuery<Summary>('/api/dashboard/summary', { live: LIVE, intervalMs: 60_000 });
  const d = q.data;
  const s = d?.stats;

  return (
    <div>
      <PageHeader
        title="Disaster Response Command Centre"
        subtitle="Live overview computed from database records"
        icon={<LayoutDashboard size={22} />}
        actions={<LastUpdated at={q.lastUpdated} live />}
      />
      {q.stale && <StaleBanner lastUpdated={q.lastUpdated} error={q.error} onRetry={q.refetch} />}
      {!d && q.error && <ErrorState error={q.error} onRetry={q.refetch} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {!s ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-28" />) : (
          <>
            <StatCard label="Disaster incidents" value={num(s.total_incidents)} icon={<AlertTriangle size={18} />} tone="orange" hint={`${s.active_incidents} active`} />
            <StatCard label="Affected people" value={num(s.affected_people)} icon={<Users size={18} />} tone="blue" hint={`${num(s.registered_victims)} households registered`} />
            <StatCard label="Critical victims" value={num(s.critical_victims)} icon={<HeartPulse size={18} />} tone="red" hint="Open P1 cases" pulse={s.critical_victims > 0} />
            <StatCard label="People rescued" value={num(s.people_rescued)} icon={<LifeBuoy size={18} />} tone="green" />
            <StatCard label="Resources available" value={num(s.resources_available)} icon={<Boxes size={18} />} tone="slate" hint={`${s.low_stock_items} low-stock lines`} />
            <StatCard label="Resources dispatched" value={num(s.resources_dispatched)} icon={<Truck size={18} />} tone="blue" hint="Units sent out" />
            <StatCard label="Delivered (confirmed)" value={num(s.resources_delivered)} icon={<CheckCircle2 size={18} />} tone="green" hint="Units confirmed by recipients" />
            <StatCard label="Pending deliveries" value={num(s.pending_deliveries)} icon={<Clock size={18} />} tone="orange" hint={`${s.awaiting_verification} awaiting verification`} />
          </>
        )}
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="Live emergency alerts" icon={<AlertTriangle size={16} />} actions={<Link to="/notifications" className="text-xs font-medium text-blue-700 hover:underline">All</Link>} bodyClassName="p-0 sm:p-0">
          {!d ? <div className="p-5"><Skeleton className="h-40" /></div> : d.alerts.length === 0 ? <EmptyState title="No active alerts" /> : (
            <ul className="divide-y divide-slate-100">
              {d.alerts.map((a) => (
                <li key={a.id} className="flex gap-3 px-4 py-3 sm:px-5">
                  <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${a.severity === 'critical' ? 'animate-pulse bg-red-600' : 'bg-orange-500'}`} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800">{a.title}</p>
                    <p className="line-clamp-2 text-xs text-slate-500">{a.message}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{timeAgo(a.created_at)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Recent disaster updates" icon={<Activity size={16} />} className="xl:col-span-2" actions={<Link to="/map" className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline">Open map <ArrowRight size={12} /></Link>} bodyClassName="p-0 sm:p-0">
          {!d ? <div className="p-5"><Skeleton className="h-40" /></div> : (
            <ul className="divide-y divide-slate-100">
              {d.recentDisasters.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
                  <Badge tone={severityTone(x.severity)} className="capitalize">{x.severity}</Badge>
                  <Link to={`/map?focus=${x.id}`} className="min-w-0 flex-1 truncate text-sm font-medium text-slate-800 hover:text-blue-700">{x.title}</Link>
                  <span className="text-xs text-slate-500">{titleCase(x.disaster_type)} · {x.region}</span>
                  <Badge tone={x.status === 'reported' ? 'orange' : 'slate'}>{titleCase(x.status)}</Badge>
                  <span className="text-xs tabular-nums text-slate-500">{num(x.affected_people)} affected</span>
                  <DemoBadge show={x.is_demo} label="Demo" />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card title="Resource distribution by category" subtitle="Units available, on the way and confirmed delivered" className="xl:col-span-2">
          <div className="h-72">
            {d && (
              <ResponsiveContainer>
                <BarChart data={d.resourcesByCategory.map((r) => ({ ...r, name: CATEGORY_LABELS[r.category] ?? r.category }))} margin={{ left: -10, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-15} textAnchor="end" height={50} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip formatter={(v) => num(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="available" name="Available" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="in_progress" name="On the way" fill={COLORS.info} radius={[4, 4, 0, 0]} />
                  <Bar dataKey="delivered" name="Confirmed delivered" fill={COLORS.low} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Victim priority" subtitle="Open cases by final priority">
          <div className="h-72">
            {d && (d.victimsByPriority.every((p) => p.count === 0) ? <EmptyState title="No registered cases" /> : (
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={d.victimsByPriority} dataKey="count" nameKey="priority" innerRadius={55} outerRadius={90} paddingAngle={2} label={({ name, value }) => (value ? `${name}: ${value}` : '')}>
                    {d.victimsByPriority.map((p) => <Cell key={p.priority} fill={COLORS[p.priority as 'P1']} />)}
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            ))}
          </div>
        </Card>

        <Card title="Disaster severity" subtitle="Open incidents by severity">
          <div className="h-64">
            {d && (
              <ResponsiveContainer>
                <BarChart data={d.disastersBySeverity} layout="vertical" margin={{ left: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="severity" tick={{ fontSize: 12 }} tickFormatter={titleCase} width={70} />
                  <Tooltip />
                  <Bar dataKey="count" name="Incidents" radius={[0, 4, 4, 0]}>
                    {d.disastersBySeverity.map((x) => <Cell key={x.severity} fill={COLORS[x.severity as 'low']} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Response activity (7 days)" subtitle="Registrations, dispatches and confirmations">
          <div className="h-64">
            {d && (
              <ResponsiveContainer>
                <LineChart data={d.activity.map((a) => ({ ...a, day: a.day.slice(5) }))} margin={{ left: -20, right: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="victims" name="Victims" stroke={COLORS.critical} strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="dispatches" name="Dispatches" stroke={COLORS.info} strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="confirmations" name="Confirmations" stroke={COLORS.low} strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card title="Recent blockchain transactions" icon={<Link2 size={16} />} actions={<Link to="/blockchain" className="text-xs font-medium text-blue-700 hover:underline">Explorer</Link>} bodyClassName="p-0 sm:p-0">
          {!d ? <div className="p-5"><Skeleton className="h-40" /></div> : d.recentTransactions.length === 0 ? <EmptyState icon={<PackageOpen size={22} />} title="No transactions yet" /> : (
            <ul className="divide-y divide-slate-100">
              {d.recentTransactions.map((t) => (
                <li key={t.id} className="px-4 py-2.5 sm:px-5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-700">{t.tx_label}</span>
                    <span className="text-xs text-slate-600">{EVENT_LABELS[t.event_type]}</span>
                    <Badge tone={statusTone(t.chain_status)} className="ml-auto">{t.chain_status === 'confirmed' ? 'On-chain' : titleCase(t.chain_status)}</Badge>
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-slate-400">{t.resource_code} · {shortHash(t.tx_hash ?? t.data_hash)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
