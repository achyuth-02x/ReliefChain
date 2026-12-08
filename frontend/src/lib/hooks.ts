import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import { useLiveRefresh } from './realtime';

export interface QueryState<T> {
  data: T | undefined;
  error: ApiError | Error | null;
  loading: boolean;
  /** True when a refresh failed but older data is still shown. */
  stale: boolean;
  lastUpdated: Date | null;
  refetch: () => Promise<void>;
}

/**
 * Loads JSON from the API. On refresh failure the previous data is kept and marked
 * stale, so the UI never silently swaps real data for placeholders.
 */
export function useApiQuery<T = any>(path: string | null, opts: { live?: string[]; intervalMs?: number } = {}): QueryState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<ApiError | Error | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const controller = useRef<AbortController | null>(null);
  const hasData = useRef(false);

  const load = useCallback(async () => {
    if (!path) return;
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    if (!hasData.current) setLoading(true);
    try {
      const result = await api<T>(path, { signal: c.signal });
      if (c.signal.aborted) return;
      setData(result);
      hasData.current = true;
      setError(null);
      setLastUpdated(new Date());
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      setError(err as Error);
    } finally {
      if (!c.signal.aborted) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    hasData.current = false;
    setData(undefined);
    void load();
    return () => controller.current?.abort();
  }, [load]);

  useEffect(() => {
    if (!opts.intervalMs) return;
    const t = setInterval(() => void load(), opts.intervalMs);
    return () => clearInterval(t);
  }, [load, opts.intervalMs]);

  useLiveRefresh(opts.live ?? [], () => void load());

  return { data, error, loading, stale: !!error && data !== undefined, lastUpdated, refetch: load };
}

/** Wraps a mutation with pending + error state. */
export function useMutation<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setPending(true);
      setError(null);
      try {
        return await fn(...args);
      } catch (err) {
        setError(err as Error);
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, setError };
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const fn = () => setMatches(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, [query]);
  return matches;
}
