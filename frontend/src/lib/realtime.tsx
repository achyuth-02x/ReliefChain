import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE } from './api';
import { useAuth } from './auth';

export interface ChangeEvent {
  entity: string;
  action: 'created' | 'updated' | 'deleted';
  id?: string;
  at: string;
}

type Status = 'connecting' | 'live' | 'offline';
type Listener<T> = (payload: T) => void;

interface RealtimeState {
  status: Status;
  lastEventAt: Date | null;
  subscribe: <T = unknown>(event: string, fn: Listener<T>) => () => void;
}

const RealtimeContext = createContext<RealtimeState>({ status: 'offline', lastEventAt: null, subscribe: () => () => {} });

/**
 * One Socket.IO connection per signed-in session, shared by every page.
 * Resilience:
 *  - retries after server-side rejections (which Socket.IO does not retry by itself)
 *  - in development, if the Vite proxy cannot carry the connection, connects to the
 *    backend directly on port 4000
 *  - while offline, pages keep refreshing on a timer (see useLiveRefresh)
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user, getToken } = useAuth();
  const [status, setStatus] = useState<Status>('offline');
  const [lastEventAt, setLastEventAt] = useState<Date | null>(null);
  const listeners = useRef(new Map<string, Set<Listener<any>>>());

  useEffect(() => {
    if (!user) return;
    let disposed = false;
    let socket: Socket | null = null;
    let failures = 0;
    let usingDirect = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const directUrl =
      !API_BASE && import.meta.env.DEV && typeof window !== 'undefined'
        ? `${window.location.protocol}//${window.location.hostname}:${import.meta.env.VITE_BACKEND_PORT ?? 4000}`
        : null;

    const connect = (url: string | undefined) => {
      socket?.close();
      setStatus('connecting');
      const s = io(url, {
        path: '/socket.io',
        auth: (cb) => { void getToken().then((token) => cb({ token: token ?? '' })); },
        transports: ['websocket', 'polling'],
        reconnectionDelayMax: 10_000,
        timeout: 10_000,
      });
      socket = s;
      s.on('connect', () => { if (!disposed) { failures = 0; setStatus('live'); } });
      s.on('disconnect', (reason) => {
        if (disposed) return;
        setStatus('offline');
        if (reason === 'io server disconnect') retryTimer = setTimeout(() => s.connect(), 3000);
      });
      s.on('connect_error', (err) => {
        if (disposed) return;
        setStatus('offline');
        failures++;
        // Proxy trouble in development: try the backend directly once.
        if (failures >= 2 && directUrl && !usingDirect) {
          usingDirect = true;
          failures = 0;
          connect(directUrl);
          return;
        }
        // Rejected by the server (e.g. token not ready): Socket.IO will not retry, so we do.
        if (err.message === 'unauthorized' || !s.active) {
          clearTimeout(retryTimer);
          retryTimer = setTimeout(() => !disposed && s.connect(), 5000);
        }
      });
      s.onAny((event, payload) => {
        setLastEventAt(new Date());
        listeners.current.get(event)?.forEach((fn) => fn(payload));
      });
    };

    connect(API_BASE || undefined);
    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      socket?.close();
      setStatus('offline');
    };
  }, [user, getToken]);

  const subscribe = <T,>(event: string, fn: Listener<T>) => {
    if (!listeners.current.has(event)) listeners.current.set(event, new Set());
    listeners.current.get(event)!.add(fn);
    return () => {
      listeners.current.get(event)?.delete(fn);
    };
  };

  return <RealtimeContext.Provider value={{ status, lastEventAt, subscribe }}>{children}</RealtimeContext.Provider>;
}

export const useRealtime = () => useContext(RealtimeContext);

/**
 * Calls `onChange` (debounced) whenever the server reports a change to one of `entities`.
 * If live updates are disconnected, it refreshes every 30 seconds instead.
 */
export function useLiveRefresh(entities: string[], onChange: () => void, delayMs = 400) {
  const { subscribe, status } = useRealtime();
  const fn = useRef(onChange);
  fn.current = onChange;
  const key = entities.join(',');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsub = subscribe<ChangeEvent>('data:changed', (e) => {
      if (!key.split(',').includes(e.entity)) return;
      clearTimeout(timer);
      timer = setTimeout(() => fn.current(), delayMs);
    });
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, [key, subscribe, delayMs]);

  useEffect(() => {
    if (!key || status === 'live') return;
    const t = setInterval(() => fn.current(), 30_000);
    return () => clearInterval(t);
  }, [key, status]);
}
