import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Circle, Marker, Popup } from 'react-leaflet';
import { CloudSun, Droplets, Gauge, MapPin, RefreshCw, Thermometer, Wind, CloudRain, ShieldAlert, Info } from 'lucide-react';
import { useApiQuery } from '../lib/hooks';
import { COLORS, dateTime, timeAgo, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Loading, PageHeader, Select, StatCard, cx } from '../components/ui';
import { BaseMap, FitBounds, pinIcon } from '../components/map/mapKit';

interface Region { disaster_id: string; title: string; disaster_type: string; lat: number; lng: number; region: string; risk_level: string | null; risk_score: number | null; risk_reasons: any[]; fetched_at: string | null; current: any }
interface Weather {
  location: { lat: number; lng: number; label: string | null };
  source: string; sourceUrl: string; fetchedAt: string; stale: boolean; staleReason: string | null;
  forecast: {
    timezone: string;
    current: Record<string, any>;
    hourly: { time: string[]; temperature_2m: number[]; precipitation: number[]; precipitation_probability: (number | null)[]; wind_speed_10m: number[]; wind_gusts_10m: number[]; relative_humidity_2m: number[] };
    daily: { time: string[]; temperature_2m_max: number[]; temperature_2m_min: number[]; precipitation_sum: number[]; precipitation_probability_max?: (number | null)[]; wind_gusts_10m_max: number[]; description: string[] };
  };
  risk: { level: string; score: number; reasons: { factor: string; value: number; unit: string; level: string; message: string }[]; metrics: Record<string, number>; disclaimer: string; method: string };
}

const RISK_STYLE: Record<string, { color: string; bg: string; label: string }> = {
  low: { color: COLORS.low, bg: 'bg-emerald-50 border-emerald-200 text-emerald-900', label: 'Low risk' },
  moderate: { color: COLORS.moderate, bg: 'bg-amber-50 border-amber-200 text-amber-900', label: 'Moderate risk' },
  high: { color: COLORS.high, bg: 'bg-orange-50 border-orange-300 text-orange-900', label: 'High risk' },
  critical: { color: COLORS.critical, bg: 'bg-red-50 border-red-300 text-red-900', label: 'Critical risk' },
};

export default function WeatherPage() {
  const [params, setParams] = useSearchParams();
  const regions = useApiQuery<{ regions: Region[]; disclaimer: string }>('/api/weather/regions', { live: ['weather', 'disaster'] });
  const [refreshKey, setRefreshKey] = useState(0);

  const selected = useMemo(() => {
    const lat = params.get('lat'), lng = params.get('lng');
    if (lat && lng) return { lat: Number(lat), lng: Number(lng), label: params.get('label') ?? 'Selected location' };
    const r = regions.data?.regions[0];
    return r ? { lat: r.lat, lng: r.lng, label: r.title } : null;
  }, [params, regions.data]);

  const path = selected ? `/api/weather?lat=${selected.lat}&lng=${selected.lng}&label=${encodeURIComponent(selected.label)}${refreshKey ? `&refresh=true&k=${refreshKey}` : ''}` : null;
  const w = useApiQuery<Weather>(path);
  const data = w.data;

  const hourly = useMemo(() => data?.forecast.hourly.time.map((t, i) => ({
    time: new Date(t).toLocaleString('en-IN', { weekday: 'short', hour: '2-digit' }),
    temp: data.forecast.hourly.temperature_2m[i],
    rain: data.forecast.hourly.precipitation[i],
    gust: data.forecast.hourly.wind_gusts_10m[i],
  })) ?? [], [data]);

  const risk = data ? RISK_STYLE[data.risk.level] : null;
  const c = data?.forecast.current;

  return (
    <div>
      <PageHeader title="Weather Forecasting & Risk Assessment" subtitle="Official forecasts from Open-Meteo, with a separate experimental risk estimate" icon={<CloudSun size={22} />}
        actions={
          <>
            <Select value={selected ? `${selected.lat},${selected.lng}` : ''} onChange={(e) => {
              const r = regions.data?.regions.find((x) => `${x.lat},${x.lng}` === e.target.value);
              if (r) setParams({ lat: String(r.lat), lng: String(r.lng), label: r.title });
            }} className="w-64" aria-label="Choose region">
              {selected && !regions.data?.regions.some((r) => r.lat === selected.lat && r.lng === selected.lng) && <option value={`${selected.lat},${selected.lng}`}>{selected.label}</option>}
              {regions.data?.regions.map((r) => <option key={r.disaster_id} value={`${r.lat},${r.lng}`}>{r.title}</option>)}
            </Select>
            <Button variant="secondary" icon={<RefreshCw size={15} />} loading={w.loading && !!data} onClick={() => setRefreshKey(Date.now())}>Refresh</Button>
          </>
        } />

      {regions.error && !regions.data && <ErrorState error={regions.error} onRetry={regions.refetch} />}
      {!selected && regions.data && <Card><EmptyState icon={<MapPin size={22} />} title="No active disaster regions" message="Open a location from the map (incident popup → Weather & risk) to see its forecast." /></Card>}

      {selected && (
        <>
          {data?.stale && (
            <Alert tone="warning" title="Live weather unavailable: showing the last successful forecast" className="mb-4">
              Forecast fetched {dateTime(data.fetchedAt)} ({timeAgo(data.fetchedAt)}). {data.staleReason}
            </Alert>
          )}
          {!data && w.error && <ErrorState error={w.error} onRetry={w.refetch} />}
          {!data && !w.error && <Loading label="Fetching forecast from Open-Meteo…" />}

          {data && c && risk && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <MapPin size={13} /> <span className="font-medium text-slate-700">{data.location.label}</span>
                <span>({data.location.lat.toFixed(3)}, {data.location.lng.toFixed(3)})</span>
                <span>·</span>
                <span>Source: <a href={data.sourceUrl} target="_blank" rel="noreferrer" className="text-blue-700 hover:underline">{data.source}</a></span>
                <span>·</span>
                <span>Fetched {dateTime(data.fetchedAt)}</span>
                <span>·</span>
                <span>Observation time {dateTime(c.time)}</span>
                <Badge tone="blue">Official forecast data</Badge>
              </div>

              <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
                <StatCard label="Temperature" value={`${c.temperature_2m ?? '—'}°C`} icon={<Thermometer size={18} />} tone="orange" />
                <StatCard label="Rainfall (now)" value={`${c.precipitation ?? '—'} mm`} icon={<CloudRain size={18} />} tone="blue" />
                <StatCard label="Wind speed" value={`${c.wind_speed_10m ?? '—'} km/h`} icon={<Wind size={18} />} tone="slate" hint={c.wind_gusts_10m != null ? `Gusts ${c.wind_gusts_10m} km/h` : undefined} />
                <StatCard label="Humidity" value={`${c.relative_humidity_2m ?? '—'}%`} icon={<Droplets size={18} />} tone="blue" />
                <StatCard label="Conditions" value={<span className="text-base">{c.description}</span>} icon={<CloudSun size={18} />} tone="violet" />
                <StatCard label="Rain next 24 h" value={`${data.risk.metrics.rain24hMm} mm`} icon={<Gauge size={18} />} tone="navy" hint={`72 h: ${data.risk.metrics.rain72hMm} mm`} />
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
                <Card title="Hourly forecast (next 48 h)" subtitle="Temperature, precipitation and wind gusts" className="xl:col-span-2">
                  <div className="h-72">
                    <ResponsiveContainer>
                      <ComposedChart data={hourly} margin={{ left: -15, right: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="time" tick={{ fontSize: 10 }} interval={5} />
                        <YAxis yAxisId="t" tick={{ fontSize: 11 }} />
                        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} unit="mm" />
                        <Tooltip />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar yAxisId="r" dataKey="rain" name="Rain (mm)" fill="#60a5fa" />
                        <Line yAxisId="t" dataKey="temp" name="Temp (°C)" stroke={COLORS.high} strokeWidth={2} dot={false} />
                        <Line yAxisId="t" dataKey="gust" name="Gusts (km/h)" stroke="#64748b" strokeDasharray="4 3" dot={false} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <section className={cx('animate-slide-up rounded-2xl border p-5 shadow-sm', risk.bg)}>
                  <div className="flex items-center gap-2">
                    <ShieldAlert size={18} />
                    <h2 className="text-sm font-semibold">Disaster risk assessment</h2>
                    <Badge tone="violet" className="ml-auto">Experimental estimate</Badge>
                  </div>
                  <p className="mt-3 text-3xl font-bold" style={{ color: risk.color }}>{risk.label}</p>
                  <p className="text-xs opacity-80">Score {data.risk.score}/100 · {data.risk.method}</p>
                  {data.risk.reasons.length === 0 ? <p className="mt-3 text-sm">No forecast factor exceeds the moderate threshold.</p> : (
                    <ul className="mt-3 space-y-1.5 text-sm">
                      {data.risk.reasons.map((r, i) => <li key={i} className="flex gap-2"><span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: RISK_STYLE[r.level].color }} />{r.message}</li>)}
                    </ul>
                  )}
                  <p className="mt-4 flex gap-1.5 border-t border-current/20 pt-3 text-xs opacity-90"><Info size={14} className="mt-0.5 shrink-0" />{data.risk.disclaimer} Weather data alone cannot predict earthquakes, and cannot reliably predict floods or landslides.</p>
                </section>
              </div>

              <Card title="7-day forecast" className="mt-4" bodyClassName="p-3 sm:p-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                  {data.forecast.daily.time.map((day, i) => (
                    <div key={day} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-center">
                      <p className="text-xs font-semibold text-slate-600">{new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</p>
                      <p className="mt-1 line-clamp-1 text-xs text-slate-500">{data.forecast.daily.description[i]}</p>
                      <p className="mt-2 text-lg font-bold text-slate-900">{Math.round(data.forecast.daily.temperature_2m_max[i])}°<span className="text-sm font-normal text-slate-400"> / {Math.round(data.forecast.daily.temperature_2m_min[i])}°</span></p>
                      <p className="mt-1 text-xs text-blue-700"><CloudRain size={11} className="mr-0.5 inline" />{data.forecast.daily.precipitation_sum[i]} mm{data.forecast.daily.precipitation_probability_max?.[i] != null && ` · ${data.forecast.daily.precipitation_probability_max[i]}%`}</p>
                      <p className="text-xs text-slate-500"><Wind size={11} className="mr-0.5 inline" />{Math.round(data.forecast.daily.wind_gusts_10m_max[i])} km/h</p>
                    </div>
                  ))}
                </div>
              </Card>
            </>
          )}

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="Risk zones across active disaster regions" subtitle="From the latest cached forecasts">
              <div className="h-80 overflow-hidden rounded-xl">
                <BaseMap>
                  {regions.data && <FitBounds points={regions.data.regions.map((r) => [r.lat, r.lng])} fitKey={String(regions.data.regions.length)} maxZoom={7} />}
                  {regions.data?.regions.map((r) => (
                    <Circle key={r.disaster_id} center={[r.lat, r.lng]} radius={30000} pathOptions={{ color: r.risk_level ? RISK_STYLE[r.risk_level].color : COLORS.slate, fillOpacity: 0.2, weight: 2 }}>
                      <Popup><p className="font-semibold">{r.title}</p><p className="text-xs">Risk: <b>{r.risk_level ? titleCase(r.risk_level) : 'No forecast yet'}</b></p>{r.fetched_at && <p className="text-[11px] text-slate-500">Forecast {dateTime(r.fetched_at)}</p>}</Popup>
                    </Circle>
                  ))}
                  {selected && <Marker position={[selected.lat, selected.lng]} icon={pinIcon(<MapPin size={13} />, COLORS.navy, { size: 26 })} />}
                </BaseMap>
              </div>
            </Card>
            <Card title="Regional summary" bodyClassName="p-0 sm:p-0">
              <ul className="divide-y divide-slate-100">
                {regions.data?.regions.map((r) => (
                  <li key={r.disaster_id}>
                    <button className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 sm:px-5" onClick={() => setParams({ lat: String(r.lat), lng: String(r.lng), label: r.title })}>
                      <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: r.risk_level ? RISK_STYLE[r.risk_level].color : '#cbd5e1' }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-slate-800">{r.title}</span>
                        <span className="block text-xs text-slate-500">{r.current ? `${r.current.temperature_2m}°C · ${r.current.description} · rain ${r.current.precipitation} mm` : 'No forecast fetched yet'}</span>
                      </span>
                      <span className="text-right text-xs">
                        <span className="block font-medium capitalize text-slate-700">{r.risk_level ?? '—'}</span>
                        <span className="text-slate-400">{r.fetched_at ? timeAgo(r.fetched_at) : ''}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{regions.data?.disclaimer}</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
