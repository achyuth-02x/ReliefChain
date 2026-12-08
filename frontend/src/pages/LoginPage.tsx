import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, LogIn, UserPlus, MapPinned, Brain, Link2, PackageCheck, Search } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ApiError, errorMessage } from '../lib/api';
import { Alert, Button, Field, Input, Loading, Tabs } from '../components/ui';

const DEMO = [
  { email: 'admin@relief.demo', role: 'Administrator' },
  { email: 'authority@relief.demo', role: 'Disaster Mgmt Authority' },
  { email: 'relief@relief.demo', role: 'Relief Team (Chennai)' },
  { email: 'relief.odisha@relief.demo', role: 'Relief Team (Odisha)' },
  { email: 'medical@relief.demo', role: 'Medical Team' },
  { email: 'public@relief.demo', role: 'Public User' },
];

export default function LoginPage() {
  const { user, login, register, config, loading, configError, retryConfig } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ email: '', password: '', full_name: '', phone: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={(location.state as any)?.from ?? '/'} replace />;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const validate = () => {
    const e: Record<string, string> = {};
    if (!/^\S+@\S+\.\S+$/.test(form.email)) e.email = 'Enter a valid email address.';
    if (!form.password) e.password = 'Enter your password.';
    if (tab === 'register') {
      if (form.full_name.trim().length < 2) e.full_name = 'Enter your full name.';
      if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) e.password = 'At least 8 characters with a letter and a number.';
      if (form.phone && !/^[+\d][\d\s-]{6,19}$/.test(form.phone)) e.phone = 'Enter a valid phone number.';
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (!validate()) return;
    setBusy(true);
    try {
      if (tab === 'login') await login(form.email.trim(), form.password);
      else {
        const r = await register({ email: form.email.trim(), password: form.password, full_name: form.full_name.trim(), phone: form.phone.trim() || undefined });
        if (r.needsConfirmation) { setInfo('Check your email to confirm your account, then sign in.'); setTab('login'); return; }
      }
      navigate((location.state as any)?.from ?? '/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fieldErrors).length) setErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <div className="relative hidden flex-1 overflow-hidden bg-navy-900 p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full bg-blue-600/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 -left-20 h-96 w-96 rounded-full bg-red-500/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="rounded-xl bg-blue-600 p-2.5"><ShieldCheck size={24} /></div>
          <div>
            <p className="text-xl font-bold">ReliefChain</p>
            <p className="text-sm text-slate-400">Disaster Response Command Centre</p>
          </div>
        </div>
        <div className="relative max-w-lg">
          <h1 className="text-3xl font-bold leading-tight">AI, GIS and Blockchain for faster, fairer and transparent disaster relief.</h1>
          <div className="mt-8 grid grid-cols-2 gap-4 text-sm">
            {[
              [<Brain key="b" size={18} />, 'AI damage detection & transparent victim prioritisation'],
              [<MapPinned key="m" size={18} />, 'Live GIS map, weather forecasts and risk zones'],
              [<PackageCheck key="p" size={18} />, 'GPS-tracked deliveries with recipient confirmation'],
              [<Link2 key="l" size={18} />, 'Tamper-evident blockchain audit trail'],
            ].map(([icon, text], i) => (
              <div key={i} className="flex gap-2.5 rounded-xl bg-white/5 p-3 ring-1 ring-white/10"><span className="text-blue-400">{icon}</span><span className="text-slate-300">{text}</span></div>
            ))}
          </div>
        </div>
        <p className="relative text-xs text-slate-500">B.Tech Computer Science final-year project · Built with React, Node.js, PostgreSQL, FastAPI and Solidity</p>
      </div>

      <div className="flex flex-1 items-center justify-center bg-slate-50 p-5 sm:p-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-2 lg:hidden">
            <div className="rounded-xl bg-blue-600 p-2 text-white"><ShieldCheck size={20} /></div>
            <p className="text-lg font-bold">ReliefChain</p>
          </div>
          <h2 className="text-2xl font-bold text-slate-900">{tab === 'login' ? 'Welcome back' : 'Create a public account'}</h2>
          <p className="mt-1 text-sm text-slate-500">{tab === 'login' ? 'Sign in to the disaster response platform.' : 'Report incidents and request assistance. Staff roles are assigned by an administrator.'}</p>

          {loading ? <Loading /> : configError ? (
            <Alert tone="error" title="Backend unreachable" className="mt-6">{configError} <button className="ml-1 underline" onClick={retryConfig}>Retry</button></Alert>
          ) : (
            <>
              <div className="mt-6"><Tabs value={tab} onChange={(v) => { setTab(v); setErrors({}); setError(null); }} tabs={[{ value: 'login', label: 'Sign in' }, { value: 'register', label: 'Register' }]} /></div>
              <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
                {tab === 'register' && (
                  <Field label="Full name" required error={errors.full_name}>{(id) => <Input id={id} value={form.full_name} onChange={set('full_name')} autoComplete="name" invalid={!!errors.full_name} />}</Field>
                )}
                <Field label="Email" required error={errors.email}>{(id) => <Input id={id} type="email" value={form.email} onChange={set('email')} autoComplete="email" invalid={!!errors.email} />}</Field>
                <Field label="Password" required error={errors.password} hint={tab === 'register' ? 'At least 8 characters with a letter and a number.' : undefined}>
                  {(id) => <Input id={id} type="password" value={form.password} onChange={set('password')} autoComplete={tab === 'login' ? 'current-password' : 'new-password'} invalid={!!errors.password} />}
                </Field>
                {tab === 'register' && (
                  <Field label="Phone (optional)" error={errors.phone}>{(id) => <Input id={id} type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" invalid={!!errors.phone} />}</Field>
                )}
                {error && <Alert tone="error">{error}</Alert>}
                {info && <Alert tone="success">{info}</Alert>}
                <Button type="submit" className="w-full" loading={busy} icon={tab === 'login' ? <LogIn size={16} /> : <UserPlus size={16} />}>
                  {tab === 'login' ? 'Sign in' : 'Create account'}
                </Button>
              </form>

              {config?.mode === 'local' && config.demoAccounts && tab === 'login' && (
                <div className="mt-6 rounded-xl border border-violet-200 bg-violet-50/60 p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-violet-700">Demo accounts · password Demo@1234</p>
                  <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {DEMO.map((d) => (
                      <button key={d.email} type="button" onClick={() => setForm((f) => ({ ...f, email: d.email, password: 'Demo@1234' }))} className="rounded-lg bg-white px-2.5 py-1.5 text-left text-xs ring-1 ring-violet-200 hover:ring-violet-400">
                        <span className="block font-medium text-slate-800">{d.role}</span>
                        <span className="text-slate-500">{d.email}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {config?.mode === 'supabase' && <p className="mt-4 text-center text-xs text-slate-500">Secured by Supabase Auth</p>}
            </>
          )}
          <div className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
            <Link to="/track" className="inline-flex items-center gap-1 text-blue-700 hover:underline"><Search size={14} /> Track a request</Link>
            <Link to="/confirm-delivery" className="inline-flex items-center gap-1 text-blue-700 hover:underline"><PackageCheck size={14} /> Confirm a delivery</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
