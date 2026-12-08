import { useEffect, useMemo, type ReactNode } from 'react';
import L from 'leaflet';
import { Circle, CircleMarker, LayerGroup, LayersControl, Marker, Polyline, Popup, Tooltip as LTooltip, useMap } from 'react-leaflet';
import { Ambulance, Hospital, House, Package, Plane, Ship, Tent, Truck, Warehouse, Ban, MapPin } from 'lucide-react';
import { BaseMap, ClickToPick, FlyTo, InvalidateSize, pinIcon } from '../map/mapKit';
import { COLORS, num, timeAgo, titleCase } from '../../lib/format';
import { ACCESS_STYLE, HEALTH_COLOR, HEALTH_LABEL, type ScenarioResult, type TwinState } from './types';

const FAC_ICON: Record<string, ReactNode> = {
  hospital: <Hospital size={13} />, relief_camp: <Tent size={13} />, shelter: <House size={13} />, distribution_centre: <Package size={13} />,
};
const VEH_ICON: Record<string, ReactNode> = { truck: <Truck size={13} />, van: <Truck size={13} />, boat: <Ship size={13} />, ambulance: <Ambulance size={13} />, helicopter: <Plane size={13} />, other: <Truck size={13} /> };
const FRESH_COLOR = { live: '#2563eb', stale: '#f59e0b', demo: '#7c3aed', no_position: '#94a3b8' } as const;
const PRIORITY_COLOR: Record<string, string> = { P1: COLORS.P1, P2: COLORS.P2, P3: COLORS.P3, P4: COLORS.P4 };

export interface TwinMapProps {
  state: TwinState;
  sim?: ScenarioResult | null;
  /** Hides live nodes the scenario closes and colours by scenario status. */
  fly?: { lat: number; lng: number; zoom?: number; key: string } | null;
  pickMode?: boolean;
  onPick?: (lat: number, lng: number) => void;
  pending?: { blocked: { lat: number; lng: number; radius_km: number; label?: string | null }[]; displacedAt: { lat: number; lng: number } | null };
  onSelect?: (kind: string, id: string) => void;
  height?: string;
}

/** Fits all nodes once the container has its final size (tabs and grids resize after mount). */
function FitAfterLayout({ points, fitKey }: { points: [number, number][]; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    const t = setTimeout(() => {
      map.invalidateSize();
      if (points.length > 1) map.fitBounds(L.latLngBounds(points), { padding: [30, 30], maxZoom: 12 });
      else if (points.length === 1) map.setView(points[0], 11);
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, map]);
  return null;
}

export default function TwinMap({ state, sim, fly, pickMode, onPick, pending, onSelect, height = '100%' }: TwinMapProps) {
  const whById = useMemo(() => new Map(state.warehouses.map((w) => [w.id, w])), [state]);
  const simWh = useMemo(() => new Map((sim?.scenario.warehouses ?? []).map((w) => [w.id, w])), [sim]);
  const simFac = useMemo(() => new Map((sim?.scenario.facilities ?? []).map((f) => [f.id, f])), [sim]);
  const fitPoints = useMemo<[number, number][]>(() => [...state.warehouses, ...state.facilities].map((n) => [n.lat, n.lng]), [state]);
  const select = (kind: string, id: string) => ({ click: () => onSelect?.(kind, id) });

  return (
    <BaseMap height={height}>
      <InvalidateSize />
      <FitAfterLayout points={fitPoints} fitKey={`twin-${state.warehouses.length}-${state.facilities.length}`} />
      <FlyTo target={fly ?? null} />
      {pickMode && onPick && <ClickToPick onPick={onPick} />}
      <LayersControl position="topright">
        <LayersControl.Overlay checked name="Affected zones (health)">
          <LayerGroup>
            {state.zones.map((z) => (
              <Circle key={z.id} center={[z.lat, z.lng]} radius={z.radius_m ?? 1500} pathOptions={{ color: HEALTH_COLOR[z.health], weight: 2, dashArray: '5 4', fillOpacity: 0.12 }} eventHandlers={select('zone', z.id)}>
                <Popup>
                  <p className="font-semibold">{z.name}</p>
                  <p className="text-xs text-slate-600">{z.disaster_title} · {titleCase(z.zone_type ?? 'zone')}</p>
                  <p className="text-xs">Health: <b style={{ color: HEALTH_COLOR[z.health] }}>{HEALTH_LABEL[z.health]}</b> · damage {z.damage_severity}</p>
                  <p className="text-xs">Open cases: <b>{z.open_victims}</b> ({z.open_p1} P1) · {num(z.people_waiting)} people</p>
                  <p className="text-xs">Nearest shelter with space: {z.nearest_shelter_km != null ? `${z.nearest_shelter_km} km (${num(z.nearest_shelter_spare)} places)` : 'none'}</p>
                  {z.weather_risk && <p className="text-xs">Weather risk: <b className="capitalize">{z.weather_risk}</b> (experimental)</p>}
                </Popup>
              </Circle>
            ))}
          </LayerGroup>
        </LayersControl.Overlay>

        <LayersControl.Overlay checked name="Open victim demand (no personal data)">
          <LayerGroup>
            {state.demand.map((d) => (
              <CircleMarker key={d.id} center={[d.lat, d.lng]} radius={4 + Math.min(6, d.family_members)} pathOptions={{ color: d.covered ? '#ffffff' : '#111827', weight: d.covered ? 1 : 2, fillColor: PRIORITY_COLOR[d.priority] ?? COLORS.slate, fillOpacity: 0.85 }}>
                <LTooltip>{d.case_ref} · {d.priority} · {d.family_members} people{d.covered ? '' : ' · outside shelter coverage'}</LTooltip>
              </CircleMarker>
            ))}
          </LayerGroup>
        </LayersControl.Overlay>

        <LayersControl.Overlay checked name="Supply flows (active deliveries)">
          <LayerGroup>
            {!sim && state.deliveries.map((d) => {
              const w = whById.get(d.warehouse_id);
              if (!w) return null;
              return (
                <Polyline key={d.id} positions={[[w.lat, w.lng], [d.dest_lat, d.dest_lng]]} pathOptions={{ color: d.overdue ? COLORS.critical : '#2563eb', weight: 2, dashArray: d.status === 'allocated' ? '2 6' : '8 6', opacity: 0.7 }}>
                  <LTooltip sticky>{d.code}: {num(d.quantity)} {d.unit} {d.resource_name} → {d.destination_name} ({titleCase(d.status)})</LTooltip>
                </Polyline>
              );
            })}
            {sim?.scenario.destinations.map((d) => {
              const w = d.supplier_id ? whById.get(d.supplier_id) : null;
              const style = ACCESS_STYLE[d.access];
              return (
                <LayerGroup key={`sd-${d.id}`}>
                  {w && d.access !== 'no_supply' && (
                    <Polyline positions={[[w.lat, w.lng], [d.lat, d.lng]]} pathOptions={{ color: style.color, weight: 2, opacity: 0.75, dashArray: d.access === 'road' ? undefined : '6 6' }}>
                      <LTooltip sticky>{d.supplier_code} → {d.name}: {style.label}{d.travel_hours != null ? `, ~${d.travel_hours} h` : ''}{d.blocked_by ? ` (${d.blocked_by})` : ''}</LTooltip>
                    </Polyline>
                  )}
                  <CircleMarker center={[d.lat, d.lng]} radius={9} pathOptions={{ color: style.color, weight: 3, fillOpacity: 0 }} />
                </LayerGroup>
              );
            })}
            {sim?.scenario.reassignments.map((r, i) => {
              const a = whById.get(r.from_id);
              const b = whById.get(r.to_id);
              if (!a || !b) return null;
              return (
                <Polyline key={`re-${i}`} positions={[[a.lat, a.lng], [b.lat, b.lng]]} pathOptions={{ color: '#7c3aed', weight: 3, dashArray: '10 6' }}>
                  <LTooltip sticky>Reassigned from hour {r.first_hour}: {r.from_code} supplies {r.category} for {r.to_code}</LTooltip>
                </Polyline>
              );
            })}
          </LayerGroup>
        </LayersControl.Overlay>

        <LayersControl.Overlay checked name="Warehouses (hours of supply)">
          <LayerGroup>
            {state.warehouses.map((w) => {
              const s = simWh.get(w.id);
              const off = s && s.status !== 'open';
              const color = off ? '#475569' : HEALTH_COLOR[w.health];
              return (
                <Marker key={w.id} position={[w.lat, w.lng]} icon={pinIcon(off ? <Ban size={14} /> : <Warehouse size={14} />, color, { square: true, size: 30, demo: w.is_demo })} eventHandlers={select('warehouse', w.id)}>
                  <LTooltip direction="right" offset={[14, 0]} permanent className="map-label">
                    {w.code}{off ? ` · ${s!.status === 'closed' ? 'closed' : 'cut off'}` : w.hours_of_supply != null ? ` · ${Math.round(w.hours_of_supply)} h` : ''}
                  </LTooltip>
                  <Popup>
                    <p className="font-semibold">{w.name}</p>
                    <p className="text-xs">Health: <b style={{ color: HEALTH_COLOR[w.health] }}>{HEALTH_LABEL[w.health]}</b> · {num(w.stock_units)} units · {w.vehicles} vehicle(s)</p>
                    <p className="text-xs">Hours of supply: <b>{w.hours_of_supply != null ? `${w.hours_of_supply} h` : 'no recent consumption'}</b>{w.limiting_line ? ` (limited by ${w.limiting_line})` : ''}</p>
                    {s && <p className="text-xs">Scenario end stock: <b>{num(s.end_units)}</b> units{Object.keys(s.stockout_hours).length ? ` · stockouts: ${Object.entries(s.stockout_hours).map(([c, h]) => `${c} at h${h}`).join(', ')}` : ''}</p>}
                  </Popup>
                </Marker>
              );
            })}
          </LayerGroup>
        </LayersControl.Overlay>

        <LayersControl.Overlay checked name="Facilities (occupancy)">
          <LayerGroup>
            {state.facilities.map((f) => {
              const s = simFac.get(f.id);
              const off = f.status === 'closed' || (s && s.status !== 'open');
              const color = off ? '#475569' : HEALTH_COLOR[f.health];
              return (
                <Marker key={f.id} position={[f.lat, f.lng]} icon={pinIcon(off ? <Ban size={13} /> : FAC_ICON[f.facility_type] ?? <MapPin size={13} />, color, { size: 26, demo: f.is_demo })} eventHandlers={select('facility', f.id)}>
                  <Popup>
                    <p className="font-semibold">{f.name}</p>
                    <p className="text-xs">{titleCase(f.facility_type)} · {titleCase(f.status)} · health <b style={{ color: HEALTH_COLOR[f.health] }}>{HEALTH_LABEL[f.health]}</b></p>
                    {f.capacity != null && <p className="text-xs">Occupancy {num(f.occupancy)} / {num(f.capacity)} ({f.occupancy_pct}%)</p>}
                    {f.incoming_deliveries > 0 && <p className="text-xs">{f.incoming_deliveries} delivery(ies) on the way</p>}
                    {s && <p className="text-xs">Scenario: {titleCase(s.status)} · peak {num(s.peak)}{s.full_at_hour != null ? ` · full at hour ${s.full_at_hour}` : ''}</p>}
                  </Popup>
                </Marker>
              );
            })}
          </LayerGroup>
        </LayersControl.Overlay>

        <LayersControl.Overlay checked name="Vehicles (position freshness)">
          <LayerGroup>
            {state.vehicles.filter((v) => v.lat != null && v.lng != null).map((v) => (
              <Marker key={v.id} position={[v.lat!, v.lng!]} icon={pinIcon(VEH_ICON[v.vehicle_type] ?? VEH_ICON.other, FRESH_COLOR[v.freshness], { size: 24, demo: v.freshness === 'demo' })} eventHandlers={select('vehicle', v.id)}>
                <Popup>
                  <p className="font-semibold">{v.registration}</p>
                  <p className="text-xs">{titleCase(v.vehicle_type)} · {titleCase(v.status)} · {v.team_name ?? 'No team'}</p>
                  <p className="text-xs">Position: <b>{v.freshness === 'live' ? 'Live GPS' : v.freshness === 'stale' ? 'Stale (no recent fix)' : 'Demonstration position'}</b> · {timeAgo(v.last_seen_at)}</p>
                </Popup>
              </Marker>
            ))}
          </LayerGroup>
        </LayersControl.Overlay>

        {(sim || pending) && (
          <LayersControl.Overlay checked name="Scenario: blocked areas">
            <LayerGroup>
              {(sim?.scenario.blocked_zones ?? []).map((b, i) => (
                <Circle key={`b-${i}`} center={[b.lat, b.lng]} radius={b.radius_km * 1000} pathOptions={{ color: b.origin === 'rain' ? '#0369a1' : '#b91c1c', weight: 2, fillColor: b.origin === 'rain' ? '#38bdf8' : '#ef4444', fillOpacity: 0.22 }}>
                  <LTooltip>{b.label ?? 'Blocked area'} · {b.radius_km} km{b.origin === 'rain' ? ' (from rainfall)' : ''}</LTooltip>
                </Circle>
              ))}
              {!sim && pending?.blocked.map((b, i) => (
                <Circle key={`p-${i}`} center={[b.lat, b.lng]} radius={b.radius_km * 1000} pathOptions={{ color: '#b91c1c', weight: 2, dashArray: '4 4', fillColor: '#ef4444', fillOpacity: 0.15 }}>
                  <LTooltip>{b.label || `Blocked area ${i + 1}`} · {b.radius_km} km (not run yet)</LTooltip>
                </Circle>
              ))}
              {pending?.displacedAt && (
                <Marker position={[pending.displacedAt.lat, pending.displacedAt.lng]} icon={pinIcon(<House size={13} />, '#be185d', { size: 26 })}>
                  <LTooltip>Displaced people arrive here</LTooltip>
                </Marker>
              )}
            </LayerGroup>
          </LayersControl.Overlay>
        )}
      </LayersControl>
    </BaseMap>
  );
}
