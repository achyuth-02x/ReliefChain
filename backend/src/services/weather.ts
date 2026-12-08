import { z } from 'zod';
import type { Database } from '../db/database.js';
import type { NotificationService } from './notifications.js';
import type { Realtime } from './realtime.js';
import type { SettingsService } from './settings.js';
import { assessWeatherRisk, RISK_LEVELS, type RiskAssessment } from './risk.js';
import { unavailable } from '../utils/errors.js';

const num = z.number().nullable();
const openMeteoSchema = z.object({
  latitude: z.number(),
  longitude: z.number(),
  timezone: z.string(),
  utc_offset_seconds: z.number(),
  current: z.object({
    time: z.string(),
    temperature_2m: num,
    relative_humidity_2m: num,
    precipitation: num,
    rain: num.optional(),
    weather_code: num,
    wind_speed_10m: num,
    wind_gusts_10m: num.optional(),
  }),
  hourly: z.object({
    time: z.array(z.string()),
    temperature_2m: z.array(num),
    relative_humidity_2m: z.array(num),
    precipitation: z.array(num),
    precipitation_probability: z.array(num).optional(),
    wind_speed_10m: z.array(num),
    wind_gusts_10m: z.array(num),
    weather_code: z.array(num),
  }),
  daily: z.object({
    time: z.array(z.string()),
    weather_code: z.array(num),
    temperature_2m_max: z.array(num),
    temperature_2m_min: z.array(num),
    precipitation_sum: z.array(num),
    precipitation_probability_max: z.array(num).optional(),
    wind_speed_10m_max: z.array(num),
    wind_gusts_10m_max: z.array(num),
  }),
});

const WMO: Record<number, string> = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle', 56: 'Freezing drizzle', 57: 'Dense freezing drizzle',
  61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Heavy freezing rain',
  71: 'Slight snow', 73: 'Moderate snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Slight rain showers',
  81: 'Moderate rain showers', 82: 'Violent rain showers', 85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};
export const describeWeather = (code: number | null | undefined) => (code == null ? 'Unknown' : WMO[code] ?? `Code ${code}`);

export interface NormalisedForecast {
  timezone: string;
  utc_offset_seconds: number;
  current: Record<string, number | string | null>;
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    relative_humidity_2m: (number | null)[];
    precipitation: (number | null)[];
    precipitation_probability: (number | null)[];
    wind_speed_10m: (number | null)[];
    wind_gusts_10m: (number | null)[];
    weather_code: (number | null)[];
  };
  daily: z.infer<typeof openMeteoSchema>['daily'] & { description: string[] };
}

export interface WeatherResponse {
  location: { lat: number; lng: number; label: string | null; key: string };
  source: string;
  sourceUrl: string;
  fetchedAt: string;
  stale: boolean;
  staleReason: string | null;
  forecast: NormalisedForecast;
  risk: RiskAssessment;
  dataType: 'official_forecast';
  riskType: 'experimental_estimate';
}

type Fetch = typeof fetch;

export class WeatherService {
  constructor(
    private db: Database,
    private settings: SettingsService,
    private notify: NotificationService,
    private realtime: Realtime,
    private opts: { baseUrl: string; cacheMinutes: number },
    private fetchImpl: Fetch = fetch,
  ) {}

  static key(lat: number, lng: number) {
    return `${lat.toFixed(2)},${lng.toFixed(2)}`;
  }

  private buildUrl(lat: number, lng: number) {
    const params = new URLSearchParams({
      latitude: lat.toFixed(4),
      longitude: lng.toFixed(4),
      current: 'temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m',
      hourly: 'temperature_2m,relative_humidity_2m,precipitation,precipitation_probability,wind_speed_10m,wind_gusts_10m,weather_code',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max',
      timezone: 'auto',
      forecast_days: '7',
      wind_speed_unit: 'kmh',
    });
    return `${this.opts.baseUrl}?${params}`;
  }

  private async fetchFromProvider(lat: number, lng: number): Promise<NormalisedForecast> {
    const res = await this.fetchImpl(this.buildUrl(lat, lng), { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw new Error(`Open-Meteo responded with HTTP ${res.status}`);
    const parsed = openMeteoSchema.safeParse(await res.json());
    if (!parsed.success) throw new Error('Open-Meteo returned data in an unexpected format.');
    const d = parsed.data;
    // Open-Meteo returns local times without offset; convert to UTC ISO strings.
    const toUtc = (t: string) => new Date(Date.parse(`${t.length === 16 ? t + ':00' : t}Z`) - d.utc_offset_seconds * 1000).toISOString();
    return {
      timezone: d.timezone,
      utc_offset_seconds: d.utc_offset_seconds,
      current: { ...d.current, time: toUtc(d.current.time), description: describeWeather(d.current.weather_code) },
      hourly: {
        ...d.hourly,
        time: d.hourly.time.map(toUtc),
        precipitation_probability: d.hourly.precipitation_probability ?? d.hourly.time.map(() => null),
      },
      daily: { ...d.daily, description: d.daily.weather_code.map(describeWeather) },
    };
  }

  async getForecast(input: { lat: number; lng: number; label?: string | null; disasterId?: string | null }, force = false): Promise<WeatherResponse> {
    const key = WeatherService.key(input.lat, input.lng);
    const cached = (await this.db.query<any>('select * from weather_forecasts where location_key = $1', [key])).rows[0];
    const ageMin = cached ? (Date.now() - new Date(cached.fetched_at).getTime()) / 60_000 : Infinity;

    if (cached && !force && ageMin < this.opts.cacheMinutes) return this.toResponse(cached, false, null);

    try {
      const forecast = await this.fetchFromProvider(input.lat, input.lng);
      const risk = assessWeatherRisk(forecast, await this.settings.riskThresholds());
      const { rows } = await this.db.query<any>(
        `insert into weather_forecasts (location_key, label, disaster_id, lat, lng, source, fetched_at, payload, risk_level, risk_score, risk_reasons)
         values ($1,$2,$3,$4,$5,'open-meteo',now(),$6,$7,$8,$9)
         on conflict (location_key) do update set label = coalesce(excluded.label, weather_forecasts.label),
           disaster_id = coalesce(excluded.disaster_id, weather_forecasts.disaster_id), fetched_at = now(),
           payload = excluded.payload, risk_level = excluded.risk_level, risk_score = excluded.risk_score, risk_reasons = excluded.risk_reasons
         returning *`,
        [key, input.label ?? null, input.disasterId ?? null, input.lat, input.lng, JSON.stringify(forecast), risk.level, risk.score, JSON.stringify(risk.reasons)],
      );
      await this.maybeAlert(rows[0], cached?.risk_level ?? null, risk);
      this.realtime.broadcast('weather', 'updated', rows[0].id);
      return this.toResponse(rows[0], false, null, risk);
    } catch (err) {
      const reason = `Live weather unavailable: ${(err as Error).message}`;
      if (cached) return this.toResponse(cached, true, reason);
      throw unavailable(`${reason}. No earlier forecast is stored for this location yet.`);
    }
  }

  private async toResponse(row: any, stale: boolean, staleReason: string | null, risk?: RiskAssessment): Promise<WeatherResponse> {
    const forecast = row.payload as NormalisedForecast;
    const computed = risk ?? assessWeatherRisk(forecast, await this.settings.riskThresholds());
    // Trim hourly to the next 48 hours for the response.
    const start = Math.max(0, forecast.hourly.time.findIndex((t) => new Date(t).getTime() >= Date.now() - 3_600_000));
    const slice = <T>(a: T[]) => a.slice(start, start + 48);
    const hourly = Object.fromEntries(Object.entries(forecast.hourly).map(([k, v]) => [k, slice(v as unknown[])])) as NormalisedForecast['hourly'];
    return {
      location: { lat: row.lat, lng: row.lng, label: row.label, key: row.location_key },
      source: 'Open-Meteo forecast API',
      sourceUrl: 'https://open-meteo.com/',
      fetchedAt: new Date(row.fetched_at).toISOString(),
      stale,
      staleReason,
      forecast: { ...forecast, hourly },
      risk: computed,
      dataType: 'official_forecast',
      riskType: 'experimental_estimate',
    };
  }

  private async maybeAlert(row: any, previous: string | null, risk: RiskAssessment) {
    const order = (l: string | null) => (l ? RISK_LEVELS.indexOf(l as any) : -1);
    if (order(risk.level) < order('high') || order(risk.level) <= order(previous)) return;
    await this.notify.create({
      type: 'weather_risk',
      severity: risk.level === 'critical' ? 'critical' : 'warning',
      title: `${risk.level === 'critical' ? 'Critical' : 'High'} weather risk: ${row.label ?? row.location_key}`,
      message: `${risk.reasons.map((r) => r.message).join(' ')} (Experimental estimate, not an official warning.)`,
      entityType: 'weather',
      entityId: row.id,
    });
  }

  /** Background refresh for every verified/active disaster. Failures keep the last good data. */
  async refreshActiveDisasters() {
    const { rows } = await this.db.query<any>(`select id, title, lat, lng from disasters where status in ('verified','active')`);
    let ok = 0;
    for (const d of rows) {
      try {
        await this.getForecast({ lat: d.lat, lng: d.lng, label: d.title, disasterId: d.id }, true);
        ok++;
      } catch (err) {
        console.warn(`[weather] refresh failed for ${d.title}: ${(err as Error).message}`);
      }
    }
    return { total: rows.length, refreshed: ok };
  }
}
