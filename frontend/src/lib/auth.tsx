import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { api, configureApi } from './api';
import type { Permission, Role, User } from './types';

const TOKEN_KEY = 'reliefchain.token';

const meSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    full_name: z.string(),
    role: z.enum(['admin', 'authority', 'relief_team', 'medical_team', 'public']),
    relief_team_id: z.string().nullable(),
    phone: z.string().nullable(),
    is_active: z.boolean(),
  }),
  roleLabel: z.string(),
  permissions: z.array(z.string()),
});

const configSchema = z.object({
  mode: z.enum(['local', 'supabase']),
  supabaseUrl: z.string().nullable(),
  supabaseAnonKey: z.string().nullable(),
  demoAccounts: z.boolean(),
});
export type AuthConfig = z.infer<typeof configSchema>;

interface AuthState {
  user: User | null;
  roleLabel: string;
  permissions: Set<Permission>;
  config: AuthConfig | null;
  loading: boolean;
  configError: string | null;
  can: (p: Permission) => boolean;
  hasRole: (...roles: Role[]) => boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; password: string; full_name: string; phone?: string }) => Promise<{ needsConfirmation: boolean }>;
  logout: () => Promise<void>;
  getToken: () => Promise<string | null>;
  refresh: () => Promise<void>;
  retryConfig: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

function storage() {
  try {
    return window.localStorage;
  } catch {
    return null; // private mode / blocked storage: session lives in memory only
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [roleLabel, setRoleLabel] = useState('');
  const [permissions, setPermissions] = useState<Set<Permission>>(new Set());
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const memToken = useRef<string | null>(storage()?.getItem(TOKEN_KEY) ?? null);
  const supabase = useRef<SupabaseClient | null>(null);

  const getToken = useCallback(async () => {
    if (supabase.current) {
      const { data } = await supabase.current.auth.getSession();
      return data.session?.access_token ?? null;
    }
    return memToken.current;
  }, []);

  const clear = useCallback(() => {
    memToken.current = null;
    storage()?.removeItem(TOKEN_KEY);
    setUser(null);
    setPermissions(new Set());
  }, []);

  const loadMe = useCallback(async () => {
    if (!(await getToken())) {
      clear();
      return;
    }
    try {
      const me = await api('/api/auth/me', { schema: meSchema });
      setUser(me.user as User);
      setRoleLabel(me.roleLabel);
      setPermissions(new Set(me.permissions as Permission[]));
    } catch {
      clear();
    }
  }, [clear, getToken]);

  useEffect(() => {
    configureApi({ getToken, onUnauthorized: () => clear() });
  }, [getToken, clear]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setConfigError(null);
      try {
        const cfg = await api('/api/auth/config', { schema: configSchema, timeoutMs: 10_000 });
        if (cancelled) return;
        setConfig(cfg);
        if (cfg.mode === 'supabase' && cfg.supabaseUrl && cfg.supabaseAnonKey && !supabase.current) {
          const { createClient } = await import('@supabase/supabase-js');
          supabase.current = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
          supabase.current.auth.onAuthStateChange((event) => {
            if (event === 'SIGNED_OUT') clear();
          });
        }
        await loadMe();
      } catch (err) {
        if (!cancelled) setConfigError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, loadMe, clear]);

  const login = useCallback(async (email: string, password: string) => {
    if (supabase.current) {
      const { error } = await supabase.current.auth.signInWithPassword({ email, password });
      if (error) throw new Error(error.message);
    } else {
      const res = await api<{ token: string }>('/api/auth/login', { body: { email, password } });
      memToken.current = res.token;
      storage()?.setItem(TOKEN_KEY, res.token);
    }
    await loadMe();
  }, [loadMe]);

  const register = useCallback(async (input: { email: string; password: string; full_name: string; phone?: string }) => {
    if (supabase.current) {
      const { data, error } = await supabase.current.auth.signUp({ email: input.email, password: input.password, options: { data: { full_name: input.full_name } } });
      if (error) throw new Error(error.message);
      if (!data.session) return { needsConfirmation: true };
    } else {
      const res = await api<{ token: string }>('/api/auth/register', { body: input });
      memToken.current = res.token;
      storage()?.setItem(TOKEN_KEY, res.token);
    }
    await loadMe();
    return { needsConfirmation: false };
  }, [loadMe]);

  const logout = useCallback(async () => {
    if (supabase.current) await supabase.current.auth.signOut();
    clear();
  }, [clear]);

  const value = useMemo<AuthState>(
    () => ({
      user,
      roleLabel,
      permissions,
      config,
      loading,
      configError,
      can: (p) => permissions.has(p),
      hasRole: (...roles) => !!user && roles.includes(user.role),
      login,
      register,
      logout,
      getToken,
      refresh: loadMe,
      retryConfig: () => setAttempt((n) => n + 1),
    }),
    [user, roleLabel, permissions, config, loading, configError, login, register, logout, getToken, loadMe],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
