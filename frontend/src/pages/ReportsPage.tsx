import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BarChart3, Download, Users, PackageCheck, Clock, Percent, AlertTriangle, Filter, X } from 'lucide-react';
import { download, errorMessage } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { COLORS, num, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Loading, PageHeader, Select, StaleBanner, StatCard, Table } from '../components/ui';
import { DISASTER_TYPES } from '../components/forms';

export default function ReportsPage() {
  const [filters, setFilters] = useState({ from: '', to: '', region: '', type: '' });
  const [applied, setApplied] = useState(filters);
  const qs = new URLSearchParams(Object.entries(applied).filter(([, v]) => v) as [string, string][]);
  const q = useApiQuery<any>(`/api/reports/summary?${qs}`, { live: ['victim', 'allocation', 'disaster', 'assessment'] });
  const [exporting, setExporting] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const r = q.data;
  const rt = r?.responseTimes;

  const exportCsv = async (dataset: string) => {
    setExporting(dataset); setExportError(null);
    try { await download(`/api/reports/export?dataset=${dataset}&${qs}`, `${dataset}-report-${new Date().toISOString().slice(0, 10)}.csv`); } catch (err) { setExportError(errorMessage(err)); } finally { setExporting(null); }
  };
  const active = Object.values(applied).some(Boolean);

  return (
    <div>
      <PageHeader title="Reports & Analytics" subtitle="Aggregated from live database records" icon={<BarChart3 size={22} />} />

      <Card className="mb-4" title="Filters" icon={<Filter size={15} />}>
        <form className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => { e.preventDefault(); setApplied(filters); }}>
          <Field label="From">{(id) => <Input id={id} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />}</Field>
          <Field label="To">{(id) => <Input id={id} type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />}</Field>
          <Field label="Location / region">{(id) => <Input id={id} value={filters.region} placeholder="e.g. Chennai" onChange={(e) => setFilters((f) => ({ ...f, region: e.target.value }))} />}</Field>
          <Field label="Disaster type">{(id) => <Select id={id} value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))}><option value="">All types</option>{DISASTER_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select>}</Field>
          <div className="flex gap-2"><Button type="submit" className="flex-1">Apply</Button>{active && <Button type="button" variant="ghost" icon={<X size={14} />} onClick={() => { const e = { from: '', to: '', region: '', type: '' }; setFilters(e); setApplied(e); }}>Clear</Button>}</div>
        </form>
      </Card>

      {q.stale && <StaleBanner lastUpdated={q.lastUpdated} error={q.error} onRetry={q.refetch} />}
      {!r && q.error && <ErrorState error={q.error} onRetry={q.refetch} />}
      {!r && !q.error && <Loading />}

      {r && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <StatCard label="Affected population" value={num(r.totals.affected_population)} icon={<Users size={18} />} tone="blue" hint={`${r.totals.incidents} incidents`} />
            <StatCard label="Units distributed" value={num(r.deliveries.units_distributed)} icon={<PackageCheck size={18} />} tone="violet" hint={`${num(r.deliveries.units_confirmed)} confirmed received`} />
            <StatCard label="Pending deliveries" value={num(r.deliveries.pending)} icon={<Clock size={18} />} tone="orange" hint={`${r.deliveries.pending_verification} awaiting verification`} />
            <StatCard label="Successful delivery rate" value={r.deliveries.success_rate_pct == null ? '—' : `${r.deliveries.success_rate_pct}%`} icon={<Percent size={18} />} tone="green" hint="Confirmed ÷ dispatched" />
            <StatCard label="Quantity discrepancies" value={num(r.deliveries.discrepancies)} icon={<AlertTriangle size={18} />} tone={r.deliveries.discrepancies ? 'red' : 'slate'} />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card title="Victims by priority">
              <div className="h-64">
                {r.victimsByPriority.every((p: any) => p.count === 0) ? <EmptyState title="No cases in range" /> : (
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie data={r.victimsByPriority} dataKey="count" nameKey="priority" outerRadius={85} label={({ name, value }) => (value ? `${name}: ${value}` : '')}>
                        {r.victimsByPriority.map((p: any) => <Cell key={p.priority} fill={COLORS[p.priority as 'P1']} />)}
                      </Pie>
                      <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
            <Card title="Response time analytics" subtitle="Average hours between stages">
              {rt && Object.values(rt).some((v) => v != null) ? (
                <div className="h-64">
                  <ResponsiveContainer>
                    <BarChart layout="vertical" data={[
                      { stage: 'Incident → dispatch', h: rt.incident_to_dispatch_hours }, { stage: 'Request → approval', h: rt.approval_hours },
                      { stage: 'Approval → dispatch', h: rt.dispatch_hours }, { stage: 'Transit time', h: rt.transit_hours },
                      { stage: 'Arrival → confirmation', h: rt.verification_hours }, { stage: 'End to end', h: rt.end_to_end_hours },
                    ].filter((x) => x.h != null)} margin={{ left: 30 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11 }} unit="h" />
                      <YAxis type="category" dataKey="stage" tick={{ fontSize: 11 }} width={120} />
                      <Tooltip formatter={(v) => `${Number(v).toFixed(1)} h`} />
                      <Bar dataKey="h" name="Hours" fill={COLORS.info} radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : <EmptyState title="Not enough completed deliveries" />}
            </Card>
            <Card title="Incidents by type">
              <div className="h-64">
                {r.disastersByType.length === 0 ? <EmptyState title="No incidents in range" /> : (
                  <ResponsiveContainer>
                    <BarChart data={r.disastersByType.map((x: any) => ({ ...x, name: titleCase(x.disaster_type) }))} margin={{ left: -10 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v) => num(Number(v))} />
                      <Bar dataKey="affected" name="Affected people" fill={COLORS.high} radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Card>
          </div>

          {exportError && <Alert tone="error" className="mt-4">{exportError}</Alert>}
          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Location-wise relief distribution" actions={<Button size="sm" variant="secondary" icon={<Download size={13} />} loading={exporting === 'distribution'} onClick={() => exportCsv('distribution')}>CSV</Button>} bodyClassName="p-0 sm:p-0">
              <div className="px-4 sm:px-5">
                <Table head={['Destination', 'Deliveries', 'Allocated', 'Confirmed received', 'Confirmed']} empty={r.distributionByLocation.length === 0 && <EmptyState title="No deliveries in range" />}>
                  {r.distributionByLocation.map((x: any) => (
                    <tr key={x.destination_name}><td className="px-4 py-2.5 first:pl-4 sm:first:pl-5">{x.destination_name}</td><td className="px-4 py-2.5 tabular-nums">{x.deliveries}</td><td className="px-4 py-2.5 tabular-nums">{num(x.units_allocated)}</td><td className="px-4 py-2.5 tabular-nums">{num(x.units_confirmed)}</td><td className="px-4 py-2.5"><Badge tone={x.confirmed === x.deliveries ? 'green' : 'orange'}>{x.confirmed}/{x.deliveries}</Badge></td></tr>
                  ))}
                </Table>
              </div>
            </Card>
            <Card title="Disaster-wise damage reports" actions={<Button size="sm" variant="secondary" icon={<Download size={13} />} loading={exporting === 'damage'} onClick={() => exportCsv('damage')}>CSV</Button>} bodyClassName="p-0 sm:p-0">
              <div className="px-4 sm:px-5">
                <Table head={['Incident', 'Severity', 'Assessments', 'Avg damaged area', 'Severe/destroyed', 'Pending review']} empty={r.damageByDisaster.length === 0 && <EmptyState title="No incidents in range" />}>
                  {r.damageByDisaster.map((x: any) => (
                    <tr key={x.id}><td className="px-4 py-2.5 first:pl-4 sm:first:pl-5"><p className="font-medium">{x.title}</p><p className="text-xs text-slate-500">{titleCase(x.disaster_type)}</p></td><td className="px-4 py-2.5"><Badge tone={x.severity === 'critical' ? 'red' : x.severity === 'high' ? 'orange' : 'blue'}>{x.severity}</Badge></td><td className="px-4 py-2.5 tabular-nums">{x.assessments}</td><td className="px-4 py-2.5 tabular-nums">{x.avg_damaged_pct == null ? '—' : `${x.avg_damaged_pct}%`}</td><td className="px-4 py-2.5 tabular-nums">{x.severe_or_destroyed}</td><td className="px-4 py-2.5 tabular-nums">{x.pending_review}</td></tr>
                  ))}
                </Table>
              </div>
            </Card>
          </div>

          <Card title="Export data (CSV)" className="mt-4">
            <div className="flex flex-wrap gap-2">
              {[['victims', 'Victims (no contact details)'], ['allocations', 'Allocations & deliveries'], ['disasters', 'Incidents'], ['distribution', 'Distribution by location'], ['damage', 'Damage by incident']].map(([k, label]) => (
                <Button key={k} variant="secondary" icon={<Download size={14} />} loading={exporting === k} onClick={() => exportCsv(k)}>{label}</Button>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">Exports use the filters above. Personal contact details are never included.</p>
          </Card>
        </>
      )}
    </div>
  );
}
