import { z } from 'zod';

/**
 * EXPERIMENTAL weather-based risk estimate.
 * This is NOT an official warning and cannot predict earthquakes or other
 * non-meteorological events. It flags forecast conditions (heavy rain,
 * strong wind, extreme heat) that are commonly associated with flooding,
 * cyclone impact or heat stress. Rainfall bands follow the India
 * Meteorological Department (IMD) 24-hour categories:
 *   moderately heavy 35.6–64.4 mm, heavy 64.5–115.5 mm, very heavy ≥ 115.6 mm.
 */

export const RISK_LEVELS = ['low', 'moderate', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

const band = z.object({ moderate: z.number(), high: z.number(), critical: z.number() }).refine(
  (b) => b.moderate < b.high && b.high < b.critical,
  { message: 'Bands must satisfy moderate < high < critical.' },
);

export const riskThresholdsSchema = z.object({
  rain24hMm: band,
  rain72hMm: band,
  windGustKmh: band,
  maxTempC: band,
});
export type RiskThresholds = z.infer<typeof riskThresholdsSchema>;

export const DEFAULT_RISK_THRESHOLDS: RiskThresholds = {
  rain24hMm: { moderate: 35.6, high: 64.5, critical: 115.6 },
  rain72hMm: { moderate: 80, high: 150, critical: 250 },
  windGustKmh: { moderate: 40, high: 62, critical: 89 },
  maxTempC: { moderate: 40, high: 45, critical: 47 },
};

export interface ForecastForRisk {
  hourly: { time: string[]; precipitation: (number | null)[]; wind_gusts_10m: (number | null)[]; temperature_2m: (number | null)[] };
}

export interface RiskAssessment {
  level: RiskLevel;
  score: number;
  reasons: { factor: string; value: number; unit: string; level: RiskLevel; message: string }[];
  metrics: { rain24hMm: number; rain72hMm: number; maxGustKmh: number; maxTempC: number };
  disclaimer: string;
  method: string;
}

const levelFor = (value: number, b: { moderate: number; high: number; critical: number }): RiskLevel =>
  value >= b.critical ? 'critical' : value >= b.high ? 'high' : value >= b.moderate ? 'moderate' : 'low';

const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
const max = (xs: (number | null)[]) => xs.reduce<number>((a, b) => Math.max(a, b ?? -Infinity), -Infinity);

export const RISK_DISCLAIMER =
  'Experimental estimate derived from forecast thresholds. It is not an official warning. Always follow IMD / NDMA / state disaster authority alerts.';

export function assessWeatherRisk(
  forecast: ForecastForRisk,
  thresholds: RiskThresholds = DEFAULT_RISK_THRESHOLDS,
  now = new Date(),
): RiskAssessment {
  const { time, precipitation, wind_gusts_10m, temperature_2m } = forecast.hourly;
  // Use forecast hours from now onwards (Open-Meteo returns local times without offset).
  let start = time.findIndex((t) => new Date(t).getTime() >= now.getTime() - 3_600_000);
  if (start < 0) start = 0;
  const next = <T>(arr: T[], hours: number) => arr.slice(start, start + hours);

  const metrics = {
    rain24hMm: Math.round(sum(next(precipitation, 24)) * 10) / 10,
    rain72hMm: Math.round(sum(next(precipitation, 72)) * 10) / 10,
    maxGustKmh: Math.round(Math.max(0, max(next(wind_gusts_10m, 48))) * 10) / 10,
    maxTempC: Math.round(max(next(temperature_2m, 72)) * 10) / 10,
  };

  const factors = [
    { factor: 'Rainfall (next 24 h)', value: metrics.rain24hMm, unit: 'mm', level: levelFor(metrics.rain24hMm, thresholds.rain24hMm), hint: 'flooding / waterlogging' },
    { factor: 'Rainfall (next 72 h)', value: metrics.rain72hMm, unit: 'mm', level: levelFor(metrics.rain72hMm, thresholds.rain72hMm), hint: 'cumulative flood risk' },
    { factor: 'Wind gusts (next 48 h)', value: metrics.maxGustKmh, unit: 'km/h', level: levelFor(metrics.maxGustKmh, thresholds.windGustKmh), hint: 'structural / cyclone impact' },
    { factor: 'Max temperature (next 72 h)', value: Number.isFinite(metrics.maxTempC) ? metrics.maxTempC : 0, unit: '°C', level: levelFor(Number.isFinite(metrics.maxTempC) ? metrics.maxTempC : 0, thresholds.maxTempC), hint: 'heat stress' },
  ];

  const order = (l: RiskLevel) => RISK_LEVELS.indexOf(l);
  const level = factors.reduce<RiskLevel>((acc, f) => (order(f.level) > order(acc) ? f.level : acc), 'low');
  const score = factors.reduce((acc, f) => acc + order(f.level) * 25, 0);

  return {
    level,
    score: Math.min(100, score),
    reasons: factors
      .filter((f) => f.level !== 'low')
      .map(({ factor, value, unit, level: l, hint }) => ({
        factor,
        value,
        unit,
        level: l,
        message: `${factor}: ${value} ${unit} is in the ${l} band (${hint}).`,
      })),
    metrics,
    disclaimer: RISK_DISCLAIMER,
    method: 'Threshold rules on Open-Meteo forecast data (IMD rainfall categories)',
  };
}
