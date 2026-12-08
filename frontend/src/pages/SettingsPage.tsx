import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Settings, Server, Database, Brain, Link2, CloudSun, KeyRound, Radio, ShieldCheck, RotateCcw, Save, UserRound } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { useRealtime } from '../lib/realtime';
import { dateTime, timeAgo, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, ErrorState, Input, KeyValue, Loading, PageHeader, Tabs, cx } from '../components/ui';

function StatusRow({ icon, name, ok, detail, state }: { icon: ReactNode; name: string; ok: boolean | null; detail: string; state: string }) {
  return (
    <li className="flex items-start gap-3 py-3">
      <span className="rounded-lg bg-slate-100 p-2 text-slate-600">{icon}</span>
      <div className="min-w-0 flex-1"><p className="text-sm font-medium text-slate-800">{name}</p><p className="text-xs text-slate-500">{detail}</p></div>
      <Badge tone={ok === true ? 'green' : ok === false ? 'red' : 'orange'}>{state}</Badge>
    </li>
  );
}

export default function SettingsPage() {
  const { user, roleLabel, permissions, can, config } = useAuth();
  const isStaff = user?.role !== 'public';
  const [tab, setTab] = useState<'system' | 'priority' | 'risk' | 'profile'>(isStaff ? 'system' : 'profile');
  const q = useApiQuery<any>(isStaff ? '/api/settings' : null, { live: ['settings'] });
  const { status: rt } = useRealtime();
  const s = q.data?.system;

  return (
    <div>
      <PageHeader title="Settings" subtitle="System status, configurable rules and your profile" icon={<Settings size={22} />} />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[...(isStaff ? [{ value: 'system' as const, label: 'System status' }, { value: 'priority' as const, label: 'Priority rules' }, { value: 'risk' as const, label: 'Risk thresholds' }] : []), { value: 'profile' as const, label: 'My profile' }]} /></div>

      {tab === 'profile' && (
        <Card title="My profile" icon={<UserRound size={15} />} className="max-w-2xl">
          <KeyValue items={[['Name', user?.full_name], ['Email', user?.email], ['Role', roleLabel], ['Phone', user?.phone ?? '—'], ['Sign-in method', config?.mode === 'supabase' ? 'Supabase Auth' : 'Local account (JWT)'], ['Live updates', titleCase(rt)]]} />
          <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Your permissions</p>
          <div className="mt-2 flex flex-wrap gap-1.5">{[...permissions].map((p) => <Badge key={p} tone="blue">{p.replace(/([A-Z])/g, ' $1').toLowerCase()}</Badge>)}</div>
        </Card>
      )}

      {isStaff && tab !== 'profile' && !q.data && (q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : <Loading />)}

      {tab === 'system' && s && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Subsystems" icon={<Server size={15} />} actions={<Button size="sm" variant="secondary" onClick={() => q.refetch()}>Re-check</Button>}>
            <ul className="divide-y divide-slate-100">
              <StatusRow icon={<Database size={16} />} name="Database" ok={s.database.ok} state={s.database.ok ? 'Connected' : 'Error'} detail={`${s.database.description}${s.database.kind === 'pglite' ? ' (set DATABASE_URL to use Supabase)' : ''}`} />
              <StatusRow icon={<KeyRound size={16} />} name="Authentication" ok={!s.auth.jwtSecretGenerated} state={s.auth.mode === 'supabase' ? 'Supabase Auth' : 'Local JWT'} detail={s.auth.jwtSecretGenerated ? 'JWT_SECRET is not set; sessions reset when the backend restarts.' : 'Role-based access with database-backed roles.'} />
              <StatusRow icon={<Brain size={16} />} name="AI analysis" ok={s.ai.online ? true : false} state={!s.ai.online ? 'Offline' : s.ai.fallback ? 'Built-in' : s.ai.mode === 'model' ? 'Model' : 'Heuristic'} detail={!s.ai.online ? s.ai.message : s.ai.fallback ? s.ai.message : `${s.ai.model_name}${s.ai.model_error ? ` · ${s.ai.model_error}` : ''}`} />
              <StatusRow icon={<Link2 size={16} />} name="Blockchain" ok={s.blockchain.state === 'connected' ? true : s.blockchain.state === 'disabled' ? null : false} state={titleCase(s.blockchain.state)} detail={s.blockchain.message} />
              <StatusRow icon={<CloudSun size={16} />} name="Weather (Open-Meteo)" ok={s.weather.lastFetch ? true : null} state={s.weather.lastFetch ? 'Data cached' : 'No data yet'} detail={s.weather.lastFetch ? `Last fetch ${dateTime(s.weather.lastFetch)} (${timeAgo(s.weather.lastFetch)}) · ${s.weather.cachedLocations} locations` : 'Forecasts are fetched for active incidents on startup and every 30 minutes.'} />
              <StatusRow icon={<Radio size={16} />} name="Realtime (WebSocket)" ok={rt === 'live'} state={titleCase(rt)} detail={`${s.realtime.connectedClients} connected client(s)`} />
            </ul>
          </Card>
          <Card title="Security & privacy" icon={<ShieldCheck size={15} />}>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-700">
              <li>API keys and the database service key live only in the backend <code>.env</code>; the browser only receives public values.</li>
              <li>Row Level Security is enabled on every table for direct database access.</li>
              <li>Only hashes and non-sensitive codes are written to the blockchain. No names, contacts or photos.</li>
              <li>Uploaded photos are served only to authorised staff.</li>
              <li>Recipient confirmation codes are stored as bcrypt hashes and lock after 5 wrong attempts.</li>
              <li>Demo features (seed data, GPS replay): <b>{s.demoFeatures ? 'enabled' : 'disabled'}</b>. Demo records carry a “Demo” badge.</li>
            </ul>
            <p className="mt-4 text-xs text-slate-500">Backend v{s.version} · uptime {Math.round(s.uptimeSeconds / 60)} min</p>
          </Card>
        </div>
      )}

      {tab === 'priority' && q.data && <PriorityRulesEditor initial={q.data.priorityRules} defaults={q.data.defaults.priorityRules} editable={can('manageSettings')} onSaved={() => q.refetch()} />}
      {tab === 'risk' && q.data && <RiskEditor initial={q.data.riskThresholds} defaults={q.data.defaults.riskThresholds} disclaimer={q.data.riskDisclaimer} editable={can('manageSettings')} onSaved={() => q.refetch()} />}
    </div>
  );
}

function PriorityRulesEditor({ initial, defaults, editable, onSaved }: { initial: any; defaults: any; editable: boolean; onSaved: () => void }) {
  const [rules, setRules] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => setRules(initial), [initial]);
  const save = async (value = rules) => {
    setBusy('save'); setMsg(null);
    try { await api('/api/settings/priority-rules', { method: 'PUT', body: value }); setMsg({ tone: 'success', text: 'Rules saved. New registrations use them; use “Recalculate” to update open cases.' }); onSaved(); } catch (err) { setMsg({ tone: 'error', text: errorMessage(err) }); } finally { setBusy(null); }
  };
  return (
    <Card title="Victim priority rules" subtitle="Transparent, configurable scoring. Each matched rule adds points and is shown as a reason."
      actions={editable && <>
        <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => setRules(defaults)}>Defaults</Button>
        <Button size="sm" variant="secondary" loading={busy === 'recalc'} onClick={async () => { setBusy('recalc'); setMsg(null); try { const r = await api<any>('/api/victims/recalculate', { method: 'POST' }); setMsg({ tone: 'success', text: `Recalculated ${r.checked} open cases; ${r.changed} changed. Manual overrides were kept.` }); } catch (err) { setMsg({ tone: 'error', text: errorMessage(err) }); } finally { setBusy(null); } }}>Recalculate open cases</Button>
        <Button size="sm" icon={<Save size={13} />} loading={busy === 'save'} onClick={() => save()}>Save</Button>
      </>}>
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}
      <div className="mb-5 grid grid-cols-3 gap-3 sm:max-w-md">
        {(['P1', 'P2', 'P3'] as const).map((p) => (
          <label key={p} className="text-xs font-medium text-slate-700">{p} if score ≥
            <Input type="number" min={1} disabled={!editable} value={rules.thresholds[p]} onChange={(e) => setRules({ ...rules, thresholds: { ...rules.thresholds, [p]: Number(e.target.value) } })} className="mt-1" />
          </label>
        ))}
      </div>
      <p className="mb-2 text-xs text-slate-500">Below the P3 threshold → P4 (non-emergency). Rules marked “forces” always set that priority, whatever the score.</p>
      <div className="-mx-4 overflow-x-auto sm:-mx-5">
        <table className="min-w-full text-sm">
          <thead><tr className="border-b border-slate-200 bg-slate-50 text-left text-xs uppercase text-slate-500"><th className="px-4 py-2 sm:pl-5">On</th><th className="px-4 py-2">Rule</th><th className="px-4 py-2">Condition</th><th className="px-4 py-2">Points</th><th className="px-4 py-2">Forces</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {rules.rules.map((r: any, i: number) => (
              <tr key={r.id} className={cx(!r.enabled && 'opacity-50')}>
                <td className="px-4 py-2 sm:pl-5"><input type="checkbox" disabled={!editable} checked={r.enabled} onChange={(e) => { const next = [...rules.rules]; next[i] = { ...r, enabled: e.target.checked }; setRules({ ...rules, rules: next }); }} className="h-4 w-4" aria-label={`Enable ${r.label}`} /></td>
                <td className="px-4 py-2 font-medium text-slate-800">{r.label}</td>
                <td className="px-4 py-2 font-mono text-xs text-slate-500">{r.field} {r.operator} {String(r.value)}</td>
                <td className="px-4 py-2"><Input type="number" min={0} max={200} disabled={!editable} value={r.points} onChange={(e) => { const next = [...rules.rules]; next[i] = { ...r, points: Number(e.target.value) }; setRules({ ...rules, rules: next }); }} className="w-20" aria-label={`Points for ${r.label}`} /></td>
                <td className="px-4 py-2">{r.forcePriority ? <Badge tone="red">{r.forcePriority}</Badge> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function RiskEditor({ initial, defaults, disclaimer, editable, onSaved }: { initial: any; defaults: any; disclaimer: string; editable: boolean; onSaved: () => void }) {
  const [t, setT] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  useEffect(() => setT(initial), [initial]);
  const LABELS: Record<string, string> = { rain24hMm: 'Rainfall next 24 h (mm)', rain72hMm: 'Rainfall next 72 h (mm)', windGustKmh: 'Wind gusts next 48 h (km/h)', maxTempC: 'Max temperature next 72 h (°C)' };
  return (
    <Card title="Weather risk thresholds" subtitle="Bands used by the experimental risk estimate" actions={editable && <>
      <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => setT(defaults)}>Defaults (IMD-based)</Button>
      <Button size="sm" icon={<Save size={13} />} loading={busy} onClick={async () => { setBusy(true); setMsg(null); try { await api('/api/settings/risk-thresholds', { method: 'PUT', body: t }); setMsg({ tone: 'success', text: 'Thresholds saved. They apply to the next forecast refresh.' }); onSaved(); } catch (err) { setMsg({ tone: 'error', text: errorMessage(err) }); } finally { setBusy(false); } }}>Save</Button>
    </>}>
      {msg && <Alert tone={msg.tone} className="mb-4">{msg.text}</Alert>}
      <Alert tone="warning" className="mb-4">{disclaimer}</Alert>
      <div className="space-y-4">
        {Object.keys(LABELS).map((k) => (
          <div key={k} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
            <p className="text-sm font-medium text-slate-700">{LABELS[k]}</p>
            {(['moderate', 'high', 'critical'] as const).map((lvl) => (
              <label key={lvl} className="text-xs font-medium capitalize text-slate-600">{lvl} ≥
                <Input type="number" step="0.1" disabled={!editable} value={t[k][lvl]} onChange={(e) => setT({ ...t, [k]: { ...t[k], [lvl]: Number(e.target.value) } })} className="mt-1" />
              </label>
            ))}
          </div>
        ))}
      </div>
    </Card>
  );
}
