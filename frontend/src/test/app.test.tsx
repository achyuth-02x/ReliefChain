import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { api, ApiError, configureApi } from '../lib/api';
import { km, num, shortHash, timeAgo, titleCase, severityColor, COLORS } from '../lib/format';
import { emptyVictim, validateVictim, victimPayload, PriorityExplanation } from '../components/forms';
import { ErrorState, StaleBanner, Badge, ProgressBar } from '../components/ui';
import { AuthProvider } from '../lib/auth';
import LoginPage from '../pages/LoginPage';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('API client', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('adds the bearer token and returns JSON', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ok: 1 }));
    configureApi({ getToken: async () => 'tok', onUnauthorized: () => {} });
    expect(await api('/api/x')).toEqual({ ok: 1 });
    const headers = fetchMock.mock.calls[0][1]!.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer tok');
  });

  it('turns network failures into a clear message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(api('/api/x')).rejects.toMatchObject({ code: 'network', message: expect.stringMatching(/Cannot reach the server/) });
  });

  it('exposes server validation errors per field', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: { code: 'validation_error', message: 'Bad', details: [{ path: 'title', message: 'Too short' }] } }, 400));
    try {
      await api('/api/x', { body: {} });
      throw new Error('should fail');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).fieldErrors).toEqual({ title: 'Too short' });
    }
  });

  it('calls onUnauthorized for 401 responses', async () => {
    const onUnauthorized = vi.fn();
    configureApi({ getToken: async () => 'expired', onUnauthorized });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: { message: 'Session expired' } }, 401));
    await expect(api('/api/x')).rejects.toThrow('Session expired');
    expect(onUnauthorized).toHaveBeenCalled();
  });

  it('rejects responses that do not match the expected schema', async () => {
    const { z } = await import('zod');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ wrong: true }));
    await expect(api('/api/x', { schema: z.object({ user: z.string() }) })).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('rejects non-JSON success responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    await expect(api('/api/x')).rejects.toMatchObject({ code: 'bad_response' });
  });
});

describe('formatting helpers', () => {
  it('formats numbers, distances, labels and hashes', () => {
    expect(num(1234567)).toBe('12,34,567');
    expect(num(null)).toBe('—');
    expect(km(3.456)).toBe('3.46 km');
    expect(km(24.31)).toBe('24.3 km');
    expect(titleCase('in_transit')).toBe('In Transit');
    expect(shortHash('0x1234567890abcdef1234567890', 6)).toBe('0x1234…567890');
    expect(timeAgo(new Date(Date.now() - 5 * 60_000))).toBe('5 min ago');
    expect(severityColor('critical')).toBe(COLORS.critical);
  });
});

describe('victim form validation', () => {
  it('requires a name unless anonymous, a location and a sane household size', () => {
    expect(validateVictim(emptyVictim)).toMatchObject({ full_name: expect.any(String), location_name: expect.any(String) });
    expect(validateVictim({ ...emptyVictim, is_anonymous: true, location_name: 'Velachery', family_members: '0' })).toEqual({ family_members: 'Between 1 and 100.' });
    expect(validateVictim({ ...emptyVictim, full_name: 'A B', location_name: 'X Y', lat: '13' })).toHaveProperty('lat');
    expect(validateVictim({ ...emptyVictim, full_name: 'A B', location_name: 'X Y', lat: '13.1', lng: '80.2' })).toEqual({});
  });

  it('builds the API payload with nulls and numbers', () => {
    const p = victimPayload({ ...emptyVictim, is_anonymous: true, full_name: 'ignored', location_name: ' Camp ', family_members: '4', lat: '13.1', lng: '80.2' });
    expect(p).toMatchObject({ full_name: null, is_anonymous: true, location_name: 'Camp', family_members: 4, lat: 13.1, lng: 80.2, contact_phone: null });
  });
});

describe('UI components', () => {
  it('ErrorState shows the message and retries', async () => {
    const retry = vi.fn();
    render(<ErrorState error={new Error('Server down')} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(retry).toHaveBeenCalled();
  });

  it('StaleBanner tells the user the data is stale and why', () => {
    render(<StaleBanner lastUpdated={new Date(Date.now() - 120_000)} error={new Error('timeout')} />);
    expect(screen.getByRole('status')).toHaveTextContent(/Showing stale data/);
    expect(screen.getByRole('status')).toHaveTextContent(/timeout/);
  });

  it('PriorityExplanation lists every reason and states that nobody is denied help', () => {
    render(<PriorityExplanation result={{ priority: 'P1', score: 122, reasons: [{ label: 'Trapped or in immediate physical danger', points: 100, forcesPriority: 'P1' }, { label: 'No safe drinking water', points: 22 }] }} />);
    expect(screen.getByText('Trapped or in immediate physical danger')).toBeInTheDocument();
    expect(screen.getByText('always P1')).toBeInTheDocument();
    expect(screen.getByText('+22')).toBeInTheDocument();
    expect(screen.getByText(/no one is denied assistance/)).toBeInTheDocument();
  });

  it('ProgressBar clamps values and exposes ARIA state', () => {
    render(<><ProgressBar value={140} /><Badge tone="red">P1</Badge></>);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
    expect(screen.getByText('P1')).toBeInTheDocument();
  });
});

describe('login workflow', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('shows demo accounts in local mode, validates input and signs in', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/config')) return json({ mode: 'local', supabaseUrl: null, supabaseAnonKey: null, demoAccounts: true });
      if (url.endsWith('/api/auth/login')) return json({ token: 'jwt-token', user: {} });
      if (url.endsWith('/api/auth/me')) return json({ user: { id: 'u1', email: 'admin@relief.demo', full_name: 'Asha Menon', role: 'admin', relief_team_id: null, phone: null, is_active: true }, roleLabel: 'Administrator', permissions: ['manageUsers'] });
      return json({ error: { message: 'unexpected' } }, 404);
    });
    render(<MemoryRouter initialEntries={['/login']}><AuthProvider><LoginPage /></AuthProvider></MemoryRouter>);
    expect(await screen.findByText(/Demo accounts/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /admin@relief\.demo/i }));
    await userEvent.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith('/api/auth/me'))).toBe(true));
    expect(localStorage.getItem('reliefchain.token')).toBe('jwt-token');
  });

  it('shows a clear message when the backend is unreachable', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    render(<MemoryRouter initialEntries={['/login']}><AuthProvider><LoginPage /></AuthProvider></MemoryRouter>);
    expect(await screen.findByText('Backend unreachable')).toBeInTheDocument();
  });
});

describe('Digital twin helpers', () => {
  it('maps rainfall to the IMD 24-hour categories used by the simulator', async () => {
    const { imdBand, ACCESS_STYLE, DEFAULT_PARAMS } = await import('../components/twin/types');
    expect(imdBand(0).label).toBe('None');
    expect(imdBand(40).label).toBe('Moderate');
    expect(imdBand(64.5).label).toBe('Heavy');
    expect(imdBand(115.6).label).toBe('Very heavy');
    expect(imdBand(204.5).label).toBe('Extremely heavy');
    expect(Object.keys(ACCESS_STYLE)).toEqual(['road', 'detour', 'boat', 'helicopter', 'inaccessible', 'no_supply']);
    expect(DEFAULT_PARAMS).toMatchObject({ horizon_hours: 72, demand_multiplier: 1, rainfall_mm: 0 });
  });
});
