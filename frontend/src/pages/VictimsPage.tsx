import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { HeartPulse, Plus, Search, Stethoscope, ShieldAlert, History, UserRound } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { useApiQuery, useDebounced } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { dateTime, PRIORITY_LABELS, titleCase, VULNERABILITY_LABELS } from '../lib/format';
import type { Priority, Victim } from '../lib/types';
import { Alert, Badge, Button, Card, DemoBadge, EmptyState, ErrorState, Field, Input, KeyValue, Loading, Modal, PageHeader, Select, StaleBanner, Table, Tabs, Textarea, severityTone } from '../components/ui';
import { PriorityExplanation, PriorityPreview, VictimFields, emptyVictim, validateVictim, victimPayload, type VictimFormValues } from '../components/forms';

const ASSISTANCE = ['registered', 'assistance_assigned', 'in_progress', 'assisted', 'closed'];
const MEDICAL = ['awaiting', 'in_treatment', 'treated', 'referred'];

export default function VictimsPage() {
  const { can, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [priority, setPriority] = useState<'all' | Priority>('all');
  const [status, setStatus] = useState('');
  const [medicalOnly, setMedicalOnly] = useState(user?.role === 'medical_team');
  const [search, setSearch] = useState('');
  const term = useDebounced(search.trim(), 300);
  const qs = new URLSearchParams();
  if (priority !== 'all') qs.set('priority', priority);
  if (status) qs.set('status', status);
  if (medicalOnly) qs.set('medical', 'true');
  if (term) qs.set('search', term);
  const list = useApiQuery<{ victims: Victim[] }>(`/api/victims?${qs}`, { live: ['victim'] });
  const all = useApiQuery<{ victims: Victim[] }>('/api/victims', { live: ['victim'] });
  const [showForm, setShowForm] = useState(false);
  const openId = params.get('id');

  const counts = (p: Priority) => all.data?.victims.filter((v) => v.priority === p && !['assisted', 'closed'].includes(v.assistance_status)).length;

  return (
    <div>
      <PageHeader
        title={user?.role === 'medical_team' ? 'Medical Emergencies' : 'Victim Registration & Prioritisation'}
        subtitle="Transparent rule-based priority recommendations. Humans make the final decision."
        icon={<HeartPulse size={22} />}
        actions={can('registerVictim') && <Button icon={<Plus size={15} />} onClick={() => setShowForm(true)}>Register affected household</Button>}
      />
      {list.stale && <StaleBanner lastUpdated={list.lastUpdated} error={list.error} onRetry={list.refetch} />}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(['P1', 'P2', 'P3', 'P4'] as Priority[]).map((p) => (
          <button key={p} onClick={() => setPriority(priority === p ? 'all' : p)} className={`rounded-2xl border bg-white p-4 text-left shadow-sm transition hover:shadow-md ${priority === p ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'}`}>
            <div className="flex items-center justify-between"><Badge tone={severityTone(p)} className="text-sm">{p}</Badge><span className="text-2xl font-bold tabular-nums">{counts(p) ?? '—'}</span></div>
            <p className="mt-2 text-xs text-slate-500">{PRIORITY_LABELS[p]} · open cases</p>
          </button>
        ))}
      </div>

      <Card bodyClassName="p-0 sm:p-0">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row lg:items-center">
          <Tabs value={priority} onChange={setPriority} tabs={[{ value: 'all', label: 'All' }, { value: 'P1', label: 'P1' }, { value: 'P2', label: 'P2' }, { value: 'P3', label: 'P3' }, { value: 'P4', label: 'P4' }]} />
          <div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input className="pl-9" placeholder="Search case ID, name or location" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search victims" /></div>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="lg:w-52" aria-label="Assistance status"><option value="">All statuses</option>{ASSISTANCE.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>
          {user?.role !== 'medical_team' && <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={medicalOnly} onChange={(e) => setMedicalOnly(e.target.checked)} className="h-4 w-4 rounded" /> Medical only</label>}
        </div>
        {list.error && !list.data && <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div>}
        {!list.data && !list.error ? <Loading /> : list.data && (
          <div className="px-4 sm:px-5">
            <Table head={['Priority', 'Case', 'Location', 'Household', 'Needs', 'Medical', 'Status', 'Registered']} empty={list.data.victims.length === 0 && <EmptyState title="No matching cases" message="Try a different filter or register a new household." />}>
              {list.data.victims.map((v) => (
                <tr key={v.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setParams({ id: v.id })}>
                  <td className="px-4 py-3 first:pl-4 sm:first:pl-5">
                    <div className="flex items-center gap-1.5"><Badge tone={severityTone(v.priority)}>{v.priority}</Badge>{v.priority_overridden && <Badge tone="violet" title={`Recommended ${v.recommended_priority}`}>override</Badge>}</div>
                    <span className="text-[11px] text-slate-400">score {v.priority_score}</span>
                  </td>
                  <td className="px-4 py-3"><p className="font-medium text-slate-800">{v.is_anonymous ? <span className="italic text-slate-500">Anonymous</span> : v.full_name}</p><p className="font-mono text-[11px] text-slate-500">{v.case_ref}</p></td>
                  <td className="max-w-[14rem] px-4 py-3"><p className="truncate">{v.location_name}</p><p className="truncate text-xs text-slate-500">{v.disaster_title ?? '—'}</p></td>
                  <td className="px-4 py-3 tabular-nums">{v.family_members}</td>
                  <td className="px-4 py-3 text-xs">
                    {v.trapped_or_unsafe && <Badge tone="red" className="mb-1">Trapped</Badge>}
                    <div className="flex flex-wrap gap-1">
                      {v.food_need !== 'none' && <Badge tone={v.food_need === 'high' ? 'orange' : 'slate'}>Food</Badge>}
                      {v.water_need !== 'none' && <Badge tone={v.water_need === 'high' ? 'orange' : 'slate'}>Water</Badge>}
                      {v.shelter_need !== 'none' && <Badge tone={v.shelter_need === 'urgent' ? 'orange' : 'slate'}>Shelter</Badge>}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">{v.medical_emergency === 'none' ? '—' : <><Badge tone={v.medical_emergency === 'critical' ? 'red' : v.medical_emergency === 'serious' ? 'orange' : 'slate'}>{titleCase(v.medical_emergency)}</Badge><p className="mt-0.5 text-slate-500">{titleCase(v.medical_status)}</p></>}</td>
                  <td className="px-4 py-3"><Badge tone={v.assistance_status === 'assisted' ? 'green' : v.assistance_status === 'registered' ? 'orange' : 'blue'}>{titleCase(v.assistance_status)}</Badge></td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">{dateTime(v.created_at)}<div className="mt-0.5"><DemoBadge show={v.is_demo} label="Demo" />{v.source === 'public_request' && <Badge tone="blue">Public request</Badge>}</div></td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>

      <RegisterModal open={showForm} onClose={() => setShowForm(false)} onSaved={(id) => { setShowForm(false); setParams({ id }); void list.refetch(); }} />
      <VictimDetail id={openId} onClose={() => setParams({})} />
    </div>
  );
}

function RegisterModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const [f, setF] = useState<VictimFormValues>(emptyVictim);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF(emptyVictim); setErrors({}); setError(null); } }, [open]);
  const submit = async () => {
    const e = validateVictim(f);
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ victim: Victim }>('/api/victims', { body: victimPayload(f) });
      onSaved(res.victim.id);
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Register affected household" size="xl" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy}>Register & prioritise</Button></>}>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_300px]">
        <VictimFields f={f} setF={setF} errors={errors} />
        <div className="space-y-3 lg:sticky lg:top-0 lg:self-start">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Recommended priority (live)</p>
          <PriorityPreview f={f} />
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      </div>
    </Modal>
  );
}

function VictimDetail({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { can } = useAuth();
  const q = useApiQuery<{ victim: Victim; history: any[] }>(id ? `/api/victims/${id}` : null, { live: ['victim'] });
  const v = q.data?.victim;
  const [override, setOverride] = useState<{ priority: Priority; reason: string }>({ priority: 'P1', reason: '' });
  const [medical, setMedical] = useState({ status: 'awaiting', notes: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => { if (v) { setOverride({ priority: v.priority, reason: '' }); setMedical({ status: v.medical_status === 'not_required' ? 'awaiting' : v.medical_status, notes: '' }); setError(null); setOk(null); } }, [v?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key: string, fn: () => Promise<unknown>, success: string) => {
    setBusy(key); setError(null); setOk(null);
    try { await fn(); setOk(success); await q.refetch(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };
  const canOverride = can('overridePriority') && v && (v.medical_emergency !== 'none' || can('updateVictim'));

  return (
    <Modal open={!!id} onClose={onClose} title={v ? `${v.case_ref}${v.is_anonymous ? ' · Anonymous' : ` · ${v.full_name}`}` : 'Case details'} size="xl">
      {!v && q.error && <ErrorState error={q.error} onRetry={q.refetch} />}
      {!v && !q.error && <Loading />}
      {v && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={severityTone(v.priority)} className="text-sm">{v.priority}: {PRIORITY_LABELS[v.priority]}</Badge>
              {v.priority_overridden && <Badge tone="violet">Overridden (recommended {v.recommended_priority})</Badge>}
              <DemoBadge show={v.is_demo} />
            </div>
            <KeyValue items={[
              ['Location', v.location_name],
              ['Coordinates', v.lat != null ? `${v.lat.toFixed(4)}, ${v.lng!.toFixed(4)}` : 'Not recorded'],
              ['Incident', v.disaster_title ?? 'Not linked'],
              ['Household size', v.family_members],
              ['Contact', v.contact_phone ?? 'Not provided'],
              ['Source', titleCase(v.source)],
              ['Food / water / shelter', `${titleCase(v.food_need)} / ${titleCase(v.water_need)} / ${titleCase(v.shelter_need)}`],
              ['Vulnerabilities', v.vulnerabilities.length ? v.vulnerabilities.map((x) => VULNERABILITY_LABELS[x] ?? x).join(', ') : 'None recorded'],
              ['Medical emergency', titleCase(v.medical_emergency)],
              ['Medical status', titleCase(v.medical_status)],
              ['Assistance status', titleCase(v.assistance_status)],
              ['Registered', dateTime(v.created_at)],
            ]} />
            {v.medical_notes && <Alert tone="info" title="Medical notes">{v.medical_notes}</Alert>}
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500"><ShieldAlert size={13} /> Why this recommendation?</p>
              <PriorityExplanation result={{ priority: v.recommended_priority, score: v.priority_score, reasons: v.priority_reasons }} />
            </div>
          </div>
          <div className="space-y-4">
            {ok && <Alert tone="success">{ok}</Alert>}
            {error && <Alert tone="error">{error}</Alert>}
            {can('updateVictim') && (
              <Card title="Assistance status" icon={<UserRound size={15} />}>
                <div className="flex gap-2">
                  <Select value={v.assistance_status} onChange={(e) => act('status', () => api(`/api/victims/${v.id}`, { method: 'PATCH', body: { assistance_status: e.target.value } }), 'Assistance status updated.')} aria-label="Assistance status">
                    {ASSISTANCE.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}
                  </Select>
                </div>
              </Card>
            )}
            {canOverride && (
              <Card title="Override priority" subtitle="Requires a recorded reason. Visible in the audit history." icon={<ShieldAlert size={15} />}>
                <div className="space-y-3">
                  <Field label="New priority">{(fid) => <Select id={fid} value={override.priority} onChange={(e) => setOverride((o) => ({ ...o, priority: e.target.value as Priority }))}>{(['P1', 'P2', 'P3', 'P4'] as Priority[]).map((p) => <option key={p} value={p}>{p}: {PRIORITY_LABELS[p]}</option>)}</Select>}</Field>
                  <Field label="Reason" required hint="At least 10 characters, e.g. what you observed in the field.">{(fid) => <Textarea id={fid} rows={2} value={override.reason} onChange={(e) => setOverride((o) => ({ ...o, reason: e.target.value }))} />}</Field>
                  <Button variant="secondary" loading={busy === 'override'} disabled={override.priority === v.priority || override.reason.trim().length < 10}
                    onClick={() => act('override', () => api(`/api/victims/${v.id}/override`, { body: { priority: override.priority, reason: override.reason.trim() } }), `Priority changed to ${override.priority}.`)}>Apply override</Button>
                </div>
              </Card>
            )}
            {can('updateMedical') && v.medical_emergency !== 'none' && (
              <Card title="Medical assistance" icon={<Stethoscope size={15} />}>
                <div className="space-y-3">
                  <Field label="Medical status">{(fid) => <Select id={fid} value={medical.status} onChange={(e) => setMedical((m) => ({ ...m, status: e.target.value }))}>{MEDICAL.map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>}</Field>
                  <Field label="Notes">{(fid) => <Textarea id={fid} rows={2} value={medical.notes} onChange={(e) => setMedical((m) => ({ ...m, notes: e.target.value }))} placeholder="Treatment given, referral hospital…" />}</Field>
                  <Button loading={busy === 'medical'} onClick={() => act('medical', () => api(`/api/victims/${v.id}/medical`, { body: { medical_status: medical.status, medical_notes: medical.notes || null } }), 'Medical status updated.')}>Update medical status</Button>
                </div>
              </Card>
            )}
            {q.data?.history && (
              <Card title="Priority history" icon={<History size={15} />} bodyClassName="p-0 sm:p-0">
                <ol className="divide-y divide-slate-100">
                  {q.data.history.map((h) => (
                    <li key={h.id} className="px-4 py-2.5 text-sm">
                      <div className="flex items-center gap-2">
                        <Badge tone={h.change_type === 'override' ? 'violet' : 'slate'}>{titleCase(h.change_type)}</Badge>
                        <span>{h.old_priority ? `${h.old_priority} → ` : ''}<b>{h.new_priority}</b></span>
                        <span className="ml-auto text-xs text-slate-400">{dateTime(h.created_at)}</span>
                      </div>
                      {h.override_reason && <p className="mt-1 text-xs text-slate-600">“{h.override_reason}”</p>}
                      <p className="text-[11px] text-slate-400">{h.changed_by_name ? `${h.changed_by_name} (${titleCase(h.changed_by_role)})` : 'System'}</p>
                    </li>
                  ))}
                </ol>
              </Card>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
