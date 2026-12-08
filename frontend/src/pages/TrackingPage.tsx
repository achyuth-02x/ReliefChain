import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Marker, Polyline, Popup, CircleMarker, Tooltip as LTooltip } from 'react-leaflet';
import {
  Truck, Warehouse, MapPin, Navigation, CheckCircle2, Clock, PackageCheck, Users, Radio, Play, KeyRound, Camera, XCircle, Link2, AlertTriangle, FlaskConical, Smartphone, Square, Copy, Check,
} from 'lucide-react';
import { api, errorMessage, fetchImageUrl } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { COLORS, dateTime, EVENT_LABELS, km, num, shortHash, STATUS_LABELS, timeAgo, titleCase } from '../lib/format';
import type { Allocation, Vehicle } from '../lib/types';
import { Alert, Badge, Button, Card, DemoBadge, EmptyState, ErrorState, Field, Input, KeyValue, Loading, Modal, PageHeader, ProgressBar, Select, StaleBanner, Tabs, Textarea, cx, statusTone } from '../components/ui';
import { BaseMap, FitBounds, InvalidateSize, pinIcon } from '../components/map/mapKit';

interface Journey {
  allocation: Allocation & Record<string, any>;
  plannedRoute: { type: 'LineString'; coordinates: number[][] } | null;
  track: { id: number; lat: number; lng: number; accuracy_m: number | null; speed_kmh: number | null; source: string; recorded_at: string }[];
  current: { lat: number; lng: number; source: string; recorded_at: string } | null;
  journey: { totalRouteKm: number; travelledKm: number; remainingKm: number; progressPct: number; averageSpeedKmh: number | null; etaMinutes: number | null; etaAt: string | null; etaBasis: string } | null;
  dataSources: { sources: string[]; containsDemoData: boolean; hasLiveGps: boolean; message: string };
  timeline: { id: string; event_type: string; note: string | null; created_at: string; actor_name: string | null; actor_role: string | null }[];
  confirmation: { confirmation_code: string; method: string; quantity_received: number; has_discrepancy: boolean; photo_path: string | null; photo_sha256: string | null; recipient_label: string | null; notes: string | null; confirmed_at: string; confirmed_by_name: string | null } | null;
  verification: { receivedByAffectedPeople: boolean; status: 'confirmed' | 'pending_verification' | 'not_delivered_yet' };
  blockchain: { id: string; tx_label: string; event_type: string; chain_status: string; tx_hash: string | null; data_hash: string; block_number: number | null; created_at: string }[];
}

const STEPS = [
  { key: 'warehouse', label: 'Warehouse', status: ['allocated'] },
  { key: 'dispatched', label: 'Dispatched', status: ['dispatched'] },
  { key: 'in_transit', label: 'In Transit', status: ['in_transit'] },
  { key: 'arrived', label: 'Destination Reached', status: ['arrived'] },
  { key: 'distributed', label: 'Distributed to Victims', status: ['distributed'] },
  { key: 'confirmed', label: 'Delivery Confirmed', status: ['confirmed'] },
];
const ORDER = ['allocated', 'dispatched', 'in_transit', 'arrived', 'distributed', 'confirmed'];

export default function TrackingPage() {
  const { user, can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'active' | 'ready' | 'done' | 'all'>('active');
  const list = useApiQuery<{ allocations: Allocation[] }>('/api/allocations', { live: ['allocation', 'vehicle'] });
  const all = list.data?.allocations ?? [];
  const filtered = all.filter((a) =>
    filter === 'active' ? ['dispatched', 'in_transit', 'arrived', 'distributed'].includes(a.status)
      : filter === 'ready' ? a.status === 'allocated'
        : filter === 'done' ? ['confirmed', 'cancelled'].includes(a.status) : true);

  const code = params.get('code');
  const selectedId = params.get('id') ?? (code ? all.find((a) => a.code === code)?.id : undefined) ?? filtered[0]?.id ?? null;

  return (
    <div>
      <PageHeader title="Live Relief Resource Tracking" subtitle="Journey from warehouse to the people who receive it, with GPS and recipient confirmation" icon={<Truck size={22} />} />
      {list.stale && <StaleBanner lastUpdated={list.lastUpdated} error={list.error} onRetry={list.refetch} />}
      {user?.role === 'relief_team' && <DriverMode />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[340px_1fr]">
        <Card title="Deliveries" bodyClassName="p-0 sm:p-0">
          <div className="border-b border-slate-100 p-3"><Tabs value={filter} onChange={setFilter} tabs={[{ value: 'active', label: 'Active' }, { value: 'ready', label: 'Ready' }, { value: 'done', label: 'Done' }, { value: 'all', label: 'All' }]} /></div>
          {!list.data && list.error && <div className="p-3"><ErrorState error={list.error} onRetry={list.refetch} compact /></div>}
          {!list.data && !list.error && <Loading />}
          {list.data && filtered.length === 0 && <EmptyState title="No deliveries here" message={filter === 'active' ? 'Nothing is on the road right now.' : undefined} />}
          <ul className="max-h-[70vh] divide-y divide-slate-100 overflow-y-auto">
            {filtered.map((a) => (
              <li key={a.id}>
                <button onClick={() => setParams({ id: a.id })} className={cx('w-full px-4 py-3 text-left transition hover:bg-slate-50', selectedId === a.id && 'bg-blue-50/70 ring-1 ring-inset ring-blue-200')}>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-700">{a.code}</span>
                    <Badge tone={a.status === 'allocated' && a.approval_status === 'pending' ? 'orange' : statusTone(a.status)} className="ml-auto">{a.status === 'allocated' ? (a.approval_status === 'pending' ? 'Awaiting approval' : 'Ready to dispatch') : STATUS_LABELS[a.status]}</Badge>
                  </div>
                  <p className="mt-1 truncate text-sm font-medium text-slate-800">{num(a.quantity)} {a.unit} · {a.resource_name}</p>
                  <p className="truncate text-xs text-slate-500">→ {a.destination_name}</p>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                    {a.vehicle_registration && <span className="font-mono">{a.vehicle_registration}</span>}
                    {(a.status === 'arrived' || a.status === 'distributed') && <span className="font-medium text-orange-600">Pending verification</span>}
                    <DemoBadge show={a.is_demo} label="Demo" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Card>
        {selectedId ? <JourneyView id={selectedId} onChanged={() => list.refetch()} canDemo={can('manageSettings')} /> : <Card><EmptyState icon={<Truck size={22} />} title="Select a delivery" message="Choose a delivery on the left to see its journey." /></Card>}
      </div>
    </div>
  );
}

function JourneyView({ id, onChanged, canDemo }: { id: string; onChanged: () => void; canDemo: boolean }) {
  const { can } = useAuth();
  const q = useApiQuery<Journey>(`/api/allocations/${id}`, { live: ['allocation', 'blockchain'] });
  const { subscribe } = useRealtime();
  const [liveTrack, setLiveTrack] = useState<Journey['track']>([]);
  const [modal, setModal] = useState<null | 'dispatch' | 'distribute' | 'confirm' | 'cancel' | 'code'>(null);
  const [recipientCode, setRecipientCode] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => { setLiveTrack([]); setError(null); setRecipientCode(null); }, [id]);
  useEffect(() => subscribe<any>('vehicle:location', (p) => {
    if (p.allocation_id !== id) return;
    setLiveTrack((t) => [...t, { id: p.id, lat: p.lat, lng: p.lng, accuracy_m: p.accuracy_m, speed_kmh: p.speed_kmh, source: p.source, recorded_at: p.recorded_at }]);
  }), [subscribe, id]);
  useEffect(() => { if (q.data) setLiveTrack([]); }, [q.data]);

  const photo = q.data?.confirmation?.photo_path;
  useEffect(() => {
    if (!photo) { setPhotoUrl(null); return; }
    let url: string | null = null;
    fetchImageUrl(photo).then((u) => { url = u; setPhotoUrl(u); }).catch(() => setPhotoUrl(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [photo]);

  const d = q.data;
  const track = useMemo(() => {
    const base = d?.track ?? [];
    const seen = new Set(base.map((p) => p.id));
    return [...base, ...liveTrack.filter((p) => !seen.has(p.id))];
  }, [d, liveTrack]);

  if (!d) return <Card>{q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : <Loading label="Loading journey…" />}</Card>;
  const a = d.allocation;
  const current = track[track.length - 1] ?? null;
  const statusIdx = ORDER.indexOf(a.status);
  const wh: [number, number] = [a.warehouse_lat, a.warehouse_lng];
  const dest: [number, number] = [a.dest_lat, a.dest_lng];
  const planned = (d.plannedRoute?.coordinates ?? []).map(([lng, lat]) => [lat, lng] as [number, number]);
  const demoPts = track.filter((p) => p.source === 'demo');
  const realPts = track.filter((p) => p.source !== 'demo');

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key); setError(null);
    try { await fn(); await q.refetch(); onChanged(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };
  const timeFor = (step: string) => {
    if (step === 'warehouse') return a.created_at;
    if (step === 'in_transit') return d.timeline.find((e) => e.event_type === 'in_transit')?.created_at ?? null;
    return (a as any)[`${step}_at`] ?? null;
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-lg font-bold text-slate-900">{a.code}</h2>
              <Badge tone={statusTone(a.status)}>{a.status === 'allocated' ? (a.approval_status === 'pending' ? 'Awaiting approval' : 'Ready to dispatch') : STATUS_LABELS[a.status]}</Badge>
              <DemoBadge show={a.is_demo} />
            </div>
            <p className="mt-1 text-sm text-slate-700"><b>{num(a.quantity)} {a.unit}</b> of {a.resource_name} · {a.disaster_title ?? 'No incident linked'}</p>
            <p className="text-xs text-slate-500">{a.warehouse_name} → {a.destination_name} · {a.vehicle_registration ? `Vehicle ${a.vehicle_registration}` : 'No vehicle'} · {a.team_name ?? 'No team'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {a.status === 'allocated' && a.approval_status === 'approved' && can('dispatch') && <Button icon={<Truck size={15} />} onClick={() => setModal('dispatch')}>Dispatch</Button>}
            {a.status === 'allocated' && a.approval_status === 'pending' && can('approveAllocation') && <Button variant="success" loading={busy === 'approve'} onClick={() => run('approve', () => api(`/api/allocations/${a.id}/approve`, { method: 'POST' }))}>Approve</Button>}
            {['dispatched', 'in_transit'].includes(a.status) && can('updateDelivery') && <Button icon={<MapPin size={15} />} loading={busy === 'arrive'} onClick={() => run('arrive', () => api(`/api/allocations/${a.id}/status`, { body: { status: 'arrived', lat: current?.lat ?? null, lng: current?.lng ?? null } }))}>Mark arrived</Button>}
            {a.status === 'arrived' && can('updateDelivery') && <Button icon={<Users size={15} />} onClick={() => setModal('distribute')}>Record distribution</Button>}
            {a.status === 'distributed' && can('confirmDelivery') && <Button variant="success" icon={<PackageCheck size={15} />} onClick={() => setModal('confirm')}>Confirm receipt</Button>}
            {['dispatched', 'in_transit', 'arrived', 'distributed'].includes(a.status) && can('approveAllocation') && <Button variant="secondary" icon={<KeyRound size={15} />} loading={busy === 'code'} onClick={() => run('code', async () => { const r = await api<{ recipientCode: string }>(`/api/allocations/${a.id}/recipient-code`, { method: 'POST' }); setRecipientCode(r.recipientCode); setModal('code'); })}>New recipient code</Button>}
            {['dispatched', 'in_transit'].includes(a.status) && canDemo && <Button variant="secondary" icon={<Play size={15} />} title="Inserts simulated GPS points marked as demo data" loading={busy === 'demo'} onClick={() => run('demo', () => api(`/api/allocations/${a.id}/demo-replay`, { method: 'POST' }))}>Demo GPS replay</Button>}
            {['allocated', 'dispatched', 'in_transit'].includes(a.status) && can('createAllocation') && <Button variant="ghost" icon={<XCircle size={15} />} onClick={() => setModal('cancel')}>Cancel</Button>}
          </div>
        </div>
        {error && <Alert tone="error" className="mt-3">{error}</Alert>}

        {/* Update timeline */}
        <ol className="mt-5 grid grid-cols-2 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
          {STEPS.map((s, i) => {
            const done = a.status !== 'cancelled' && statusIdx >= i;
            const isCurrent = a.status !== 'cancelled' && statusIdx === i;
            const t = done ? timeFor(s.key) : null;
            return (
              <li key={s.key} className="relative flex flex-col items-center text-center">
                {i > 0 && <span className={cx('absolute right-1/2 top-4 hidden h-0.5 w-full -translate-y-1/2 lg:block', done ? 'bg-emerald-500' : 'bg-slate-200')} />}
                <span className={cx('relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs font-bold', done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300 bg-white text-slate-400', isCurrent && 'ring-4 ring-emerald-500/20')}>
                  {done ? <Check size={15} /> : i + 1}
                </span>
                <span className={cx('mt-1.5 text-xs font-medium', done ? 'text-slate-800' : 'text-slate-400')}>{s.label}</span>
                <span className="text-[11px] text-slate-400">{t ? dateTime(t) : ''}</span>
              </li>
            );
          })}
        </ol>
        {a.status === 'cancelled' && <Alert tone="error" className="mt-3">This delivery was cancelled. Stock was returned to the warehouse.</Alert>}
      </Card>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[1fr_360px]">
        <Card bodyClassName="p-0 sm:p-0" className="overflow-hidden">
          <div className={cx('flex items-center gap-2 px-4 py-2 text-xs font-medium', d.dataSources.containsDemoData ? 'bg-violet-100 text-violet-900' : d.dataSources.hasLiveGps ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-50 text-slate-600')}>
            {d.dataSources.containsDemoData ? <FlaskConical size={14} /> : d.dataSources.hasLiveGps ? <Radio size={14} /> : <Navigation size={14} />}
            {d.dataSources.message}
          </div>
          <div className="h-[440px]">
            <BaseMap>
              <InvalidateSize />
              <FitBounds points={[wh, dest, ...track.map((p) => [p.lat, p.lng] as [number, number])]} fitKey={id} maxZoom={14} />
              {planned.length > 1 && (
                <Polyline positions={planned} pathOptions={{ color: '#64748b', weight: 3, dashArray: '8 8', opacity: 0.8 }}>
                  <LTooltip sticky>Planned route ({a.route_source === 'osrm' ? 'road route from OSRM' : 'straight-line estimate'}) · {km(a.planned_distance_km)}</LTooltip>
                </Polyline>
              )}
              {realPts.length > 0 && <Polyline positions={[wh, ...realPts.map((p) => [p.lat, p.lng] as [number, number])]} pathOptions={{ color: COLORS.info, weight: 5 }} />}
              {demoPts.length > 0 && <Polyline positions={[wh, ...track.map((p) => [p.lat, p.lng] as [number, number])]} pathOptions={{ color: '#7c3aed', weight: 4, dashArray: '2 8', lineCap: 'round' }}><LTooltip sticky>Demonstration track (simulated)</LTooltip></Polyline>}
              {track.map((p) => <CircleMarker key={p.id} center={[p.lat, p.lng]} radius={3} pathOptions={{ color: p.source === 'demo' ? '#7c3aed' : COLORS.info, fillOpacity: 1 }}><LTooltip>{dateTime(p.recorded_at)} · {p.source === 'demo' ? 'demo' : p.source === 'device_gps' ? 'GPS' : 'manual'}{p.accuracy_m != null ? ` · ±${Math.round(p.accuracy_m)} m` : ''}</LTooltip></CircleMarker>)}
              <Marker position={wh} icon={pinIcon(<Warehouse size={14} />, COLORS.navy, { square: true })}><Popup><b>Start:</b> {a.warehouse_name}</Popup></Marker>
              <Marker position={dest} icon={pinIcon(<MapPin size={15} />, a.status === 'confirmed' ? COLORS.low : COLORS.critical, { size: 32 })}><Popup><b>Destination:</b> {a.destination_name}</Popup></Marker>
              {current && !['allocated', 'confirmed', 'cancelled'].includes(a.status) && (
                <Marker position={[current.lat, current.lng]} icon={pinIcon(<Truck size={14} />, '#2563eb', { size: 32, demo: current.source === 'demo', pulse: current.source === 'device_gps' })}>
                  <Popup><b>{a.vehicle_registration}</b><br />Last fix {timeAgo(current.recorded_at)} ({current.source === 'demo' ? 'demonstration data' : current.source === 'device_gps' ? 'device GPS' : 'manual entry'})</Popup>
                </Marker>
              )}
            </BaseMap>
          </div>
        </Card>

        <div className="space-y-4">
          <Card title="Journey metrics" subtitle="Distance travelled is calculated from recorded GPS points">
            {d.journey ? (
              <div className="space-y-4">
                <div>
                  <div className="mb-1 flex justify-between text-xs"><span className="font-medium text-slate-700">Delivery progress</span><span className="font-semibold tabular-nums">{d.journey.progressPct}%</span></div>
                  <ProgressBar value={d.journey.progressPct} tone={d.journey.progressPct >= 100 ? 'green' : 'blue'} />
                </div>
                <KeyValue items={[
                  ['Total route distance', km(d.journey.totalRouteKm)],
                  ['Distance travelled', km(d.journey.travelledKm)],
                  ['Remaining distance', km(d.journey.remainingKm)],
                  ['Average speed', d.journey.averageSpeedKmh != null ? `${d.journey.averageSpeedKmh} km/h` : '—'],
                  ['Estimated arrival', d.journey.etaAt ? `${dateTime(d.journey.etaAt)} (~${d.journey.etaMinutes} min)` : 'Unavailable'],
                  ['Last GPS fix', current ? timeAgo(current.recorded_at) : 'None yet'],
                ]} />
                <p className="text-[11px] text-slate-500">{d.journey.etaBasis} Planned distance: {km(a.planned_distance_km)} ({a.route_source === 'osrm' ? 'road route' : 'straight-line estimate'}).</p>
              </div>
            ) : <EmptyState icon={<Clock size={20} />} title="Not dispatched yet" message="Metrics appear once the vehicle leaves the warehouse." />}
          </Card>

          <Card title="Did the affected people receive it?">
            {d.verification.status === 'confirmed' && d.confirmation ? (
              <div className="space-y-3">
                <Alert tone={d.confirmation.has_discrepancy ? 'warning' : 'success'} title={d.confirmation.has_discrepancy ? 'Received, with a quantity discrepancy' : 'Yes, receipt confirmed'}>
                  {num(d.confirmation.quantity_received)} {a.unit} received{a.distributed_quantity != null && ` (${num(a.distributed_quantity)} recorded as distributed)`}.
                </Alert>
                <KeyValue items={[
                  ['Confirmation ID', <span className="font-mono">{d.confirmation.confirmation_code}</span>],
                  ['Confirmed by', d.confirmation.method === 'recipient_code' ? `Recipient (one-time code)${d.confirmation.recipient_label ? ` · ${d.confirmation.recipient_label}` : ''}` : `Relief worker · ${d.confirmation.confirmed_by_name ?? ''}`],
                  ['Confirmation time', dateTime(d.confirmation.confirmed_at)],
                  ['Proof photo', d.confirmation.photo_sha256 ? 'Attached (hash on ledger)' : 'None'],
                ]} />
                {d.confirmation.notes && <p className="text-xs text-slate-600">Note: “{d.confirmation.notes}”</p>}
                {photoUrl && <img src={photoUrl} alt="Proof of delivery" className="max-h-48 w-full rounded-lg object-cover" />}
              </div>
            ) : d.verification.status === 'pending_verification' ? (
              <Alert tone="warning" title="Pending verification">
                The vehicle has reached the destination, but receipt by affected people has not been confirmed yet. {a.status === 'distributed' ? 'Distribution is recorded; awaiting confirmation.' : 'Distribution has not been recorded.'}
                <span className="mt-1 block text-xs">The camp coordinator can confirm at <Link to="/confirm-delivery" className="underline">/confirm-delivery</Link> with code <b className="font-mono">{a.code}</b> and the one-time code.</span>
              </Alert>
            ) : <p className="text-sm text-slate-500">Not delivered yet. A delivery is only marked as received after a recipient or authorised relief worker confirms it.</p>}
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Event log" bodyClassName="p-0 sm:p-0">
          <ol className="divide-y divide-slate-100">
            {d.timeline.map((e) => (
              <li key={e.id} className="flex gap-3 px-4 py-2.5 sm:px-5">
                <Badge tone={e.event_type === 'delayed' ? 'orange' : e.event_type === 'confirmed' ? 'green' : e.event_type === 'cancelled' || e.event_type === 'rejected' ? 'red' : 'slate'} className="mt-0.5 h-fit">{titleCase(e.event_type)}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-slate-700">{e.note}</p>
                  <p className="text-[11px] text-slate-400">{dateTime(e.created_at)} · {e.actor_name ? `${e.actor_name} (${titleCase(e.actor_role)})` : 'System'}</p>
                </div>
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Blockchain audit records" icon={<Link2 size={15} />} actions={<Link to={`/blockchain?allocation=${a.id}`} className="text-xs font-medium text-blue-700 hover:underline">Explorer</Link>} bodyClassName="p-0 sm:p-0">
          {d.blockchain.length === 0 ? <EmptyState title="No ledger records yet" message="Records are written when the allocation is approved." /> : (
            <ol className="divide-y divide-slate-100">
              {d.blockchain.map((t) => (
                <li key={t.id} className="px-4 py-2.5 sm:px-5">
                  <div className="flex items-center gap-2"><span className="font-mono text-xs font-semibold">{t.tx_label}</span><span className="text-xs text-slate-600">{EVENT_LABELS[t.event_type]}</span><Badge tone={statusTone(t.chain_status)} className="ml-auto">{t.chain_status === 'confirmed' ? `Block ${t.block_number}` : titleCase(t.chain_status)}</Badge></div>
                  <p className="truncate font-mono text-[11px] text-slate-400">{t.tx_hash ? `tx ${shortHash(t.tx_hash, 14)}` : `hash ${shortHash(t.data_hash, 14)}`}</p>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>

      <DispatchModal open={modal === 'dispatch'} a={a} onClose={() => setModal(null)} onDone={(code) => { setRecipientCode(code); setModal('code'); void q.refetch(); onChanged(); }} />
      <RecipientCodeModal open={modal === 'code'} code={recipientCode} allocationCode={a.code} onClose={() => setModal(null)} />
      <DistributeModal open={modal === 'distribute'} a={a} onClose={() => setModal(null)} onDone={() => { setModal(null); void q.refetch(); onChanged(); }} />
      <ConfirmModal open={modal === 'confirm'} a={a} onClose={() => setModal(null)} onDone={() => { setModal(null); void q.refetch(); onChanged(); }} />
      <CancelModal open={modal === 'cancel'} a={a} onClose={() => setModal(null)} onDone={() => { setModal(null); void q.refetch(); onChanged(); }} />
    </div>
  );
}

function DispatchModal({ open, a, onClose, onDone }: { open: boolean; a: Allocation; onClose: () => void; onDone: (code: string) => void }) {
  const vehicles = useApiQuery<{ vehicles: Vehicle[] }>(open ? '/api/vehicles' : null);
  const [vehicleId, setVehicleId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setVehicleId(a.vehicle_id ?? ''); setError(null); } }, [open, a.vehicle_id]);
  const options = (vehicles.data?.vehicles ?? []).filter((v) => v.status === 'available' || v.id === a.vehicle_id);
  return (
    <Modal open={open} onClose={onClose} title={`Dispatch ${a.code}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button icon={<Truck size={15} />} loading={busy} disabled={!vehicleId} onClick={async () => {
      setBusy(true); setError(null);
      try { const r = await api<{ recipientCode: string }>(`/api/allocations/${a.id}/dispatch`, { body: { vehicle_id: vehicleId } }); onDone(r.recipientCode); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
    }}>Dispatch now</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">{num(a.quantity)} {a.unit} of {a.resource_name} from {a.warehouse_name} to {a.destination_name}.</p>
        <Field label="Vehicle" required>{(id) => <Select id={id} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}><option value="">Choose a vehicle…</option>{options.map((v) => <option key={v.id} value={v.id}>{v.registration} ({titleCase(v.vehicle_type)}{v.team_name ? `, ${v.team_name}` : ''}) {v.status !== 'available' ? `· ${v.status}` : ''}</option>)}</Select>}</Field>
        <Alert tone="info">Dispatching records a blockchain event and generates a one-time recipient code. A delivery can only be dispatched once.</Alert>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function RecipientCodeModal({ open, code, allocationCode, onClose }: { open: boolean; code: string | null; allocationCode: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Modal open={open && !!code} onClose={onClose} title="One-time recipient confirmation code" size="sm" footer={<Button onClick={onClose}>I have shared it securely</Button>}>
      <div className="space-y-3 text-center">
        <p className="text-sm text-slate-600">Share this code <b>only</b> with the receiving camp coordinator (not the driver). They confirm receipt at <b>/confirm-delivery</b> using:</p>
        <p className="font-mono text-sm text-slate-500">Delivery code <b className="text-slate-800">{allocationCode}</b></p>
        <p className="font-mono text-4xl font-bold tracking-[0.3em] text-navy-900">{code}</p>
        <Button variant="secondary" size="sm" icon={copied ? <Check size={13} /> : <Copy size={13} />} onClick={() => { void navigator.clipboard?.writeText(`${allocationCode} / ${code}`); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
        <Alert tone="warning">This code is shown once and stored only as a hash. Five wrong attempts lock it; issue a new code if needed.</Alert>
      </div>
    </Modal>
  );
}

function DistributeModal({ open, a, onClose, onDone }: { open: boolean; a: Allocation; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setQty(String(a.quantity)); setNote(''); setError(null); } }, [open, a.quantity]);
  const n = Number(qty);
  const invalid = !/^\d+$/.test(qty) || n > a.quantity;
  return (
    <Modal open={open} onClose={onClose} title="Record distribution to affected people" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={invalid} loading={busy} onClick={async () => {
      setBusy(true); setError(null);
      try { await api(`/api/allocations/${a.id}/status`, { body: { status: 'distributed', distributed_quantity: n, note: note || null } }); onDone(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
    }}>Record distribution</Button></>}>
      <div className="space-y-3">
        <Field label={`Quantity distributed (${a.unit})`} required error={/^\d+$/.test(qty) && n > a.quantity ? `Cannot exceed ${a.quantity}.` : undefined}>{(id) => <Input id={id} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />}</Field>
        <Field label="Note">{(id) => <Textarea id={id} rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Distributed at camp entrance to 120 families" />}</Field>
        <Alert tone="info">Distribution is recorded on the ledger, but the delivery stays “pending verification” until a recipient or authorised worker confirms receipt.</Alert>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function ConfirmModal({ open, a, onClose, onDone }: { open: boolean; a: Allocation; onClose: () => void; onDone: () => void }) {
  const [qty, setQty] = useState('');
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setQty(String(a.distributed_quantity ?? a.quantity)); setLabel(''); setNotes(''); setPhoto(null); setError(null); } }, [open, a]);
  const n = Number(qty);
  const invalid = !/^\d+$/.test(qty) || n > a.quantity;
  return (
    <Modal open={open} onClose={onClose} title="Confirm receipt (authorised relief worker)" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="success" disabled={invalid} loading={busy} icon={<PackageCheck size={15} />} onClick={async () => {
      setBusy(true); setError(null);
      try {
        const form = new FormData();
        form.append('quantity_received', String(n));
        if (label) form.append('recipient_label', label);
        if (notes) form.append('notes', notes);
        if (photo) form.append('photo', photo);
        await api(`/api/allocations/${a.id}/confirm`, { form, timeoutMs: 60_000 });
        onDone();
      } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
    }}>Confirm delivery</Button></>}>
      <div className="space-y-3">
        <Field label={`Quantity received (${a.unit})`} required hint={a.distributed_quantity != null ? `${a.distributed_quantity} recorded as distributed. A different number is saved as a discrepancy.` : undefined}>{(id) => <Input id={id} inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} />}</Field>
        <Field label="Received by (role, no personal data needed)">{(id) => <Input id={id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Camp coordinator" />}</Field>
        <Field label="Proof-of-delivery photo (optional)" hint="Only its SHA-256 hash goes on the blockchain; the photo stays private on the server.">{(id) => (
          <label htmlFor={id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-600 hover:border-slate-400">
            <Camera size={16} /> {photo ? photo.name : 'Take or choose a photo'}
            <input id={id} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(e) => {
              const f = e.target.files?.[0];
              if (f && f.size > 10 * 1024 * 1024) { setError('Photo must be under 10 MB.'); return; }
              setPhoto(f ?? null);
            }} />
          </label>
        )}</Field>
        <Field label="Notes">{(id) => <Textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function CancelModal({ open, a, onClose, onDone }: { open: boolean; a: Allocation; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setReason(''); setError(null); } }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={`Cancel ${a.code}`} footer={<><Button variant="secondary" onClick={onClose}>Keep delivery</Button><Button variant="danger" disabled={reason.trim().length < 5} loading={busy} onClick={async () => {
      setBusy(true); setError(null);
      try { await api(`/api/allocations/${a.id}/cancel`, { body: { reason: reason.trim() } }); onDone(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
    }}>Cancel delivery</Button></>}>
      <Field label="Reason" required hint="Stock returns to the warehouse and the vehicle is released.">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      {error && <Alert tone="error" className="mt-3">{error}</Alert>}
    </Modal>
  );
}

/** Relief team "driver mode": shares the phone's real GPS position for the team's vehicle. */
function DriverMode() {
  const vehicles = useApiQuery<{ vehicles: Vehicle[] }>('/api/vehicles?mine=true', { live: ['vehicle', 'allocation'] });
  const [vehicleId, setVehicleId] = useState('');
  const [sharing, setSharing] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'success' | 'error' | 'warning'; text: string } | null>(null);
  const [last, setLast] = useState<{ at: Date; accuracy: number; allocation: string | null } | null>(null);
  const [manual, setManual] = useState({ lat: '', lng: '' });
  const watchId = useRef<number | null>(null);
  const lastSent = useRef<{ t: number; lat: number; lng: number } | null>(null);

  const mine = vehicles.data?.vehicles ?? [];
  useEffect(() => { if (!vehicleId && mine.length) setVehicleId((mine.find((v) => v.active_allocation_id) ?? mine[0]).id); }, [mine, vehicleId]);
  useEffect(() => () => { if (watchId.current != null) navigator.geolocation?.clearWatch(watchId.current); }, []);

  const send = async (lat: number, lng: number, accuracy: number | null, speed: number | null, heading: number | null, source: 'device_gps' | 'manual') => {
    const r = await api<{ allocationId: string | null; allocationStatus: string | null }>(`/api/vehicles/${vehicleId}/locations`, {
      body: { lat, lng, accuracy_m: accuracy, speed_kmh: speed != null ? Math.round(speed * 3.6 * 10) / 10 : null, heading, recorded_at: new Date().toISOString(), source },
    });
    setLast({ at: new Date(), accuracy: accuracy ?? 0, allocation: r.allocationId });
    if (r.allocationStatus === 'arrived') setStatus({ tone: 'success', text: 'Arrival detected at the destination. Record the distribution when goods are handed over.' });
  };

  const start = () => {
    if (!window.isSecureContext) { setStatus({ tone: 'error', text: 'Browsers only share GPS on secure pages (https:// or localhost). Open this app over HTTPS on your phone (see README: driver mode).' }); return; }
    if (!navigator.geolocation) { setStatus({ tone: 'error', text: 'This device/browser does not support GPS location.' }); return; }
    setStatus({ tone: 'info', text: 'Waiting for GPS fix…' });
    setSharing(true);
    watchId.current = navigator.geolocation.watchPosition(
      async (p) => {
        const { latitude, longitude, accuracy, speed, heading } = p.coords;
        const prev = lastSent.current;
        const moved = prev ? Math.hypot((latitude - prev.lat) * 111_000, (longitude - prev.lng) * 111_000 * Math.cos((latitude * Math.PI) / 180)) : Infinity;
        if (prev && Date.now() - prev.t < 10_000 && moved < 25) return; // throttle: every 10 s or 25 m
        lastSent.current = { t: Date.now(), lat: latitude, lng: longitude };
        try {
          await send(latitude, longitude, accuracy, speed, heading, 'device_gps');
          setStatus((s) => (s?.tone === 'success' ? s : { tone: 'success', text: 'Sharing live GPS position.' }));
        } catch (err) { setStatus({ tone: 'warning', text: `GPS fix not saved: ${errorMessage(err)} Will retry with the next fix.` }); }
      },
      (err) => {
        setStatus({ tone: 'error', text: err.code === 1 ? 'Location permission was denied. Allow location access in the browser settings.' : err.code === 3 ? 'GPS timed out. Move to open sky and try again.' : 'GPS position unavailable.' });
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
  };
  const stop = () => {
    if (watchId.current != null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setSharing(false);
    setStatus({ tone: 'info', text: 'GPS sharing stopped.' });
  };

  if (vehicles.data && mine.length === 0) return null;
  const selected = mine.find((v) => v.id === vehicleId);
  return (
    <Card title="Driver mode: share vehicle GPS" subtitle="Uses this device's real GPS. Keep the page open while driving." icon={<Smartphone size={15} />} className="mb-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <Field label="Vehicle" className="lg:w-72">{(id) => <Select id={id} value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} disabled={sharing}>{mine.map((v) => <option key={v.id} value={v.id}>{v.registration}{v.active_allocation_code ? ` · on ${v.active_allocation_code}` : ' · no active delivery'}</option>)}</Select>}</Field>
        {sharing ? <Button variant="danger" icon={<Square size={15} />} onClick={stop}>Stop sharing</Button> : <Button icon={<Radio size={15} />} onClick={start} disabled={!vehicleId}>Start sharing GPS</Button>}
        <div className="flex items-end gap-2">
          <Field label="Manual latitude" className="w-32">{(id) => <Input id={id} value={manual.lat} onChange={(e) => setManual((m) => ({ ...m, lat: e.target.value }))} />}</Field>
          <Field label="Manual longitude" className="w-32">{(id) => <Input id={id} value={manual.lng} onChange={(e) => setManual((m) => ({ ...m, lng: e.target.value }))} />}</Field>
          <Button variant="secondary" disabled={!vehicleId || !manual.lat || !manual.lng} onClick={async () => {
            try { await send(Number(manual.lat), Number(manual.lng), null, null, null, 'manual'); setStatus({ tone: 'success', text: 'Manual position saved (labelled as manual entry).' }); } catch (err) { setStatus({ tone: 'error', text: errorMessage(err) }); }
          }}>Send</Button>
        </div>
      </div>
      {selected && !selected.active_allocation_id && <p className="mt-2 flex items-center gap-1 text-xs text-amber-700"><AlertTriangle size={12} /> This vehicle has no active delivery; positions update its location but no journey.</p>}
      {status && <Alert tone={status.tone} className="mt-3">{status.text}</Alert>}
      {last && <p className="mt-2 flex items-center gap-1 text-xs text-slate-500"><CheckCircle2 size={12} className="text-emerald-600" /> Last sent {last.at.toLocaleTimeString()}{last.accuracy ? ` · accuracy ±${Math.round(last.accuracy)} m` : ''}</p>}
    </Card>
  );
}
