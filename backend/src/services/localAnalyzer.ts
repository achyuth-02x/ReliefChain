import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import type { AiResult } from './ai.js';

/**
 * Built-in image analyser (pure JavaScript, no Python needed).
 *
 * Used automatically when the Python AI service is not running, so the AI page
 * always works. It applies the same colour/texture segmentation method as the
 * Python heuristic: share of pixels that look like water, flames, char or rubble.
 * It is NOT a trained model and is labelled as a heuristic everywhere.
 * Supports JPEG and PNG (WebP needs the Python service).
 */

export const LOCAL_MODEL_NAME = 'Built-in colour/texture heuristic (Node.js fallback)';
const MAX_SIDE = 512;

interface Img { w: number; h: number; data: Uint8Array } // RGBA

function decode(buffer: Buffer): Img {
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    const d = jpeg.decode(buffer, { useTArray: true, maxMemoryUsageInMB: 512, formatAsRGBA: true });
    return { w: d.width, h: d.height, data: d.data };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const p = PNG.sync.read(buffer);
    return { w: p.width, h: p.height, data: new Uint8Array(p.data) };
  }
  throw new Error('UNSUPPORTED_FORMAT');
}

/** Area-average downscale so the longest side is at most MAX_SIDE. */
function downscale(img: Img): Img {
  const scale = Math.min(1, MAX_SIDE / Math.max(img.w, img.h));
  if (scale === 1) return img;
  const w = Math.max(1, Math.round(img.w * scale));
  const h = Math.max(1, Math.round(img.h * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / scale), y1 = Math.min(img.h, Math.floor((y + 1) / scale));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / scale), x1 = Math.min(img.w, Math.floor((x + 1) / scale));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < Math.max(y1, y0 + 1); yy++) {
        for (let xx = x0; xx < Math.max(x1, x0 + 1); xx++) {
          const i = (yy * img.w + xx) * 4;
          r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; n++;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { w, h, data: out };
}

/** Box filter via an integral image (k must be odd). */
function boxMean(src: Float32Array, w: number, h: number, k: number): Float32Array {
  const r = k >> 1;
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - r), yb = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - r), xb = Math.min(w, x + r + 1);
      const s = I[yb * (w + 1) + xb] - I[ya * (w + 1) + xb] - I[yb * (w + 1) + xa] + I[ya * (w + 1) + xa];
      out[y * w + x] = s / ((yb - ya) * (xb - xa));
    }
  }
  return out;
}

/** Morphological open then close with a square kernel (removes speckle, fills holes). */
function clean(mask: Uint8Array, w: number, h: number, k = 5): Uint8Array {
  const r = k >> 1;
  const pass = (src: Uint8Array, erode: boolean) => {
    const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = erode ? 1 : 0;
      for (let d = -r; d <= r; d++) {
        const xx = Math.min(w - 1, Math.max(0, x + d));
        const s = src[y * w + xx];
        if (erode ? !s : s) { v = erode ? 0 : 1; break; }
      }
      tmp[y * w + x] = v;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let v = erode ? 1 : 0;
      for (let d = -r; d <= r; d++) {
        const yy = Math.min(h - 1, Math.max(0, y + d));
        const s = tmp[yy * w + x];
        if (erode ? !s : s) { v = erode ? 0 : 1; break; }
      }
      out[y * w + x] = v;
    }
    return out;
  };
  const opened = pass(pass(mask, true), false);
  return pass(pass(opened, false), true);
}

/** RGB → HSV on OpenCV's scale (H 0–180, S/V 0–255). */
function hsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return [h / 2, max === 0 ? 0 : (d / max) * 255, max];
}

const SEVERITY: [number, AiResult['predicted_severity']][] = [[5, 'none'], [15, 'minor'], [35, 'moderate'], [60, 'severe'], [101, 'destroyed']];

export function analyseLocally(buffer: Buffer, imageType: string): AiResult {
  const started = Date.now();
  const img = downscale(decode(buffer));
  const { w, h, data } = img;
  if (w < 16 || h < 16) throw new Error('TOO_SMALL');
  const n = w * h;
  const H = new Float32Array(n), S = new Float32Array(n), V = new Float32Array(n), G = new Float32Array(n), G2 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [hh, ss, vv] = hsv(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    H[i] = hh; S[i] = ss; V[i] = vv;
    G[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    G2[i] = G[i] * G[i];
  }
  const mean = boxMean(G, w, h, 9), mean2 = boxMean(G2, w, h, 9);
  const tex = new Float32Array(n);
  for (let i = 0; i < n; i++) tex[i] = Math.sqrt(Math.max(0, mean2[i] - mean[i] * mean[i]));
  // Edge map (Sobel magnitude) as a stand-in for Canny, then local edge density.
  const edges = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = (yy: number, xx: number) => G[yy * w + xx];
    const gx = -p(y - 1, x - 1) - 2 * p(y, x - 1) - p(y + 1, x - 1) + p(y - 1, x + 1) + 2 * p(y, x + 1) + p(y + 1, x + 1);
    const gy = -p(y - 1, x - 1) - 2 * p(y - 1, x) - p(y - 1, x + 1) + p(y + 1, x - 1) + 2 * p(y + 1, x) + p(y + 1, x + 1);
    edges[y * w + x] = Math.hypot(gx, gy) > 90 ? 1 : 0;
  }
  const density = boxMean(edges, w, h, 15);

  const water = new Uint8Array(n), fire = new Uint8Array(n), char = new Uint8Array(n), debris = new Uint8Array(n), excluded = new Uint8Array(n);
  const topRows = Math.floor(h * 0.4);
  for (let i = 0; i < n; i++) {
    const hh = H[i], ss = S[i], vv = V[i], t = tex[i], smooth = t < 14;
    const blue = hh >= 85 && hh <= 130 && ss >= 35 && vv >= 40 && t < 22;
    const muddy = hh >= 8 && hh <= 30 && ss >= 35 && ss <= 170 && vv >= 70 && vv <= 215 && smooth;
    water[i] = blue || muddy ? 1 : 0;
    fire[i] = (hh <= 30 || hh >= 165) && ss >= 120 && vv >= 190 ? 1 : 0;
    char[i] = vv <= 55 && ss <= 90 && t >= 6 ? 1 : 0;
    debris[i] = density[i] >= 0.22 && ss <= 70 && vv >= 60 && vv <= 220 && !water[i] ? 1 : 0;
    if (imageType === 'ground' && Math.floor(i / w) < topRows && vv >= 150 && smooth && ((hh >= 85 && hh <= 130) || ss <= 30)) excluded[i] = 1;
  }
  const masks = [clean(water, w, h), clean(fire, w, h, 3), clean(char, w, h), clean(debris, w, h)].map((m) => {
    for (let i = 0; i < n; i++) if (excluded[i]) m[i] = 0;
    return m;
  });
  const [mW, mF, mC, mD] = masks;
  const valid = Math.max(1, n - excluded.reduce((a, b) => a + b, 0));
  const pct = (m: Uint8Array) => Math.round((m.reduce((a, b) => a + b, 0) * 1000) / valid) / 10;
  const any = new Uint8Array(n);
  for (let i = 0; i < n; i++) any[i] = mW[i] | mF[i] | mC[i] | mD[i];
  const flood = pct(mW), fireP = pct(mF), charP = pct(mC), debrisP = pct(mD), damaged = pct(any);
  const severity = SEVERITY.find(([b]) => damaged < b)?.[1] ?? 'destroyed';

  // Overlay: same colours as the Python service (water blue, char purple, rubble yellow, flames red).
  const png = new PNG({ width: w, height: h });
  const colours: [Uint8Array, [number, number, number]][] = [[mW, [30, 140, 255]], [mC, [90, 30, 90]], [mD, [255, 210, 0]], [mF, [255, 0, 0]]];
  for (let i = 0; i < n; i++) {
    let r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    for (const [m, c] of colours) if (m[i]) { r = 0.55 * data[i * 4] + 0.45 * c[0]; g = 0.55 * data[i * 4 + 1] + 0.45 * c[1]; b = 0.55 * data[i * 4 + 2] + 0.45 * c[2]; }
    png.data[i * 4] = r; png.data[i * 4 + 1] = g; png.data[i * 4 + 2] = b; png.data[i * 4 + 3] = 255;
  }
  const overlay = PNG.sync.write(png).toString('base64');

  const findings: string[] = [];
  if (flood >= 5) findings.push(`About ${flood}% of the analysed area looks like water (possible flooding).`);
  if (fireP >= 1) findings.push(`About ${fireP}% of the area shows flame-like colours (possible active fire).`);
  if (charP >= 5) findings.push(`About ${charP}% of the area looks charred or burnt.`);
  if (debrisP >= 5) findings.push(`About ${debrisP}% of the area has rubble-like texture (possible collapsed structures or debris).`);
  if (excluded.some((x) => x)) findings.push('Sky-like pixels at the top of the photo were excluded from the calculation.');
  if (!findings.length) findings.push('No significant water, fire, char or rubble patterns were detected.');

  return {
    mode: 'heuristic',
    model_name: LOCAL_MODEL_NAME,
    is_trained_model: false,
    predicted_severity: severity,
    confidence: null,
    damaged_area_pct: damaged,
    flood_area_pct: flood,
    fire_area_pct: fireP,
    labels: [
      { label: 'water-like area', score: Math.round(flood * 10) / 1000 },
      { label: 'flame-like area', score: Math.round(fireP * 10) / 1000 },
      { label: 'charred area', score: Math.round(charP * 10) / 1000 },
      { label: 'rubble-like texture', score: Math.round(debrisP * 10) / 1000 },
    ],
    findings,
    report:
      `HEURISTIC analysis (built-in analyser, no trained model) of a ${imageType} image: ${damaged}% of the visible area shows water, fire, ` +
      `char or rubble-like patterns (water ${flood}%, fire ${fireP}%, char ${charP}%, rubble ${debrisP}%), which maps to the '${severity}' band. ` +
      `The Python AI service was not running, so the built-in analyser was used.`,
    overlay_png_base64: overlay,
    disclaimer:
      'Heuristic colour/texture analysis, not a trained damage-detection model. Percentages describe image pixels that look like water, fire, char or rubble; they can be wrong (e.g. blue roofs, shadows). A qualified person must review this assessment before it is used.',
    processing_ms: Date.now() - started,
  };
}
