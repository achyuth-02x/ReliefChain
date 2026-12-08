import { useCallback, useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Activity, AlertTriangle, Boxes, Camera, Clock, Database, HeartPulse, History, Network, Pause, Play, Radio, ShieldCheck, Tent, Truck,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApiQuery, useMutation } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { CATEGORY_LABELS, dateTime, num, timeAgo, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, LastUpdated, Loading, PageHeader, StaleBanner, StatCard, Table, Tabs, cx } from '../components/ui';
import TwinMap from '../components/twin/TwinMap';
import SimulationPanel from '../components/twin/SimulationPanel';
import { HEALTH_COLOR, HEALTH_LABEL, type SnapshotSummary, type TwinKpis, type TwinState } from '../components/twin/types';

type Tab = 'live' | 'replay' | 'simulate';
const LIVE_ENTITIES = ['disaster', 'victim', 'resource', 'allocation', 'vehicle', 'facility', 'weather', 'twin'];
const SOURCE_TONE = { live: 'green', recorded: 'blue', demo: 'violet', external: 'orange' } as const;

function KpiRow({ k }: { k: TwinKpis }) {
  const healthTone = k.network_health >= 75 ? 'green' : k.network_health >= 50 ? 'orange' : 'red';
  return (
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <StatCard label="Network health" value={`${k.network_health}/100`} icon={<Activity size={18} />} tone={healthTone} hint={`${k.critical_nodes} critical · ${k.watch_nodes} watch nodes`} />
      <StatCard label="Shelter coverage" value={k.coverage_pct == null ? '—' : `${k.coverage_pct}%`} icon={<ShieldCheck size={18} />} tone={k.coverage_pct != null && k.coverage_pct < 90 ? 'orange' : 'green'} hint={`of ${num(k.people_waiting)} people in open cases`} />
      <StatCard label="Lowest hours of supply" value={k.min_hours_of_supply == null ? '—' : `${Math.round(k.min_hours_of_supply)} h`} icon={<Boxes size={18} />} tone={k.min_hours_of_supply != null && k.min_hours_of_supply < 24 ? 'red' : k.min_hours_of_supply != null && k.min_hours_of_supply < 72 ? 'orange' : 'blue'} hint={k.min_supply_warehouse ? `at ${k.min_supply_warehouse}` : 'no recent consumption'} />
      <StatCard label="Fleet available" value={`${k.fleet_available}/${k.fleet_total}`} icon={<Truck size={18} />} tone="blue" hint={`${k.fleet_on_mission} on mission · ${k.fleet_live_positions} live GPS`} />
      <StatCard label="Shelter occupancy" value={k.shelter_occupancy_pct == null ? '—' : `${k.shelter_occupancy_pct}%`} icon={<Tent size={18} />} tone={k.shelter_occupancy_pct != null && k.shelter_occupancy_pct >= 90 ? 'red' : 'violet'} hint={`${num(k.shelter_spare_capacity)} places free`} />
      <StatCard label="Open victim cases" value={num(k.open_victims)} icon={<HeartPulse size={18} />} tone={k.open_p1 > 0 ? 'red' : 'slate'} hint={`${k.open_p1} P1 · ${k.overdue_deliveries} overdue deliveries`} pulse={k.open_p1 > 0} />
    </div>
  );
}

export default function TwinPage() {
  const { can } = useAuth();
  const { status } = useRealtime();
  const [tab, setTab] = useState<Tab>('live');
  const live = useApiQuery<TwinState>('/api/twin/state', { live: LIVE_ENTITIES, intervalMs: 60_000 });
  const [fly, setFly] = useState<{ lat: number; lng: number; zoom?: number; key: string } | null>(null);
  const [selected, setSelected] = useState<{ kind: string; id: string } | null>(null);
  const s = live.data;

  const focus = (kind: string, id: string | null) => {
    if (!s || !id) return;
    const pools: Record<string, { id: string; lat: number | null; lng: number | null }[]> = { warehouse: s.warehouses, facility: s.facilities, zone: s.zones, vehicle: s.vehicles, delivery: s.deliveries.map((d) => ({ id: d.id, lat: d.dest_lat, lng: d.dest_lng })) };
    const n = pools[kind]?.find((x) => x.id === id);
    if (n?.lat != null && n.lng != null) setFly({ lat: n.lat, lng: n.lng, zoom: 12, key: `${id}-${Date.now()}` });
    setSelected({ kind, id });
  };

  return (
    <div>
      <PageHeader
        title="Digital Twin"
        subtitle="A live virtual model of the relief network: synchronised with operations, recorded for replay, and used for what-if simulation"
        icon={<Network size={22} />}
        actions={
          <>
            <Badge tone={status === 'live' ? 'green' : 'orange'}><Radio size={12} /> {status === 'live' ? 'Live sync' : 'Polling every 30 s'}</Badge>
            <LastUpdated at={live.lastUpdated} live={status === 'live'} />
          </>
        }
      />
      <div className="mb-4">
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { value: 'live', label: 'Live twin' },
          { value: 'replay', label: 'Replay history' },
          { value: 'simulate', label: 'What-if simulation' },
        ]} />
      </div>

      {live.stale && <StaleBanner lastUpdated={live.lastUpdated} error={live.error} onRetry={live.refetch} />}
      {!s && live.error && <ErrorState error={live.error} onRetry={live.refetch} />}
      {!s && !live.error && <Loading label="Building the digital twin…" />}

      {s && tab === 'live' && (
        <>
          {s.demo_records > 0 && (
            <Alert tone="info" className="mb-4" title="Includes demonstration data">
              {s.demo_records} records are labelled demonstration data (seeded incidents, facilities, vehicles and deliveries). Vehicle positions marked "demo" are not live tracking.
            </Alert>
          )}
          <KpiRow k={s.kpis} />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_360px]">
            <div className="relative h-[64vh] min-h-[440px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <TwinMap state={s} fly={fly} onSelect={(kind, id) => setSelected({ kind, id })} />
            </div>
            <div className="space-y-4">
              <Card title="Synchronisation" icon={<Database size={15} />} subtitle={`Twin rebuilt ${timeAgo(s.generated_at)}`}>
                <ul className="space-y-2.5">
                  {s.sources.map((src) => (
                    <li key={src.layer} className="text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-800">{src.layer}</span>
                        <Badge tone={SOURCE_TONE[src.kind]}>{src.kind}</Badge>
                      </div>
                      <p className="text-slate-500">{src.source} · {src.updated_at ? timeAgo(src.updated_at) : 'never'}</p>
                      <p className="text-[11px] text-slate-400">{src.note}</p>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card title="Twin alerts" icon={<AlertTriangle size={15} />} subtitle="Derived from the live state" bodyClassName="p-0 sm:p-0">
                <ul className="max-h-[34vh] divide-y divide-slate-100 overflow-y-auto">
                  {s.alerts.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No alerts. All nodes are within normal limits.</li>}
                  {s.alerts.map((a, i) => (
                    <li key={i}>
                      <button className="w-full px-4 py-2.5 text-left hover:bg-slate-50" onClick={() => focus(a.entity, a.entity_id)}>
                        <span className="flex items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: a.severity === 'critical' ? HEALTH_COLOR.critical : a.severity === 'warning' ? HEALTH_COLOR.watch : '#2563eb' }} />
                          <span className="truncate text-sm font-medium text-slate-800">{a.title}</span>
                        </span>
                        <span className="mt-0.5 block pl-4 text-xs text-slate-500">{a.message}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          </div>
          {selected && <SelectedDetail state={s} sel={selected} onClose={() => setSelected(null)} />}
          <Card title="Warehouse stock model" subtitle={`Hours of supply = stock ÷ allocation rate observed over the last ${s.consumption_window_hours} h`} className="mt-4">
            <Table head={['Warehouse', 'Item', 'Stock', 'Rate / h', 'Hours of supply', 'Health']}>
              {s.warehouses.flatMap((w) => w.stock.map((l, i) => {
                const h = l.hours_of_supply;
                const health = h != null && h < s.rules.supplyCriticalHours ? 'critical' : (h != null && h < s.rules.supplyWatchHours) || l.quantity <= l.low_stock_threshold ? 'watch' : 'ok';
                return (
                  <tr key={l.resource_id} className={cx(i === 0 && 'border-t-2 border-slate-200')}>
                    <td className="px-4 py-2 text-sm font-medium">{i === 0 ? w.code : ''}</td>
                    <td className="px-4 py-2 text-sm">{l.name}<span className="ml-1 text-xs text-slate-400">({CATEGORY_LABELS[l.category] ?? l.category})</span></td>
                    <td className="px-4 py-2 text-sm tabular-nums">{num(l.quantity)} {l.unit}</td>
                    <td className="px-4 py-2 text-sm tabular-nums">{l.consumption_per_hour || '—'}</td>
                    <td className="px-4 py-2 text-sm tabular-nums">{h == null ? <span className="text-slate-400">no recent use</span> : `${Math.round(h)} h`}</td>
                    <td className="px-4 py-2 text-sm"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: HEALTH_COLOR[health] }} />{HEALTH_LABEL[health]}</span></td>
                  </tr>
                );
              }))}
            </Table>
          </Card>
        </>
      )}

      {s && tab === 'replay' && <ReplayView canCapture={can('runSimulation')} />}
      {s && tab === 'simulate' && <SimulationPanel state={s} />}
    </div>
  );
}

function SelectedDetail({ state, sel, onClose }: { state: TwinState; sel: { kind: string; id: string }; onClose: () => void }) {
  const items: [string, string | number | null][] = (() => {
    if (sel.kind === 'warehouse') {
      const w = state.warehouses.find((x) => x.id === sel.id);
      return w ? [['Warehouse', `${w.code} · ${w.name}`], ['Stock', `${num(w.stock_units)} units${w.utilisation_pct != null ? ` (${w.utilisation_pct}% of capacity)` : ''}`], ['Hours of supply', w.hours_of_supply != null ? `${w.hours_of_supply} h (${w.limiting_line})` : 'No recent consumption'], ['Low-stock lines', w.low_stock_lines], ['Vehicles based here', w.vehicles], ['Health', HEALTH_LABEL[w.health]]] : [];
    }
    if (sel.kind === 'facility') {
      const f = state.facilities.find((x) => x.id === sel.id);
      return f ? [['Facility', f.name], ['Type', titleCase(f.facility_type)], ['Occupancy', f.capacity != null ? `${num(f.occupancy)} / ${num(f.capacity)} (${f.occupancy_pct}%)` : num(f.occupancy)], ['Status', titleCase(f.status)], ['Deliveries on the way', f.incoming_deliveries], ['Health', HEALTH_LABEL[f.health]]] : [];
    }
    if (sel.kind === 'zone') {
      const z = state.zones.find((x) => x.id === sel.id);
      return z ? [['Zone', `${z.name} · ${z.disaster_title}`], ['Affected population', num(z.affected_population)], ['Damage', titleCase(z.damage_severity)], ['Open cases', `${z.open_victims} (${z.open_p1} P1, ${num(z.people_waiting)} people)`], ['Nearest shelter with space', z.nearest_shelter_km != null ? `${z.nearest_shelter_km} km` : 'None'], ['Weather risk (experimental)', z.weather_risk ? titleCase(z.weather_risk) : 'No forecast cached'], ['Health', HEALTH_LABEL[z.health]]] : [];
    }
    if (sel.kind === 'vehicle') {
      const v = state.vehicles.find((x) => x.id === sel.id);
      return v ? [['Vehicle', `${v.registration} · ${titleCase(v.vehicle_type)}`], ['Status', titleCase(v.status)], ['Team', v.team_name], ['Position source', v.freshness === 'live' ? 'Live GPS' : v.freshness === 'demo' ? 'Demonstration position' : titleCase(v.freshness)], ['Last seen', v.last_seen_at ? dateTime(v.last_seen_at) : '—']] : [];
    }
    return [];
  })();
  if (!items.length) return null;
  return (
    <Card title="Selected node" className="mt-4" actions={<Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm md:grid-cols-3 xl:grid-cols-6">
        {items.map(([k, v]) => <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="font-medium text-slate-800">{v ?? '—'}</dd></div>)}
      </dl>
    </Card>
  );
}

function ReplayView({ canCapture }: { canCapture: boolean }) {
  const [hours, setHours] = useState(24);
  const list = useApiQuery<{ snapshots: SnapshotSummary[] }>(`/api/twin/snapshots?limit=500&hours=${hours}`, { live: ['twin'] });
  const snaps = list.data?.snapshots ?? [];
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const current = index == null ? snaps[snaps.length - 1] : snaps[Math.min(index, snaps.length - 1)];
  const detail = useApiQuery<SnapshotSummary & { state: TwinState }>(current ? `/api/twin/snapshots/${current.id}` : null);
  const capture = useMutation(useCallback(async () => api('/api/twin/snapshots', { method: 'POST' }), []));
  // Keep showing the previous snapshot while the next one loads (smooth playback).
  const [shown, setShown] = useState<(SnapshotSummary & { state: TwinState }) | null>(null);
  useEffect(() => { if (detail.data) setShown(detail.data); }, [detail.data]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setIndex((i) => {
      const next = (i ?? 0) + 1;
      if (next >= snaps.length) { setPlaying(false); return snaps.length - 1; }
      return next;
    }), 1200);
    return () => clearInterval(t);
  }, [playing, snaps.length]);

  const chart = useMemo(() => snaps.map((x) => ({
    t: new Date(x.captured_at).toLocaleString('en-IN', { day: '2-digit', hour: '2-digit', minute: '2-digit' }),
    health: x.kpis.network_health, coverage: x.kpis.coverage_pct, occupancy: x.kpis.shelter_occupancy_pct, supply: x.kpis.min_hours_of_supply,
  })), [snaps]);

  return (
    <div className="space-y-4">
      <Card title="Recorded twin states" icon={<History size={16} />} subtitle="A snapshot is stored when data changes (at most once a minute) and every 5 minutes; identical states are skipped"
        actions={
          <div className="flex items-center gap-2">
            <select value={hours} onChange={(e) => { setHours(Number(e.target.value)); setIndex(null); }} className="rounded-lg border border-slate-300 px-2 py-1 text-xs" aria-label="Time range">
              {[6, 24, 72, 168, 720].map((h) => <option key={h} value={h}>Last {h >= 48 ? `${h / 24} days` : `${h} h`}</option>)}
            </select>
            {canCapture && <Button size="sm" variant="secondary" icon={<Camera size={14} />} loading={capture.pending} onClick={async () => { await capture.run(); await list.refetch(); setIndex(null); }}>Capture now</Button>}
          </div>
        }>
        {list.error && !list.data && <ErrorState error={list.error} onRetry={list.refetch} compact />}
        {list.data && snaps.length === 0 && <EmptyState icon={<Clock size={22} />} title="No snapshots in this range yet" message="Snapshots are recorded automatically while the backend runs. Use Capture now to record the current state." />}
        {snaps.length > 0 && (
          <>
            <div className="h-56">
              <ResponsiveContainer>
                <LineChart data={chart} margin={{ left: -10, right: 12 }} onClick={(e: any) => e?.activeTooltipIndex != null && setIndex(Number(e.activeTooltipIndex))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="t" tick={{ fontSize: 10 }} minTickGap={30} />
                  <YAxis yAxisId="pct" domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <YAxis yAxisId="h" orientation="right" tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line yAxisId="pct" type="stepAfter" dataKey="health" name="Network health" stroke="#2563eb" dot={false} strokeWidth={2} />
                  <Line yAxisId="pct" type="stepAfter" dataKey="coverage" name="Shelter coverage %" stroke="#16a34a" dot={false} strokeWidth={2} />
                  <Line yAxisId="pct" type="stepAfter" dataKey="occupancy" name="Shelter occupancy %" stroke="#7c3aed" dot={false} strokeWidth={2} />
                  <Line yAxisId="h" type="stepAfter" dataKey="supply" name="Lowest hours of supply" stroke="#ea580c" dot={false} strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-3 flex items-center gap-3">
              <Button size="sm" variant="secondary" icon={playing ? <Pause size={14} /> : <Play size={14} />} disabled={snaps.length < 2} onClick={() => { if (!playing && (index == null || index >= snaps.length - 1)) setIndex(0); setPlaying(!playing); }}>{playing ? 'Pause' : 'Play'}</Button>
              <input type="range" min={0} max={snaps.length - 1} value={index ?? snaps.length - 1} onChange={(e) => { setPlaying(false); setIndex(Number(e.target.value)); }} className="flex-1 accent-blue-600" aria-label="Snapshot" />
              <span className="w-48 text-right text-xs text-slate-600">{current ? `${dateTime(current.captured_at)} · ${titleCase(current.trigger)}` : ''}</span>
            </div>
          </>
        )}
      </Card>

      {current && shown?.state && (
        <>
          <Alert tone="info" title={`Showing the recorded state at ${dateTime(shown.captured_at)}`}>This is the twin exactly as it was recorded at that time (snapshot {Math.max(1, snaps.findIndex((x) => x.id === shown.id) + 1)} of {snaps.length}), not the current state.</Alert>
          <KpiRow k={shown.state.kpis} />
          <div className="h-[56vh] min-h-[400px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <TwinMap state={shown.state} />
          </div>
        </>
      )}
      {current && !shown && detail.loading && <Loading label="Loading snapshot…" />}
      {detail.error && <ErrorState error={detail.error} onRetry={detail.refetch} compact />}
    </div>
  );
}
