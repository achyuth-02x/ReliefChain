import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyseLocally } from '../src/services/localAnalyzer.js';
import { cleanTrack, computeJourney, haversineKm, pathDistanceKm } from '../src/services/geo.js';
import { DEFAULT_PRIORITY_RULES, evaluatePriority, priorityRulesSchema, type PriorityInput } from '../src/services/priority.js';
import { assessWeatherRisk } from '../src/services/risk.js';
import { toCsv } from '../src/utils/csv.js';
import { canonicalJson, sha256Hex } from '../src/services/ledger.js';
import { codes } from '../src/services/codes.js';
import { detectImage } from '../src/utils/storage.js';

const base: PriorityInput = {
  medical_emergency: 'none', food_need: 'none', water_need: 'none', shelter_need: 'none',
  vulnerabilities: [], family_members: 2, trapped_or_unsafe: false,
};

describe('geo', () => {
  it('computes haversine distance (Chennai Central → Guindy ≈ 10 km)', () => {
    const d = haversineKm({ lat: 13.0827, lng: 80.2707 }, { lat: 13.0067, lng: 80.2206 });
    expect(d).toBeGreaterThan(9.5);
    expect(d).toBeLessThan(10.5);
  });

  it('sums path distances and handles empty input', () => {
    expect(pathDistanceKm([])).toBe(0);
    const pts = [{ lat: 0, lng: 0 }, { lat: 0, lng: 1 }, { lat: 0, lng: 2 }];
    expect(pathDistanceKm(pts)).toBeCloseTo(2 * haversineKm(pts[0], pts[1]), 6);
  });

  it('drops inaccurate fixes and impossible jumps', () => {
    const t = (m: number) => new Date(Date.UTC(2026, 0, 1, 10, m)).toISOString();
    const pts = [
      { lat: 13.0, lng: 80.0, recorded_at: t(0) },
      { lat: 13.001, lng: 80.0, recorded_at: t(1), accuracy_m: 5000 }, // inaccurate
      { lat: 14.0, lng: 80.0, recorded_at: t(2) }, // 111 km in 2 min → impossible
      { lat: 13.005, lng: 80.0, recorded_at: t(3) },
    ];
    expect(cleanTrack(pts).map((p) => p.lat)).toEqual([13.0, 13.005]);
  });

  it('computes journey progress and ETA from recorded points only', () => {
    const now = new Date(Date.UTC(2026, 0, 1, 10, 30));
    const origin = { lat: 13.0, lng: 80.0 };
    const destination = { lat: 13.0, lng: 80.2 };
    const pts = [0, 10, 20].map((m, i) => ({ lat: 13.0, lng: 80.0 + 0.03 * (i + 1), recorded_at: new Date(now.getTime() - (20 - m) * 60_000).toISOString() }));
    const j = computeJourney({ origin, destination, plannedRouteKm: null, points: pts, arrived: false, now });
    expect(j.travelledKm).toBeCloseTo(haversineKm(origin, { lat: 13.0, lng: 80.09 }), 1);
    expect(j.remainingKm).toBeCloseTo(haversineKm({ lat: 13.0, lng: 80.09 }, destination), 1);
    expect(j.progressPct).toBeGreaterThan(40);
    expect(j.progressPct).toBeLessThan(50);
    expect(j.averageSpeedKmh).toBeGreaterThan(15);
    expect(j.etaMinutes).not.toBeNull();
  });

  it('gives no ETA without GPS data or when the last fix is stale', () => {
    const origin = { lat: 13.0, lng: 80.0 };
    const destination = { lat: 13.0, lng: 80.2 };
    expect(computeJourney({ origin, destination, plannedRouteKm: 25, points: [], arrived: false }).etaMinutes).toBeNull();
    const old = [
      { lat: 13.0, lng: 80.05, recorded_at: new Date(Date.now() - 120 * 60_000).toISOString() },
      { lat: 13.0, lng: 80.08, recorded_at: new Date(Date.now() - 110 * 60_000).toISOString() },
    ];
    const j = computeJourney({ origin, destination, plannedRouteKm: 25, points: old, arrived: false });
    expect(j.etaMinutes).toBeNull();
    expect(j.etaBasis).toMatch(/older than 30 minutes/);
  });

  it('reports 100% and zero remaining once arrived', () => {
    const j = computeJourney({ origin: { lat: 13, lng: 80 }, destination: { lat: 13, lng: 80.1 }, plannedRouteKm: 12, points: [], arrived: true });
    expect(j.progressPct).toBe(100);
    expect(j.remainingKm).toBe(0);
  });
});

describe('priority rules', () => {
  it('assigns P4 with an explanation when there are no urgency factors', () => {
    const r = evaluatePriority(base);
    expect(r.priority).toBe('P4');
    expect(r.score).toBe(0);
    expect(r.explanation).toMatch(/still receives assistance/);
  });

  it('forces P1 for critical medical emergencies and trapped people', () => {
    expect(evaluatePriority({ ...base, medical_emergency: 'critical' }).priority).toBe('P1');
    const trapped = evaluatePriority({ ...base, trapped_or_unsafe: true });
    expect(trapped.priority).toBe('P1');
    expect(trapped.reasons.map((r) => r.ruleId)).toContain('trapped');
  });

  it('scores combined needs and lists every reason', () => {
    const r = evaluatePriority({ ...base, medical_emergency: 'serious', water_need: 'high', vulnerabilities: ['elderly'] });
    expect(r.score).toBe(45 + 22 + 12);
    expect(r.priority).toBe('P1');
    expect(r.reasons).toHaveLength(3);
  });

  it('respects configurable thresholds and disabled rules', () => {
    const rules = structuredClone(DEFAULT_PRIORITY_RULES);
    rules.thresholds = { P1: 200, P2: 100, P3: 10 };
    rules.rules.find((x) => x.id === 'water_high')!.enabled = false;
    const r = evaluatePriority({ ...base, food_need: 'high', water_need: 'high' }, rules);
    expect(r.score).toBe(18);
    expect(r.priority).toBe('P3');
  });

  it('rejects invalid rule configurations', () => {
    expect(priorityRulesSchema.safeParse({ ...DEFAULT_PRIORITY_RULES, thresholds: { P1: 10, P2: 20, P3: 5 } }).success).toBe(false);
  });
});

describe('weather risk (experimental)', () => {
  const hours = (n: number, v: number) => Array.from({ length: n }, () => v);
  const forecast = (rainPerHour: number, gust: number, temp: number) => {
    const start = Date.now() - 30 * 60_000;
    return {
      hourly: {
        time: Array.from({ length: 96 }, (_, i) => new Date(start + i * 3_600_000).toISOString()),
        precipitation: hours(96, rainPerHour),
        wind_gusts_10m: hours(96, gust),
        temperature_2m: hours(96, temp),
      },
    };
  };

  it('is low in calm conditions and always carries a disclaimer', () => {
    const r = assessWeatherRisk(forecast(0, 15, 30));
    expect(r.level).toBe('low');
    expect(r.disclaimer).toMatch(/not an official warning/i);
  });

  it('uses IMD rainfall bands (heavy ≥ 64.5 mm / 24 h → high)', () => {
    expect(assessWeatherRisk(forecast(3, 10, 30)).level).toBe('high'); // 72 mm / 24h
    expect(assessWeatherRisk(forecast(5, 10, 30)).level).toBe('critical'); // 120 mm / 24h
  });

  it('flags cyclone-strength gusts and extreme heat', () => {
    expect(assessWeatherRisk(forecast(0, 95, 30)).level).toBe('critical');
    expect(assessWeatherRisk(forecast(0, 10, 45.5)).level).toBe('high');
  });
});

describe('utilities', () => {
  it('escapes CSV and blocks formula injection', () => {
    const csv = toCsv([{ a: 'x,y', b: '=HYPERLINK("evil")', c: -5, d: null, e: 'say "hi"' }]);
    expect(csv).toContain('"x,y"');
    expect(csv).toContain(`"'=HYPERLINK(""evil"")"`);
    expect(csv).toContain(',-5,');
    expect(csv).toContain('"say ""hi"""');
  });

  it('produces canonical JSON independent of key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } })).toBe('{"a":{"c":null,"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(sha256Hex(canonicalJson({ a: 1, b: 2 }))).toBe(sha256Hex(canonicalJson({ b: 2, a: 1 })));
  });

  it('generates codes in the expected formats', () => {
    expect(codes.publicReference()).toMatch(/^REQ-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    expect(codes.recipientCode()).toMatch(/^\d{6}$/);
    expect(codes.allocation()).toMatch(/^ALC-[A-Z0-9]{6}$/);
  });

  it('detects real image types from bytes', () => {
    expect(detectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))?.mime).toBe('image/jpeg');
    expect(detectImage(Buffer.from('not an image'))).toBeNull();
  });
});

describe('built-in image analyser (Python-free fallback)', () => {
  const sample = (n: string) => readFileSync(new URL(`../../ai-service/samples/synthetic_${n}.png`, import.meta.url));
  it('detects flood, fire and rubble and reports intact scenes as undamaged', () => {
    const flood = analyseLocally(sample('flood'), 'drone');
    expect(flood.flood_area_pct).toBeGreaterThan(70);
    expect(['severe', 'destroyed']).toContain(flood.predicted_severity);
    expect(analyseLocally(sample('fire'), 'drone').fire_area_pct).toBeGreaterThan(5);
    expect(analyseLocally(sample('rubble'), 'drone').damaged_area_pct).toBeGreaterThan(30);
    const intact = analyseLocally(sample('intact'), 'drone');
    expect(intact.damaged_area_pct).toBeLessThan(5);
    expect(intact.predicted_severity).toBe('none');
  });
  it('is labelled as a heuristic with no confidence and returns a PNG overlay', () => {
    const r = analyseLocally(sample('flood'), 'satellite');
    expect(r.mode).toBe('heuristic');
    expect(r.is_trained_model).toBe(false);
    expect(r.confidence).toBeNull();
    expect(Buffer.from(r.overlay_png_base64!, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });
  it('rejects unsupported data', () => {
    expect(() => analyseLocally(Buffer.from('RIFF0000WEBPxxxx'), 'drone')).toThrow('UNSUPPORTED_FORMAT');
  });
});
