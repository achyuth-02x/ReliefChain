import { useEffect, useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import L from 'leaflet';
import { MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet';
import { Search, Loader2, LocateFixed } from 'lucide-react';

/** Builds a coloured circular (or square) marker with a Lucide icon inside. */
export function pinIcon(icon: ReactNode, color: string, opts: { size?: number; square?: boolean; demo?: boolean; pulse?: boolean; label?: string } = {}) {
  const size = opts.size ?? 30;
  const html = renderToStaticMarkup(
    <div className={`map-pin${opts.square ? ' square' : ''}${opts.demo ? ' demo' : ''}${opts.pulse ? ' pulse' : ''}`} style={{ width: size, height: size, background: color }} title={opts.label}>
      {icon}
    </div>,
  );
  return L.divIcon({ html, className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2] });
}

export const INDIA_CENTER: [number, number] = [20.5, 79];

export function BaseMap({ children, center = INDIA_CENTER, zoom = 5, className, height = '100%' }: { children?: ReactNode; center?: [number, number]; zoom?: number; className?: string; height?: string }) {
  return (
    <MapContainer center={center} zoom={zoom} zoomControl={false} scrollWheelZoom className={className} style={{ height, width: '100%' }} worldCopyJump>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        maxZoom={19}
      />
      <ZoomControl position="bottomright" />
      {children}
    </MapContainer>
  );
}

/** Fits the map to a set of points once (or when the key changes). */
export function FitBounds({ points, fitKey, maxZoom = 13 }: { points: [number, number][]; fitKey: string; maxZoom?: number }) {
  const map = useMap();
  useEffect(() => {
    const valid = points.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b));
    if (valid.length === 0) return;
    if (valid.length === 1) map.setView(valid[0], Math.min(maxZoom, 12));
    else map.fitBounds(L.latLngBounds(valid), { padding: [40, 40], maxZoom });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, map]);
  return null;
}

export function FlyTo({ target }: { target: { lat: number; lng: number; zoom?: number; key: string } | null }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo([target.lat, target.lng], target.zoom ?? 12, { duration: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.key]);
  return null;
}

/** Leaflet needs a size recalculation when its container changes size (e.g. responsive layouts). */
export function InvalidateSize() {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el);
    return () => ro.disconnect();
  }, [map]);
  return null;
}

interface SearchHit { label: string; lat: number; lng: number; source: 'map data' | 'OpenStreetMap' }

/**
 * Location search: first matches loaded map features (works offline), then
 * OpenStreetMap Nominatim for any place name.
 */
export function LocationSearch({ local, onSelect }: { local: { label: string; lat: number; lng: number }[]; onSelect: (h: SearchHit) => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = async () => {
    const term = q.trim();
    if (term.length < 2) return;
    const lower = term.toLowerCase();
    const localHits: SearchHit[] = local.filter((l) => l.label.toLowerCase().includes(lower)).slice(0, 5).map((l) => ({ ...l, source: 'map data' }));
    setHits(localHits);
    setNote(null);
    setBusy(true);
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(term)}`, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error();
      const rows = (await res.json()) as { display_name: string; lat: string; lon: string }[];
      setHits([...localHits, ...rows.map((r) => ({ label: r.display_name, lat: Number(r.lat), lng: Number(r.lon), source: 'OpenStreetMap' as const }))]);
    } catch {
      setNote(localHits.length ? 'Place search (OpenStreetMap) is unavailable; showing map data only.' : 'No matches in map data, and OpenStreetMap place search is unavailable.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-72 max-w-[calc(100vw-5rem)]">
      <form onSubmit={(e) => { e.preventDefault(); void run(); }} className="flex overflow-hidden rounded-lg bg-white shadow-lg ring-1 ring-slate-200">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a place or feature…" className="min-w-0 flex-1 px-3 py-2 text-sm focus:outline-none" aria-label="Search location" />
        <button type="submit" className="px-3 text-slate-600 hover:bg-slate-50" aria-label="Search">{busy ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}</button>
      </form>
      {(hits.length > 0 || note) && (
        <div className="mt-1 max-h-64 overflow-y-auto rounded-lg bg-white py-1 shadow-lg ring-1 ring-slate-200">
          {hits.map((h, i) => (
            <button key={i} onClick={() => { onSelect(h); setHits([]); }} className="block w-full px-3 py-1.5 text-left hover:bg-slate-50">
              <span className="line-clamp-1 text-sm text-slate-800">{h.label}</span>
              <span className="text-[11px] text-slate-400">{h.source}</span>
            </button>
          ))}
          {note && <p className="px-3 py-1.5 text-xs text-amber-700">{note}</p>}
        </div>
      )}
    </div>
  );
}

export function LocateMe({ onLocated }: { onLocated: (lat: number, lng: number) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="rounded-lg bg-white p-2 text-slate-700 shadow-lg ring-1 ring-slate-200 hover:bg-slate-50"
      title="Go to my location"
      aria-label="Go to my location"
      onClick={() => {
        if (!navigator.geolocation) return;
        setBusy(true);
        navigator.geolocation.getCurrentPosition((p) => { setBusy(false); onLocated(p.coords.latitude, p.coords.longitude); }, () => setBusy(false), { timeout: 10_000 });
      }}
    >
      {busy ? <Loader2 size={18} className="animate-spin" /> : <LocateFixed size={18} />}
    </button>
  );
}

/** Lets the user pick coordinates by clicking on the map. */
export function ClickToPick({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  const map = useMap();
  useEffect(() => {
    const fn = (e: L.LeafletMouseEvent) => onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    map.on('click', fn);
    map.getContainer().style.cursor = 'crosshair';
    return () => {
      map.off('click', fn);
      map.getContainer().style.cursor = '';
    };
  }, [map, onPick]);
  return null;
}
