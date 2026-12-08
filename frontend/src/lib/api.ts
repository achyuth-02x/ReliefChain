import type { z } from 'zod';

/** Base URL: empty = same origin (Vite proxies /api to the backend in development). */
export const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'error',
    public details?: { path: string; message: string }[] | Record<string, unknown>,
  ) {
    super(message);
  }

  /** Field-level messages from a validation error, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    if (!Array.isArray(this.details)) return {};
    return Object.fromEntries(this.details.map((d) => [d.path, d.message]));
  }
}

let tokenProvider: () => Promise<string | null> = async () => null;
let onUnauthorized: () => void = () => {};

export function configureApi(opts: { getToken: () => Promise<string | null>; onUnauthorized: () => void }) {
  tokenProvider = opts.getToken;
  onUnauthorized = opts.onUnauthorized;
}

export async function authHeader(): Promise<Record<string, string>> {
  const token = await tokenProvider();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
  schema?: z.ZodType;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Fetch wrapper: adds the token, handles timeouts, network failures and JSON errors uniformly. */
export async function api<T = any>(path: string, opts: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(await authHeader()) };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  // Manual timeout + caller signal (AbortSignal.any/timeout are missing in older Safari).
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, opts.timeoutMs ?? 30_000);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: controller.signal });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    if (timedOut) throw new ApiError(0, 'The server took too long to respond. Please try again.', 'timeout');
    throw new ApiError(0, 'Cannot reach the server. Check that the backend is running and your network connection.', 'network');
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }

  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    const e = (data as any)?.error;
    throw new ApiError(res.status, e?.message ?? `Request failed (HTTP ${res.status}).`, e?.code ?? 'http_error', e?.details);
  }
  if (!isJson) throw new ApiError(res.status, 'The server returned an unexpected response.', 'bad_response');
  if (opts.schema) {
    const parsed = opts.schema.safeParse(data);
    if (!parsed.success) {
      console.error('Response validation failed for', path, parsed.error.issues);
      throw new ApiError(res.status, 'The server returned data in an unexpected format.', 'invalid_response');
    }
    return parsed.data as T;
  }
  return data as T;
}

/** Downloads a protected file (e.g. CSV export) with the auth header. */
export async function download(path: string, filename: string) {
  const res = await fetch(`${API_BASE}${path}`, { headers: await authHeader() });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, (data as any)?.error?.message ?? 'Download failed.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Loads a protected image as an object URL. */
export async function fetchImageUrl(path: string): Promise<string> {
  const res = await fetch(`${API_BASE}/api/files/${path}`, { headers: await authHeader() });
  if (!res.ok) throw new ApiError(res.status, 'Image unavailable.');
  return URL.createObjectURL(await res.blob());
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.');
