import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Circle, LayerGroup, LayersControl, Marker, Popup, Tooltip as LTooltip } from 'react-leaflet';
import {
  Activity, AlertTriangle, Ambulance, CloudRain, Flame, Hospital, Map as MapIcon, Mountain, Package, Plane, Plus, Ship, Sun, Tent, Truck, Warehouse, Waves, Wind, House, Layers,
} from 'lucide-react';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { COLORS, dateTime, num, severityColor, STATUS_LABELS, timeAgo, titleCase } from '../lib/format';
import { Badge, Button, Card, DemoBadge, ErrorState, LastUpdated, Loading, PageHeader, StaleBanner, severityTone } from '../components/ui';
import { BaseMap, FlyTo, InvalidateSize, LocateMe, LocationSearch, pinIcon } from '../components/map/mapKit';
import { DisasterFormModal } from '../components/forms';

const TYPE_ICON: Record<string, ReactNode> = {
  flood: <Waves size={15} />, cyclone: <Wind size={15} />, earthquake: <Activity size={15} />, fire: <Flame size={15} />,
  landslide: <Mountain size={15} />, drought: <Sun size={15} />, tsunami: <Waves size={15} />, heatwave: <Sun size={15} />, other: <AlertTriangle size={15} />,
};
const FACILITY: Record<string, { icon: ReactNode; color: string; label: string }> = {
  hospital: { icon: <Hospital size={14} />, color: '#db2777', label: 'Hospital' },
  relief_camp: { icon: <Tent size={14} />, color: '#0d9488', label: 'Relief camp' },
  shelter: { icon: <House size={14} />, color: '#7c3aed', label: 'Emergency shelter' },
  distribution_centre: { icon: <Package size={14} />, color: '#0369a1', label: 'Distribution centre' },
};
const VEHICLE_ICON: Record<string, ReactNode> = { truck: <Truck size={14} />, van: <Truck size={14} />, boat: <Ship size={14} />, ambulance: <Ambulance size={14} />, helicopter: <Plane size={14} />, other: <Truck size={14} /> };
const RISK_COLOR: Record<string, string> = { low: COLORS.low, moderate: COLORS.moderate, high: COLORS.high, critical: COLORS.critical };

interface Layers {
  disasters: any[]; locations: any[]; facilities: any[]; warehouses: any[]; vehicles: any[]; deliveries: any[]; weather: any[]; generatedAt: string;
}

export default function MapPage() {
  const { can, user } = useAuth();
  const isStaff = user?.role !== 'public';
  const q = useApiQuery<Layers>('/api/map/layers', { live: ['disaster', 'vehicle', 'allocation', 'facility', 'weather', 'resource'] });
  const { subscribe } = useRealtime();
  const [livePos, setLivePos] = useState<Record<string, { lat: number; lng: number; source: string; recorded_at: string }>>({});
  const [params] = useSearchParams();
  const [fly, setFly] = useState<{ lat: number; lng: number; zoom?: number; key: string } | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Instant marker movement on GPS events (before the debounced refetch).
  useEffect(() => subscribe<any>('vehicle:location', (p) => setLivePos((m) => ({ ...m, [p.vehicle_id]: { lat: p.lat, lng: p.lng, source: p.source, recorded_at: p.recorded_at } }))), [subscribe]);

  const focusId = params.get('focus');
  useEffect(() => {
    if (!focusId || !q.data) return;
    const d = q.data.disasters.find((x) => x.id === focusId);
    if (d) setFly({ lat: d.lat, lng: d.lng, zoom: 11, key: focusId });
  }, [focusId, q.data]);

  const searchable = useMemo(() => {
    if (!q.data) return [];
    return [
      ...q.data.disasters.map((d) => ({ label: d.title, lat: d.lat, lng: d.lng })),
      ...q.data.locations.map((l) => ({ label: `${l.name} (${l.disaster_title})`, lat: l.lat, lng: l.lng })),
      ...q.data.facilities.map((f) => ({ label: f.name, lat: f.lat, lng: f.lng })),
      ...q.data.warehouses.map((w) => ({ label: w.name, lat: w.lat, lng: w.lng })),
      ...q.data.vehicles.filter((v) => v.last_lat != null).map((v) => ({ label: `Vehicle ${v.registration}`, lat: v.last_lat, lng: v.last_lng })),
    ];
  }, [q.data]);

  const d = q.data;
  const shelters = d?.facilities.filter((f) => f.facility_type !== 'distribution_centre') ?? [];
  const centres = d?.facilities.filter((f) => f.facility_type === 'distribution_centre') ?? [];
  const activeDeliveries = d?.deliveries.filter((a) => !['confirmed'].includes(a.status)) ?? [];

  return (
    <div>
      <PageHeader
        title="Live GIS Map"
        subtitle="Incidents, affected areas, facilities, relief vehicles and weather risk on OpenStreetMap"
        icon={<MapIcon size={22} />}
        actions={
          <>
            <LastUpdated at={q.lastUpdated} live />
            {(can('createDisaster') || user?.role === 'public') && (
              <Button icon={<Plus size={15} />} onClick={() => setShowForm(true)}>{can('createDisaster') ? 'Add incident' : 'Report incident'}</Button>
            )}
          </>
        }
      />
      {q.stale && <StaleBanner lastUpdated={q.lastUpdated} error={q.error} onRetry={q.refetch} />}
      {!d && q.error && <ErrorState error={q.error} onRetry={q.refetch} />}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_320px]">
        <div className="relative h-[70vh] min-h-[460px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          {!d && !q.error && <Loading label="Loading map layers…" className="h-full" />}
          {d && (
            <BaseMap>
              <InvalidateSize />
              <FlyTo target={fly} />
              <LayersControl position="topright">
                <LayersControl.Overlay checked name="1. Disaster locations">
                  <LayerGroup>
                    {d.disasters.map((x) => (
                      <Marker key={x.id} position={[x.lat, x.lng]} icon={pinIcon(TYPE_ICON[x.disaster_type] ?? TYPE_ICON.other, x.status === 'reported' ? '#94a3b8' : severityColor(x.severity), { size: 34, pulse: x.severity === 'critical' && x.status === 'active', demo: x.is_demo })}>
                        <Popup>
                          <div className="space-y-1">
                            <p className="font-semibold text-slate-900">{x.title}</p>
                            <div className="flex flex-wrap gap-1"><Badge tone={severityTone(x.severity)}>{titleCase(x.severity)}</Badge><Badge>{titleCase(x.status)}</Badge>{x.is_demo && <DemoBadge />}</div>
                            <p className="text-xs text-slate-600">{titleCase(x.disaster_type)} · {x.region}</p>
                            <p className="text-xs">Affected: <b>{num(x.affected_people)}</b> · Rescued: <b>{num(x.people_rescued)}</b></p>
                            <p className="text-xs text-slate-500">Started {dateTime(x.started_at)} · {x.code}</p>
                            {x.status === 'reported' && <p className="text-xs font-medium text-amber-700">Unverified public report</p>}
                            <Link to={`/weather?lat=${x.lat}&lng=${x.lng}&label=${encodeURIComponent(x.title)}`} className="text-xs font-medium text-blue-700">Weather & risk →</Link>
                          </div>
                        </Popup>
                      </Marker>
                    ))}
                  </LayerGroup>
                </LayersControl.Overlay>

                <LayersControl.Overlay checked name="2. Affected population">
                  <LayerGroup>
                    {d.locations.filter((l) => l.affected_population > 0).map((l) => (
                      <Circle key={`pop-${l.id}`} center={[l.lat, l.lng]} radius={Math.max(400, Math.sqrt(l.affected_population) * 35)} pathOptions={{ color: '#1d4ed8', weight: 1, fillColor: '#3b82f6', fillOpacity: 0.18 }}>
                        <LTooltip direction="top">{l.name}: {num(l.affected_population)} affected</LTooltip>
                      </Circle>
                    ))}
                  </LayerGroup>
                </LayersControl.Overlay>

                <LayersControl.Overlay checked name="3. Damage severity zones">
                  <LayerGroup>
                    {d.locations.filter((l) => l.radius_m).map((l) => (
                      <Circle key={`zone-${l.id}`} center={[l.lat, l.lng]} radius={l.radius_m} pathOptions={{ color: severityColor(l.damage_severity), weight: 2, dashArray: '6 4', fillOpacity: 0.12 }}>
                        <Popup>
                          <p className="font-semibold">{l.name}</p>
                          <p className="text-xs">{titleCase(l.zone_type ?? l.location_type)} · {l.disaster_title}</p>
                          <p className="text-xs">Damage: <b>{titleCase(l.damage_severity)}</b> · Affected: <b>{num(l.affected_population)}</b></p>
                        </Popup>
                      </Circle>
                    ))}
                  </LayerGroup>
                </LayersControl.Overlay>

                <LayersControl.Overlay checked name="4. Relief distribution centres">
                  <LayerGroup>
                    {d.warehouses.map((w) => (
                      <Marker key={w.id} position={[w.lat, w.lng]} icon={pinIcon(<Warehouse size={14} />, COLORS.navy, { square: true })}>
                        <Popup>
                          <p className="font-semibold">{w.name}</p>
                          <p className="text-xs text-slate-600">Warehouse {w.code} · {w.address}</p>
                          <p className="text-xs">Stock: <b>{num(w.stock_units)}</b> units{w.low_stock_items > 0 && <span className="text-orange-600"> · {w.low_stock_items} low-stock lines</span>}</p>
                        </Popup>
                      </Marker>
                    ))}
                    {centres.map((f) => <FacilityMarker key={f.id} f={f} />)}
                    {activeDeliveries.map((a) => (
                      <Marker key={`dst-${a.id}`} position={[a.dest_lat, a.dest_lng]} icon={pinIcon(<Package size={12} />, a.status === 'arrived' || a.status === 'distributed' ? COLORS.high : COLORS.info, { size: 24 })}>
                        <Popup>
                          <p className="font-semibold">Delivery destination</p>
                          <p className="text-xs">{a.destination_name}</p>
                          <p className="text-xs">{num(a.quantity)} {a.unit} of {a.resource_name}</p>
                          <p className="text-xs">Status: <b>{STATUS_LABELS[a.status]}</b> ({a.code})</p>
                          {can('viewTracking') && <Link to={`/tracking?id=${a.id}`} className="text-xs font-medium text-blue-700">Track journey →</Link>}
                        </Popup>
                      </Marker>
                    ))}
                  </LayerGroup>
                </LayersControl.Overlay>

                <LayersControl.Overlay checked name="5. Emergency shelters & hospitals">
                  <LayerGroup>{shelters.map((f) => <FacilityMarker key={f.id} f={f} />)}</LayerGroup>
                </LayersControl.Overlay>

                {isStaff && (
                  <LayersControl.Overlay checked name="6. Relief vehicle tracking">
                    <LayerGroup>
                      {d.vehicles.map((v) => {
                        const live = livePos[v.id];
                        const lat = live?.lat ?? v.last_lat;
                        const lng = live?.lng ?? v.last_lng;
                        if (lat == null || lng == null) return null;
                        const source = live?.source ?? v.last_source;
                        const seen = live?.recorded_at ?? v.last_seen_at;
                        return (
                          <Marker key={v.id} position={[lat, lng]} icon={pinIcon(VEHICLE_ICON[v.vehicle_type] ?? VEHICLE_ICON.other, v.status === 'on_mission' ? '#2563eb' : '#475569', { size: 28, demo: source === 'demo', pulse: !!live && source === 'device_gps' })}>
                            <LTooltip direction="right" offset={[14, 0]} className="map-label" permanent={v.status === 'on_mission'}>{v.registration}</LTooltip>
                            <Popup>
                              <p className="font-semibold">{v.registration}</p>
                              <p className="text-xs">{titleCase(v.vehicle_type)} · {v.team_name ?? 'No team'} · {titleCase(v.status)}</p>
                              <p className="text-xs">Last position {timeAgo(seen)} · source: <b>{source === 'device_gps' ? 'Device GPS' : source === 'manual' ? 'Manual entry' : 'Demonstration data'}</b></p>
                              {source === 'demo' && <p className="text-xs font-medium text-violet-700">Simulated position, not live tracking.</p>}
                              {v.active_allocation_id && can('viewTracking') && <Link to={`/tracking?id=${v.active_allocation_id}`} className="text-xs font-medium text-blue-700">Open journey →</Link>}
                            </Popup>
                          </Marker>
                        );
                      })}
                    </LayerGroup>
                  </LayersControl.Overlay>
                )}

                <LayersControl.Overlay checked name="7. Weather & risk (experimental)">
                  <LayerGroup>
                    {d.weather.map((w) => (
                      <Circle key={w.id} center={[w.lat, w.lng]} radius={12000} pathOptions={{ color: RISK_COLOR[w.risk_level] ?? COLORS.slate, weight: 1, fillOpacity: 0.1 }}>
                        <Popup>
                          <p className="font-semibold"><CloudRain size={13} className="mr-1 inline" />{w.label ?? 'Forecast point'}</p>
                          {w.current && <p className="text-xs">Now: <b>{w.current.temperature_2m}°C</b>, {w.current.description}, rain {w.current.precipitation} mm, wind {w.current.wind_speed_10m} km/h</p>}
                          <p className="text-xs">Risk estimate: <b className="capitalize">{w.risk_level}</b> (experimental, not an official warning)</p>
                          <p className="text-[11px] text-slate-500">Open-Meteo forecast fetched {dateTime(w.fetched_at)}</p>
                        </Popup>
                      </Circle>
                    ))}
                  </LayerGroup>
                </LayersControl.Overlay>
              </LayersControl>
              <div className="leaflet-top leaflet-left" style={{ pointerEvents: 'auto' }}>
                <div className="leaflet-control flex items-start gap-2" style={{ margin: 12 }}>
                  <LocationSearch local={searchable} onSelect={(h) => setFly({ lat: h.lat, lng: h.lng, zoom: 13, key: `${h.lat},${h.lng},${Date.now()}` })} />
                  <LocateMe onLocated={(lat, lng) => setFly({ lat, lng, zoom: 13, key: `me-${Date.now()}` })} />
                </div>
              </div>
            </BaseMap>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Incidents" subtitle="Click to zoom" bodyClassName="p-0 sm:p-0">
            <ul className="max-h-[38vh] divide-y divide-slate-100 overflow-y-auto">
              {d?.disasters.map((x) => (
                <li key={x.id}>
                  <button className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50" onClick={() => setFly({ lat: x.lat, lng: x.lng, zoom: 11, key: `${x.id}-${Date.now()}` })}>
                    <span className="rounded-lg p-1.5 text-white" style={{ background: x.status === 'reported' ? '#94a3b8' : severityColor(x.severity) }}>{TYPE_ICON[x.disaster_type]}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-slate-800">{x.title}</span>
                      <span className="block truncate text-xs text-slate-500">{x.region} · {num(x.affected_people)} affected</span>
                    </span>
                    {x.status === 'reported' && <Badge tone="orange">Unverified</Badge>}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Legend" icon={<Layers size={15} />}>
            <ul className="space-y-1.5 text-xs text-slate-600">
              {[['critical', 'Critical'], ['high', 'High'], ['moderate', 'Moderate'], ['low', 'Low']].map(([k, l]) => (
                <li key={k} className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: severityColor(k) }} /> {l} severity / risk</li>
              ))}
              <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full bg-slate-400" /> Unverified public report</li>
              {Object.values(FACILITY).map((f) => <li key={f.label} className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: f.color }} /> {f.label}</li>)}
              {isStaff && <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm" style={{ background: COLORS.navy }} /> Warehouse</li>}
              {isStaff && <li className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-dashed border-slate-500" /> Dashed border = demonstration position</li>}
            </ul>
            <p className="mt-3 text-[11px] text-slate-500">Weather risk circles are experimental estimates from Open-Meteo forecasts, not official warnings.</p>
          </Card>
        </div>
      </div>
      <DisasterFormModal open={showForm} onClose={() => setShowForm(false)} onSaved={() => q.refetch()} mode={can('createDisaster') ? 'official' : 'public'} />
    </div>
  );
}

function FacilityMarker({ f }: { f: any }) {
  const meta = FACILITY[f.facility_type];
  return (
    <Marker position={[f.lat, f.lng]} icon={pinIcon(meta.icon, meta.color, { size: 26, demo: f.is_demo })}>
      <Popup>
        <p className="font-semibold">{f.name}</p>
        <p className="text-xs">{meta.label} · {titleCase(f.status)}</p>
        {f.capacity != null && <p className="text-xs">Occupancy: <b>{num(f.occupancy)}</b> / {num(f.capacity)}</p>}
        {f.contact_phone && <p className="text-xs">Phone: {f.contact_phone}</p>}
      </Popup>
    </Marker>
  );
}
