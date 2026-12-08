import { useCallback, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CloudRain, FlaskConical, MapPinned, Play, Plus, RotateCcw, Save, Trash2, Lightbulb, ListChecks, Info, FolderOpen } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiQuery, useMutation } from '../../lib/hooks';
import { useAuth } from '../../lib/auth';
import { CATEGORY_LABELS, dateTime, num } from '../../lib/format';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, Input, Modal, Select, Table, Textarea, cx } from '../ui';
import TwinMap from './TwinMap';
import {
  ACCESS_STYLE, CATEGORIES, DEFAULT_PARAMS, imdBand, type Category, type SavedScenario, type ScenarioParams, type ScenarioResult, type SimKpis, type TwinState,
} from './types';

type PickTarget = 'blocked' | 'displaced' | null;

const METRICS: { key: keyof SimKpis; label: string; better: 'lower' | 'higher'; fmt?: (v: any) => string }[] = [
  { key: 'risk_score', label: 'Network risk score (0–100)', better: 'lower' },
  { key: 'first_stockout_hour', label: 'First stockout (hour)', better: 'higher', fmt: (v) => (v == null ? 'None in horizon' : `Hour ${v}`) },
  { key: 'stockouts', label: 'Stock lines running out', better: 'lower' },
  { key: 'unmet_units', label: 'Unmet demand (units)', better: 'lower', fmt: num },
  { key: 'peak_unsheltered', label: 'Peak people without shelter', better: 'lower', fmt: num },
  { key: 'hospital_overflow', label: 'Patients without a hospital bed', better: 'lower', fmt: num },
  { key: 'coverage_pct', label: 'Shelter coverage of open cases', better: 'higher', fmt: (v) => (v == null ? '—' : `${v}%`) },
  { key: 'inaccessible_destinations', label: 'Destinations cut off', better: 'lower' },
  { key: 'water_air_only_destinations', label: 'Reachable by boat/helicopter only', better: 'lower' },
  { key: 'detour_destinations', label: 'Routes needing a detour', better: 'lower' },
  { key: 'avg_travel_hours', label: 'Average travel time (h)', better: 'lower', fmt: (v) => (v == null ? '—' : `${v} h`) },
  { key: 'peak_fleet_utilisation_pct', label: 'Peak fleet utilisation', better: 'lower', fmt: (v) => (v == null ? '—' : v >= 999 ? 'No vehicles' : `${v}%`) },
];

function Delta({ a, b, better }: { a: number | null; b: number | null; better: 'lower' | 'higher' }) {
  if (a == null || b == null || a === b) return <span className="text-slate-400">—</span>;
  const worse = better === 'lower' ? b > a : b < a;
  const d = Math.round((b - a) * 10) / 10;
  return <span className={cx('font-medium', worse ? 'text-red-600' : 'text-emerald-600')}>{d > 0 ? '+' : ''}{num(d)}</span>;
}

export default function SimulationPanel({ state }: { state: TwinState }) {
  const { can } = useAuth();
  const canRun = can('runSimulation');
  const [params, setParams] = useState<ScenarioParams>(DEFAULT_PARAMS);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [pick, setPick] = useState<PickTarget>(null);
  const [category, setCategory] = useState<'all' | Category>('all');
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveDesc, setSaveDesc] = useState('');
  const saved = useApiQuery<{ scenarios: SavedScenario[] }>('/api/twin/scenarios', { live: ['twin'] });

  const set = <K extends keyof ScenarioParams>(k: K, v: ScenarioParams[K]) => { setParams((p) => ({ ...p, [k]: v })); setResult(null); };
  const toggle = (k: 'closed_warehouse_ids' | 'closed_facility_ids' | 'unavailable_vehicle_ids', id: string) =>
    set(k, params[k].includes(id) ? params[k].filter((x) => x !== id) : [...params[k], id]);

  const run = useMutation(useCallback(async (p: ScenarioParams) => api<ScenarioResult>('/api/twin/simulate', { body: p, timeoutMs: 60_000 }), []));
  const save = useMutation(useCallback(async (body: { name: string; description: string | null; params: ScenarioParams }) => api<SavedScenario>('/api/twin/scenarios', { body }), []));
  const del = useMutation(useCallback(async (id: string) => api(`/api/twin/scenarios/${id}`, { method: 'DELETE' }), []));

  const onRun = async () => { const r = await run.run(params); if (r) setResult(r); setPick(null); };
  const onPick = (lat: number, lng: number) => {
    if (pick === 'blocked') set('blocked_zones', [...params.blocked_zones, { lat, lng, radius_km: 2, label: `Blocked area ${params.blocked_zones.length + 1}` }]);
    if (pick === 'displaced') set('displaced_at', { lat, lng });
    setPick(null);
  };

  const wh = (code: string) => state.warehouses.find((w) => w.code === code);
  const biggestZone = [...state.zones].sort((a, b) => b.affected_population - a.affected_population)[0];
  const presets: { label: string; params: Partial<ScenarioParams> }[] = [
    { label: 'Very heavy rain (150 mm)', params: { rainfall_mm: 150 } },
    { label: 'Main depot fails', params: wh('WH-CHN-G') ? { closed_warehouse_ids: [wh('WH-CHN-G')!.id] } : { closed_warehouse_ids: state.warehouses.slice(0, 1).map((w) => w.id) } },
    { label: 'Demand ×2 + 5,000 displaced', params: { demand_multiplier: 2, displaced_people: 5000, displaced_at: biggestZone ? { lat: biggestZone.lat, lng: biggestZone.lng } : null } },
    { label: 'Road cut near largest zone', params: biggestZone ? { blocked_zones: [{ lat: biggestZone.lat, lng: biggestZone.lng, radius_km: Math.max(2, (biggestZone.radius_m ?? 2000) / 1000), label: `${biggestZone.name} road closure` }] } : {} },
  ];

  const chartData = useMemo(() => {
    if (!result) return [];
    const pick = (p: ScenarioResult['scenario']['series'][number]) => (category === 'all' ? p.total_stock : p.stock[category]);
    return result.scenario.series.map((p, i) => ({
      hour: p.hour,
      baseline: pick(result.baseline.series[i] ?? p),
      scenario: pick(p),
      unmet: p.unmet_units,
      unsheltered: p.unsheltered,
    }));
  }, [result, category]);

  const band = imdBand(params.rainfall_mm);
  const hasChanges = JSON.stringify(params) !== JSON.stringify(DEFAULT_PARAMS);

  return (
    <div className="space-y-4">
      {!canRun && <Alert tone="info" title="View only">Your role can view saved scenarios. Running new simulations needs an Administrator or Disaster Management Authority account.</Alert>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_1fr]">
        {/* ---------------- scenario builder ---------------- */}
        <Card title="Scenario builder" icon={<FlaskConical size={16} />} subtitle="Starts from the live twin state" bodyClassName="space-y-4">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-500">Quick presets</p>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button key={p.label} disabled={!canRun} onClick={() => { setParams({ ...DEFAULT_PARAMS, ...p.params }); setResult(null); }} className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:border-blue-400 hover:text-blue-700 disabled:opacity-50">{p.label}</button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Horizon">{(id) => (
              <Select id={id} value={params.horizon_hours} disabled={!canRun} onChange={(e) => set('horizon_hours', Number(e.target.value))}>
                {[24, 48, 72, 120, 168].map((h) => <option key={h} value={h}>{h} hours{h >= 48 ? ` (${h / 24} days)` : ''}</option>)}
              </Select>
            )}</Field>
            <Field label={`Demand × ${params.demand_multiplier}`}>{(id) => (
              <input id={id} type="range" min={0.5} max={5} step={0.25} value={params.demand_multiplier} disabled={!canRun} onChange={(e) => set('demand_multiplier', Number(e.target.value))} className="mt-2.5 w-full accent-blue-600" />
            )}</Field>
          </div>

          <Field label="Extra rainfall in next 24 h (mm)" hint={<span className="inline-flex items-center gap-1"><CloudRain size={12} /> IMD category: <Badge tone={band.tone}>{band.label}</Badge></span>}>{(id) => (
            <Input id={id} type="number" min={0} max={600} value={params.rainfall_mm} disabled={!canRun} onChange={(e) => set('rainfall_mm', Math.max(0, Math.min(600, Number(e.target.value) || 0)))} />
          )}</Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Newly displaced people">{(id) => (
              <Input id={id} type="number" min={0} max={200000} step={100} value={params.displaced_people} disabled={!canRun} onChange={(e) => set('displaced_people', Math.max(0, Math.min(200000, Math.round(Number(e.target.value) || 0))))} />
            )}</Field>
            <div className="flex flex-col justify-end">
              <Button variant={pick === 'displaced' ? 'primary' : 'secondary'} size="sm" icon={<MapPinned size={14} />} disabled={!canRun || params.displaced_people === 0} onClick={() => setPick(pick === 'displaced' ? null : 'displaced')}>
                {params.displaced_at ? 'Move arrival point' : 'Pick arrival point'}
              </Button>
              <p className="mt-1 text-[11px] text-slate-500">{params.displaced_at ? `${params.displaced_at.lat.toFixed(3)}, ${params.displaced_at.lng.toFixed(3)}` : `Default: ${biggestZone?.name ?? 'largest zone'}`}</p>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500">Blocked roads / areas</p>
              <Button size="sm" variant={pick === 'blocked' ? 'primary' : 'ghost'} icon={<Plus size={14} />} disabled={!canRun || params.blocked_zones.length >= 20} onClick={() => setPick(pick === 'blocked' ? null : 'blocked')}>
                {pick === 'blocked' ? 'Click the map…' : 'Add on map'}
              </Button>
            </div>
            {params.blocked_zones.length === 0 && <p className="text-xs text-slate-400">None. Click "Add on map", then click where the road is blocked.</p>}
            <ul className="space-y-1.5">
              {params.blocked_zones.map((b, i) => (
                <li key={i} className="flex items-center gap-1.5">
                  <Input value={b.label ?? ''} aria-label="Blocked area name" className="!py-1 text-xs" disabled={!canRun} onChange={(e) => set('blocked_zones', params.blocked_zones.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <Input type="number" min={0.2} max={50} step={0.5} value={b.radius_km} aria-label="Radius in km" className="!w-20 !py-1 text-xs" disabled={!canRun} onChange={(e) => set('blocked_zones', params.blocked_zones.map((x, j) => (j === i ? { ...x, radius_km: Math.max(0.2, Math.min(50, Number(e.target.value) || 0.2)) } : x)))} />
                  <span className="text-xs text-slate-500">km</span>
                  <button aria-label="Remove blocked area" disabled={!canRun} className="rounded p-1 text-slate-400 hover:text-red-600" onClick={() => set('blocked_zones', params.blocked_zones.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                </li>
              ))}
            </ul>
          </div>

          <CheckList title="Close warehouses" items={state.warehouses.map((w) => ({ id: w.id, label: `${w.code} · ${w.name}` }))} selected={params.closed_warehouse_ids} onToggle={(id) => toggle('closed_warehouse_ids', id)} disabled={!canRun} />
          <CheckList title="Close facilities" items={state.facilities.filter((f) => f.status !== 'closed').map((f) => ({ id: f.id, label: f.name }))} selected={params.closed_facility_ids} onToggle={(id) => toggle('closed_facility_ids', id)} disabled={!canRun} />
          <CheckList title="Vehicles unavailable" items={state.vehicles.map((v) => ({ id: v.id, label: `${v.registration} · ${v.vehicle_type}` }))} selected={params.unavailable_vehicle_ids} onToggle={(id) => toggle('unavailable_vehicle_ids', id)} disabled={!canRun} />

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500">Planned restocks</p>
              <Button size="sm" variant="ghost" icon={<Plus size={14} />} disabled={!canRun || params.restocks.length >= 50 || !state.warehouses.length} onClick={() => set('restocks', [...params.restocks, { warehouse_id: state.warehouses[0].id, category: 'water', units: 1000, at_hour: 12 }])}>Add</Button>
            </div>
            <ul className="space-y-1.5">
              {params.restocks.map((r, i) => {
                const upd = (patch: Partial<typeof r>) => set('restocks', params.restocks.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                return (
                  <li key={i} className="grid grid-cols-[1fr_1fr_70px_56px_24px] items-center gap-1">
                    <Select value={r.warehouse_id} aria-label="Warehouse" className="!py-1 text-xs" onChange={(e) => upd({ warehouse_id: e.target.value })}>{state.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</Select>
                    <Select value={r.category} aria-label="Category" className="!py-1 text-xs" onChange={(e) => upd({ category: e.target.value as Category })}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c] ?? c}</option>)}</Select>
                    <Input type="number" min={1} value={r.units} aria-label="Units" className="!py-1 text-xs" onChange={(e) => upd({ units: Math.max(1, Math.round(Number(e.target.value) || 1)) })} />
                    <Input type="number" min={0} max={params.horizon_hours} value={r.at_hour} aria-label="At hour" className="!py-1 text-xs" onChange={(e) => upd({ at_hour: Math.max(0, Math.min(params.horizon_hours, Math.round(Number(e.target.value) || 0))) })} />
                    <button aria-label="Remove restock" className="text-slate-400 hover:text-red-600" onClick={() => set('restocks', params.restocks.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
                  </li>
                );
              })}
            </ul>
            {params.restocks.length > 0 && <p className="mt-1 text-[11px] text-slate-500">Columns: warehouse, category, units, arrival hour.</p>}
          </div>

          {run.error && <ErrorState error={run.error} compact />}
          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
            <Button icon={<Play size={15} />} loading={run.pending} disabled={!canRun} onClick={onRun}>Run simulation</Button>
            <Button variant="secondary" icon={<Save size={15} />} disabled={!canRun || !result} onClick={() => setSaveOpen(true)}>Save</Button>
            <Button variant="ghost" icon={<RotateCcw size={15} />} disabled={!hasChanges && !result} onClick={() => { setParams(DEFAULT_PARAMS); setResult(null); setPick(null); }}>Reset</Button>
          </div>
        </Card>

        {/* ---------------- map + results ---------------- */}
        <div className="space-y-4">
          <div className="relative h-[52vh] min-h-[380px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            {pick && <div className="absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-full bg-navy-900 px-3 py-1.5 text-xs font-medium text-white shadow">{pick === 'blocked' ? 'Click on the map to place a blocked area' : 'Click where displaced people will arrive'}</div>}
            <TwinMap state={state} sim={result} pickMode={!!pick} onPick={onPick} pending={{ blocked: params.blocked_zones, displacedAt: params.displaced_people > 0 ? params.displaced_at : null }} />
          </div>

          {!result && !run.pending && (
            <Card><EmptyState icon={<FlaskConical size={22} />} title="No simulation run yet" message="Set up a scenario on the left (or pick a preset) and press Run simulation. The baseline is calculated automatically for comparison." /></Card>
          )}

          {result && (
            <>
              <Alert tone="info" title="Simulation results: model estimates, not observed data">
                {result.disclaimer} Based on the live state at {dateTime(result.based_on)}.{result.scenario.speed_factor < 1 && ` Road speeds reduced to ${Math.round(result.scenario.speed_factor * 100)}% for rainfall.`}
              </Alert>

              <Card title="Baseline vs scenario" subtitle={`${result.params.horizon_hours}-hour horizon`}>
                <Table head={['Indicator', 'Baseline', 'Scenario', 'Change']}>
                  {METRICS.map((m) => {
                    const a = result.baseline.kpis[m.key] as number | null;
                    const b = result.scenario.kpis[m.key] as number | null;
                    const f = m.fmt ?? ((v: any) => (v == null ? '—' : String(v)));
                    return (
                      <tr key={m.key}>
                        <td className="px-4 py-2 text-sm text-slate-700">{m.label}</td>
                        <td className="px-4 py-2 text-sm tabular-nums">{f(a)}</td>
                        <td className="px-4 py-2 text-sm font-semibold tabular-nums">{f(b)}</td>
                        <td className="px-4 py-2 text-sm tabular-nums">{m.key === 'first_stockout_hour' && (a == null) !== (b == null) ? <span className={b == null ? 'text-emerald-600' : 'text-red-600'}>{b == null ? 'Avoided' : 'New'}</span> : <Delta a={a} b={b} better={m.better} />}</td>
                      </tr>
                    );
                  })}
                </Table>
              </Card>

              <Card title="Stock over time" subtitle="Available stock in open warehouses" actions={
                <Select value={category} onChange={(e) => setCategory(e.target.value as any)} className="!w-44 !py-1 text-xs" aria-label="Category">
                  <option value="all">All categories (units)</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c] ?? c}</option>)}
                </Select>
              }>
                <div className="h-64">
                  <ResponsiveContainer>
                    <LineChart data={chartData} margin={{ left: -6, right: 12 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="hour" tick={{ fontSize: 11 }} label={{ value: 'hour', position: 'insideBottomRight', offset: -4, fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(v: any) => num(Math.round(Number(v)))} labelFormatter={(h) => `Hour ${h}`} />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Line type="monotone" dataKey="baseline" name="Baseline stock" stroke="#64748b" strokeDasharray="5 4" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="scenario" name="Scenario stock" stroke="#2563eb" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="unmet" name="Unmet demand (cumulative)" stroke="#dc2626" dot={false} strokeWidth={2} />
                      <Line type="monotone" dataKey="unsheltered" name="People without shelter" stroke="#be185d" dot={false} strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card title="Recommended actions" icon={<Lightbulb size={16} />} subtitle="Rule-based, from the scenario result">
                  <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
                    {result.scenario.recommendations.map((r, i) => <li key={i}>{r}</li>)}
                  </ol>
                </Card>
                <Card title="Timeline of events" icon={<ListChecks size={16} />} bodyClassName="p-0 sm:p-0">
                  <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
                    {result.scenario.events.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No events in the horizon.</li>}
                    {result.scenario.events.map((e, i) => (
                      <li key={i} className="flex items-start gap-2 px-4 py-2 text-sm">
                        <Badge tone={e.severity === 'critical' ? 'red' : e.severity === 'warning' ? 'orange' : 'slate'}>h{e.hour}</Badge>
                        <span className="text-slate-700">{e.message}</span>
                      </li>
                    ))}
                  </ul>
                </Card>
              </div>

              <Card title="Access to destinations" subtitle="From the nearest open warehouse">
                <Table head={['Destination', 'Supplier', 'Access', 'Distance', 'Travel time', 'Reason']}>
                  {[...result.scenario.destinations].sort((a, b) => Object.keys(ACCESS_STYLE).indexOf(b.access) - Object.keys(ACCESS_STYLE).indexOf(a.access)).map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-2 text-sm">{d.name}</td>
                      <td className="px-4 py-2 text-sm">{d.supplier_code ?? '—'}</td>
                      <td className="px-4 py-2 text-sm"><span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: ACCESS_STYLE[d.access].color }} />{ACCESS_STYLE[d.access].label}</span></td>
                      <td className="px-4 py-2 text-sm tabular-nums">{d.distance_km != null ? `${d.distance_km} km` : '—'}</td>
                      <td className="px-4 py-2 text-sm tabular-nums">{d.travel_hours != null ? `${d.travel_hours} h` : '—'}</td>
                      <td className="px-4 py-2 text-xs text-slate-500">{d.blocked_by ?? ''}</td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <Card title="Warehouses in the scenario">
                <Table head={['Warehouse', 'Status', 'Stock start → end', 'Stockouts', 'Road vehicles', 'Peak fleet use']}>
                  {result.scenario.warehouses.map((w) => (
                    <tr key={w.id}>
                      <td className="px-4 py-2 text-sm font-medium">{w.code}</td>
                      <td className="px-4 py-2 text-sm"><Badge tone={w.status === 'open' ? 'green' : 'red'}>{w.status === 'cut_off' ? 'Cut off' : w.status === 'closed' ? 'Closed' : 'Open'}</Badge></td>
                      <td className="px-4 py-2 text-sm tabular-nums">{num(w.start_units)} → {num(w.end_units)}</td>
                      <td className="px-4 py-2 text-xs">{Object.entries(w.stockout_hours).map(([c, h]) => `${CATEGORY_LABELS[c] ?? c} at h${h}`).join(', ') || '—'}</td>
                      <td className="px-4 py-2 text-sm tabular-nums">{w.road_vehicles}</td>
                      <td className="px-4 py-2 text-sm tabular-nums">{w.peak_utilisation_pct == null ? '—' : w.peak_utilisation_pct >= 999 ? 'No vehicles' : `${w.peak_utilisation_pct}%`}</td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <details className="rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
                <summary className="flex cursor-pointer items-center gap-2 font-medium text-slate-800"><Info size={15} /> Model assumptions</summary>
                <ul className="mt-3 list-disc space-y-1 pl-5 text-slate-600">{result.assumption_notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </details>
            </>
          )}
        </div>
      </div>

      <Card title="Saved scenarios" icon={<FolderOpen size={16} />}>
        {saved.error && !saved.data && <ErrorState error={saved.error} onRetry={saved.refetch} compact />}
        <Table head={['Name', 'Saved', 'Risk (baseline → scenario)', 'First stockout', 'Peak unsheltered', '']} empty={saved.data && saved.data.scenarios.length === 0 && <EmptyState title="No saved scenarios yet" message="Run a simulation and press Save to keep it for later review." />}>
          {saved.data?.scenarios.map((s) => (
            <tr key={s.id}>
              <td className="px-4 py-2 text-sm"><p className="font-medium text-slate-800">{s.name}</p>{s.description && <p className="text-xs text-slate-500">{s.description}</p>}</td>
              <td className="px-4 py-2 text-xs text-slate-500">{dateTime(s.created_at)}<br />{s.created_by_name ?? ''}</td>
              <td className="px-4 py-2 text-sm tabular-nums">{s.summary.baseline.risk_score} → <b>{s.summary.scenario.risk_score}</b></td>
              <td className="px-4 py-2 text-sm">{s.summary.scenario.first_stockout_hour == null ? 'None' : `Hour ${s.summary.scenario.first_stockout_hour}`}</td>
              <td className="px-4 py-2 text-sm tabular-nums">{num(s.summary.scenario.peak_unsheltered)}</td>
              <td className="px-4 py-2 text-right">
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="secondary" onClick={async () => {
                    const full = await api<SavedScenario & { result: ScenarioResult }>(`/api/twin/scenarios/${s.id}`);
                    setParams({ ...DEFAULT_PARAMS, ...full.params });
                    setResult(full.result);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}>Open</Button>
                  {canRun && <Button size="sm" variant="ghost" aria-label={`Delete ${s.name}`} icon={<Trash2 size={14} />} loading={del.pending} onClick={async () => { await del.run(s.id); saved.refetch(); }} />}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      <Modal open={saveOpen} onClose={() => setSaveOpen(false)} title="Save scenario" footer={
        <>
          <Button variant="ghost" onClick={() => setSaveOpen(false)}>Cancel</Button>
          <Button icon={<Save size={15} />} loading={save.pending} disabled={saveName.trim().length < 3} onClick={async () => {
            const r = await save.run({ name: saveName.trim(), description: saveDesc.trim() || null, params });
            if (r) { setSaveOpen(false); setSaveName(''); setSaveDesc(''); saved.refetch(); }
          }}>Save</Button>
        </>
      }>
        <div className="space-y-3">
          <p className="text-sm text-slate-600">The scenario is re-run against the current live state and stored with its results, so it can be reviewed later.</p>
          <Field label="Name" required error={save.error instanceof Error && 'fieldErrors' in save.error ? (save.error as any).fieldErrors.name : undefined}>{(id) => <Input id={id} value={saveName} maxLength={120} onChange={(e) => setSaveName(e.target.value)} placeholder="e.g. Very heavy rain in Chennai" />}</Field>
          <Field label="Notes">{(id) => <Textarea id={id} rows={3} value={saveDesc} maxLength={1000} onChange={(e) => setSaveDesc(e.target.value)} />}</Field>
          {save.error && <ErrorState error={save.error} compact />}
        </div>
      </Modal>
    </div>
  );
}

function CheckList({ title, items, selected, onToggle, disabled }: { title: string; items: { id: string; label: string }[]; selected: string[]; onToggle: (id: string) => void; disabled?: boolean }) {
  return (
    <details className="rounded-xl border border-slate-200 px-3 py-2" open={selected.length > 0}>
      <summary className="cursor-pointer text-xs font-medium text-slate-600">{title}{selected.length > 0 && <Badge tone="red" className="ml-2">{selected.length}</Badge>}</summary>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
        {items.map((it) => (
          <li key={it.id}>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={selected.includes(it.id)} disabled={disabled} onChange={() => onToggle(it.id)} className="accent-red-600" />
              {it.label}
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
}
