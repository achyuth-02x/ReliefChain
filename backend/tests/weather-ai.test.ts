import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, pngBuffer, type TestApp } from './helpers.js';
import { AiClient } from '../src/services/ai.js';

/** Open-Meteo-shaped response with configurable rain (mm/h). */
function openMeteoResponse(rainPerHour: number) {
  const start = new Date();
  start.setUTCMinutes(0, 0, 0);
  const offset = 19800; // IST
  const local = (d: Date) => new Date(d.getTime() + offset * 1000).toISOString().slice(0, 16);
  const hours = Array.from({ length: 168 }, (_, i) => new Date(start.getTime() + (i - 2) * 3_600_000));
  const days = Array.from({ length: 7 }, (_, i) => local(new Date(start.getTime() + i * 86_400_000)).slice(0, 10));
  return {
    latitude: 13.08, longitude: 80.27, timezone: 'Asia/Kolkata', utc_offset_seconds: offset,
    current: { time: local(start), temperature_2m: 29.4, relative_humidity_2m: 88, precipitation: rainPerHour, rain: rainPerHour, weather_code: 63, wind_speed_10m: 18, wind_gusts_10m: 32 },
    hourly: {
      time: hours.map(local),
      temperature_2m: hours.map(() => 28),
      relative_humidity_2m: hours.map(() => 85),
      precipitation: hours.map(() => rainPerHour),
      precipitation_probability: hours.map(() => 90),
      wind_speed_10m: hours.map(() => 20),
      wind_gusts_10m: hours.map(() => 35),
      weather_code: hours.map(() => 63),
    },
    daily: {
      time: days, weather_code: days.map(() => 63), temperature_2m_max: days.map(() => 31), temperature_2m_min: days.map(() => 25),
      precipitation_sum: days.map(() => rainPerHour * 24), precipitation_probability_max: days.map(() => 90),
      wind_speed_10m_max: days.map(() => 25), wind_gusts_10m_max: days.map(() => 40),
    },
  };
}

describe('weather forecasting and experimental risk', () => {
  let t: TestApp;
  let mode: 'ok' | 'fail' | 'garbage' = 'ok';
  let calls = 0;
  const fetchImpl = (async (url: string) => {
    calls++;
    if (String(url).startsWith('http://ai.test')) throw new Error('no ai');
    if (mode === 'fail') throw new Error('getaddrinfo ENOTFOUND api.open-meteo.com');
    if (mode === 'garbage') return new Response(JSON.stringify({ hello: 'world' }), { status: 200 });
    return new Response(JSON.stringify(openMeteoResponse(4)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;

  beforeAll(async () => { t = await createTestApp({ fetchImpl }); });
  afterAll(async () => t.close());

  it('returns current, hourly and 7-day forecasts with source and timestamp', async () => {
    const res = await t.api('authority').get('/api/weather?lat=13.0827&lng=80.2707&label=Chennai');
    expect(res.status).toBe(200);
    expect(res.body.source).toMatch(/Open-Meteo/);
    expect(res.body.stale).toBe(false);
    expect(res.body.forecast.current.temperature_2m).toBe(29.4);
    expect(res.body.forecast.current.description).toBe('Moderate rain');
    expect(res.body.forecast.hourly.time.length).toBeLessThanOrEqual(48);
    expect(res.body.forecast.daily.time).toHaveLength(7);
    expect(res.body.dataType).toBe('official_forecast');
    expect(res.body.riskType).toBe('experimental_estimate');
  });

  it('classifies 96 mm in 24 h as high risk and raises an alert', async () => {
    const res = await t.api('authority').get('/api/weather?lat=13.0827&lng=80.2707');
    expect(res.body.risk.level).toBe('critical'); // 96 mm/24 h is "high"; 288 mm/72 h pushes cumulative to critical
    expect(res.body.risk.reasons.length).toBeGreaterThan(0);
    const notes = await t.api('authority').get('/api/notifications?type=weather_risk');
    expect(notes.body.notifications.length).toBe(1);
  });

  it('serves cached data within the cache window without calling the provider', async () => {
    const before = calls;
    await t.api('relief').get('/api/weather?lat=13.0827&lng=80.2707');
    expect(calls).toBe(before);
  });

  it('when the provider fails, returns the last good forecast clearly marked stale', async () => {
    mode = 'fail';
    const res = await t.api('relief').get('/api/weather?lat=13.0827&lng=80.2707&refresh=true');
    expect(res.status).toBe(200);
    expect(res.body.stale).toBe(true);
    expect(res.body.staleReason).toMatch(/Live weather unavailable/);
    expect(res.body.forecast.current.temperature_2m).toBe(29.4); // real last value, not invented
  });

  it('without any cached data, fails with 503 instead of inventing values', async () => {
    const res = await t.api('relief').get('/api/weather?lat=20.29&lng=85.82');
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/No earlier forecast/);
  });

  it('rejects malformed provider responses', async () => {
    mode = 'garbage';
    const res = await t.api('relief').get('/api/weather?lat=11.25&lng=75.78');
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/unexpected format/);
    mode = 'ok';
  });

  it('validates coordinates', async () => {
    expect((await t.api('relief').get('/api/weather?lat=abc&lng=80')).status).toBe(400);
  });
});

describe('AI damage assessment proxy', () => {
  let t: TestApp;
  let aiMode: 'model' | 'heuristic' | 'down' | 'bad' = 'heuristic';
  const fetchImpl = (async (url: string) => {
    const u = String(url);
    if (!u.startsWith('http://ai.test')) throw new Error('offline');
    if (aiMode === 'down') throw new TypeError('fetch failed');
    if (u.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok', mode: aiMode === 'model' ? 'model' : 'heuristic', model_name: 'test', model_loaded: aiMode === 'model' }), { status: 200 });
    if (aiMode === 'bad') return new Response(JSON.stringify({ nope: true }), { status: 200 });
    return new Response(JSON.stringify({
      mode: aiMode, model_name: aiMode === 'model' ? 'openai/clip-vit-base-patch32 (zero-shot)' : 'Colour/texture heuristic v1',
      is_trained_model: aiMode === 'model', predicted_severity: 'severe', confidence: 0.71, damaged_area_pct: 38.2, flood_area_pct: 41.5, fire_area_pct: 0,
      labels: [{ label: 'flooded area', score: 0.71 }], findings: ['Large water-covered area detected.'], report: 'Severe flooding visible.',
      overlay_png_base64: pngBuffer().toString('base64'), disclaimer: 'Requires human review.',
    }), { status: 200 });
  }) as unknown as typeof fetch;

  beforeAll(async () => { t = await createTestApp({ fetchImpl }); });
  afterAll(async () => t.close());

  it('stores the analysis with its mode, image hash and overlay, pending human review', async () => {
    const res = await t.api('relief').post('/api/assessments').field('image_type', 'drone').attach('image', pngBuffer(), { filename: 'flood.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    const a = res.body.assessment;
    expect(a.analysis_mode).toBe('heuristic');
    expect(res.body.isTrainedModel).toBe(false);
    expect(a.image_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(a.overlay_path).toMatch(/^overlays\//);
    expect(a.review_status).toBe('pending_review');
    const img = await t.api('admin').get(`/api/files/${a.image_path}`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
  });

  it('authority can confirm or correct an assessment', async () => {
    const list = await t.api('authority').get('/api/assessments');
    const id = list.body.assessments[0].id;
    const bad = await t.api('authority').post(`/api/assessments/${id}/review`).send({ decision: 'correct' });
    expect(bad.status).toBe(400);
    const ok = await t.api('authority').post(`/api/assessments/${id}/review`).send({ decision: 'correct', corrected_severity: 'moderate', review_notes: 'Water is shallow.' });
    expect(ok.body.assessment.review_status).toBe('corrected');
    expect(ok.body.assessment.corrected_severity).toBe('moderate');
    expect(ok.body.assessment.reviewed_by_name).toBe('Rajesh Kumar (SDMA)');
    expect((await t.api('relief').post(`/api/assessments/${id}/review`).send({ decision: 'confirm' })).status).toBe(403);
  });

  it('rejects non-image uploads even with an image content type', async () => {
    const res = await t.api('relief').post('/api/assessments').field('image_type', 'ground').attach('image', Buffer.from('<?php evil ?>'), { filename: 'x.png', contentType: 'image/png' });
    expect(res.status).toBe(400);
  });

  it('uses the built-in analyser when the Python service is offline (labelled heuristic)', async () => {
    aiMode = 'down';
    const status = await t.api('relief').get('/api/assessments/ai-status');
    expect(status.body.online).toBe(true);
    expect(status.body.fallback).toBe(true);
    expect(status.body.message).toMatch(/not running/);
    const res = await t.api('relief').post('/api/assessments').field('image_type', 'drone').attach('image', pngBuffer(), { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.assessment.analysis_mode).toBe('heuristic');
    expect(res.body.assessment.model_name).toMatch(/Built-in/);
    expect(res.body.isTrainedModel).toBe(false);
    expect(res.body.assessment.confidence).toBeNull();
    expect(res.body.assessment.flood_area_pct).toBeGreaterThan(90); // the test image is uniform water-blue
    expect(res.body.assessment.overlay_path).toMatch(/^overlays\//);
  });

  it('falls back when the Python service returns an invalid response', async () => {
    aiMode = 'bad';
    const res = await t.api('relief').post('/api/assessments').field('image_type', 'ground').attach('image', pngBuffer([40, 160, 70]), { filename: 'a.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.assessment.model_name).toMatch(/Built-in/);
  });

  it('with AI_FALLBACK=false, reports the offline service clearly instead', async () => {
    const strict = new AiClient('http://ai.test', 1000, (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch, false);
    expect(await strict.health()).toMatchObject({ online: false, message: expect.stringMatching(/not running/) });
    await expect(strict.analyze({ buffer: pngBuffer(), originalname: 'a.png', mimetype: 'image/png' }, 'drone')).rejects.toMatchObject({ status: 503 });
    const bad = new AiClient('http://ai.test', 1000, (async () => new Response(JSON.stringify({ nope: 1 }), { status: 200 })) as unknown as typeof fetch, false);
    await expect(bad.analyze({ buffer: pngBuffer(), originalname: 'a.png', mimetype: 'image/png' }, 'drone')).rejects.toMatchObject({ status: 502 });
  });
});
