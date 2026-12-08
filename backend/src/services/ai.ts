import { z } from 'zod';
import { unavailable, HttpError, badRequest } from '../utils/errors.js';
import { analyseLocally, LOCAL_MODEL_NAME } from './localAnalyzer.js';

const severity = z.enum(['none', 'minor', 'moderate', 'severe', 'destroyed', 'unknown']);
const pct = z.number().min(0).max(100).nullable();

export const aiResultSchema = z.object({
  mode: z.enum(['model', 'heuristic']),
  model_name: z.string(),
  is_trained_model: z.boolean(),
  predicted_severity: severity,
  confidence: z.number().min(0).max(1).nullable(),
  damaged_area_pct: pct,
  flood_area_pct: pct,
  fire_area_pct: pct,
  labels: z.array(z.object({ label: z.string(), score: z.number() })),
  findings: z.array(z.string()),
  report: z.string(),
  overlay_png_base64: z.string().nullable(),
  disclaimer: z.string(),
  processing_ms: z.number().optional(),
});
export type AiResult = z.infer<typeof aiResultSchema>;

const healthSchema = z.object({
  status: z.string(),
  mode: z.enum(['model', 'heuristic']),
  model_name: z.string(),
  model_loaded: z.boolean(),
  model_error: z.string().nullable().optional(),
  version: z.string().optional(),
});

type Fetch = typeof fetch;

export class AiClient {
  constructor(
    private baseUrl: string,
    private timeoutMs: number,
    private fetchImpl: Fetch = fetch,
    /** Use the built-in Node.js analyser when the Python service is not running. */
    private fallback = true,
  ) {}

  private offlineStatus(message: string) {
    if (!this.fallback) return { online: false as const, message };
    return {
      online: true as const,
      fallback: true as const,
      status: 'fallback',
      mode: 'heuristic' as const,
      model_name: LOCAL_MODEL_NAME,
      model_loaded: false,
      model_error: null,
      message: `${message} Using the built-in analyser instead (same colour/texture method; JPEG and PNG only).`,
    };
  }

  async health() {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return this.offlineStatus(`Python AI service responded with HTTP ${res.status}.`);
      const parsed = healthSchema.safeParse(await res.json());
      if (!parsed.success) return this.offlineStatus('Python AI service returned an unexpected health response.');
      return { online: true as const, fallback: false as const, ...parsed.data };
    } catch {
      return this.offlineStatus(`Python AI service is not running at ${this.baseUrl}.`);
    }
  }

  private local(file: { buffer: Buffer }, imageType: string): AiResult {
    try {
      return analyseLocally(file.buffer, imageType);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg === 'UNSUPPORTED_FORMAT') throw badRequest('The built-in analyser supports JPEG and PNG. Convert the image, or start the Python AI service ("npm run dev:ai") for WebP.');
      if (msg === 'TOO_SMALL') throw badRequest('The image is too small to analyse (minimum 16x16 pixels).');
      throw badRequest('The image could not be decoded. Try another JPEG or PNG file.');
    }
  }

  async analyze(file: { buffer: Buffer; originalname: string; mimetype: string }, imageType: string): Promise<AiResult> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }), file.originalname);
    form.append('image_type', imageType);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/analyze`, { method: 'POST', body: form, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      const timedOut = (err as Error).name === 'TimeoutError';
      if (this.fallback && !timedOut) return this.local(file, imageType);
      throw unavailable(
        timedOut
          ? 'The AI service took too long to analyse the image. Try a smaller image.'
          : `The AI service is not running at ${this.baseUrl}. Start it with "npm run dev:ai", then try again.`,
      );
    }
    const body = await res.json().catch(() => null);
    if (!res.ok && res.status >= 500 && this.fallback) return this.local(file, imageType);
    if (!res.ok) {
      const detail = (body as any)?.detail;
      throw new HttpError(res.status >= 500 ? 502 : 400, typeof detail === 'string' ? detail : 'The AI service could not analyse this image.', 'ai_error');
    }
    const parsed = aiResultSchema.safeParse(body);
    if (!parsed.success) {
      if (this.fallback) return this.local(file, imageType);
      throw new HttpError(502, 'The AI service returned an invalid response.', 'ai_invalid_response');
    }
    return parsed.data;
  }
}
