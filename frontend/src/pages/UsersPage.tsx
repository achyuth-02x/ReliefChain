import { useEffect, useState } from 'react';
import { Users, UserPlus, Search } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { dateTime, timeAgo } from '../lib/format';
import type { Role } from '../lib/types';
import { Alert, Badge, Button, Card, DemoBadge, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, StaleBanner, Table } from '../components/ui';

export const ROLE_LABELS: Record<Role, string> = { admin: 'Administrator', authority: 'Disaster Mgmt Authority', relief_team: 'Relief Team', medical_team: 'Medical Team', public: 'Public User' };
const ROLE_TONE: Record<Role, 'red' | 'blue' | 'orange' | 'green' | 'slate'> = { admin: 'red', authority: 'blue', relief_team: 'orange', medical_team: 'green', public: 'slate' };

export default function UsersPage() {
  const { user: me, config } = useAuth();
  const q = useApiQuery<{ users: any[] }>('/api/users', { live: ['user'] });
  const teams = useApiQuery<{ teams: any[] }>('/api/teams');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const update = async (id: string, body: Record<string, unknown>) => {
    setBusy(id); setError(null);
    try { await api(`/api/users/${id}`, { method: 'PATCH', body }); await q.refetch(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };
  const users = (q.data?.users ?? []).filter((u) => !search || `${u.full_name} ${u.email}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <PageHeader title="User Management" subtitle="Assign roles and control access. Self-registered users start as Public Users." icon={<Users size={22} />}
        actions={config?.mode === 'local' && <Button icon={<UserPlus size={15} />} onClick={() => setCreating(true)}>Create staff account</Button>} />
      {config?.mode === 'supabase' && <Alert tone="info" className="mb-4">Accounts are created through Supabase Auth sign-up. Assign the right role here after the person registers.</Alert>}
      {error && <Alert tone="error" className="mb-4">{error}</Alert>}
      {q.stale && <StaleBanner lastUpdated={q.lastUpdated} error={q.error} onRetry={q.refetch} />}
      <Card bodyClassName="p-0 sm:p-0">
        <div className="border-b border-slate-100 p-4"><div className="relative max-w-sm"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input className="pl-9" placeholder="Search name or email" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search users" /></div></div>
        {!q.data ? (q.error ? <div className="p-4"><ErrorState error={q.error} onRetry={q.refetch} /></div> : <Loading />) : (
          <div className="px-4 sm:px-5">
            <Table head={['User', 'Role', 'Relief team', 'Status', 'Last login', 'Created']}>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-3 first:pl-4 sm:first:pl-5"><p className="font-medium text-slate-800">{u.full_name} {u.id === me?.id && <Badge tone="blue">You</Badge>}</p><p className="text-xs text-slate-500">{u.email} <DemoBadge show={u.is_demo} label="Demo" /></p></td>
                  <td className="px-4 py-3">
                    <Select value={u.role} disabled={busy === u.id} onChange={(e) => update(u.id, e.target.value === 'relief_team' && !u.relief_team_id ? { role: e.target.value, relief_team_id: teams.data?.teams[0]?.id } : { role: e.target.value })} className="w-52" aria-label={`Role for ${u.full_name}`}>
                      {(Object.keys(ROLE_LABELS) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                    </Select>
                  </td>
                  <td className="px-4 py-3">
                    {u.role === 'relief_team' || u.role === 'medical_team' ? (
                      <Select value={u.relief_team_id ?? ''} disabled={busy === u.id} onChange={(e) => update(u.id, { relief_team_id: e.target.value || null })} className="w-56" aria-label="Team">
                        {u.role !== 'relief_team' && <option value="">No team</option>}
                        {teams.data?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </Select>
                    ) : <span className="text-xs text-slate-400">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    <button disabled={busy === u.id || u.id === me?.id} onClick={() => update(u.id, { is_active: !u.is_active })} className="disabled:cursor-not-allowed">
                      <Badge tone={u.is_active ? 'green' : 'red'}>{u.is_active ? 'Active' : 'Deactivated'}</Badge>
                    </button>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">{u.last_login_at ? timeAgo(u.last_login_at) : 'Never'}</td>
                  <td className="px-4 py-3 text-xs text-slate-500">{dateTime(u.created_at)}</td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Badges: <Badge tone={ROLE_TONE.admin}>Admin</Badge> manage everything · <Badge tone={ROLE_TONE.authority}>Authority</Badge> verify incidents, review AI, prioritise, approve allocations · <Badge tone={ROLE_TONE.relief_team}>Relief</Badge> deliveries & GPS · <Badge tone={ROLE_TONE.medical_team}>Medical</Badge> medical cases · <Badge>Public</Badge> report & request help.</p>
      <CreateUserModal open={creating} onClose={() => setCreating(false)} teams={teams.data?.teams ?? []} onCreated={() => { setCreating(false); void q.refetch(); }} />
    </div>
  );
}

function CreateUserModal({ open, onClose, teams, onCreated }: { open: boolean; onClose: () => void; teams: any[]; onCreated: () => void }) {
  const [f, setF] = useState({ full_name: '', email: '', password: '', role: 'relief_team' as Role, relief_team_id: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ full_name: '', email: '', password: '', role: 'relief_team', relief_team_id: teams[0]?.id ?? '' }); setErrors({}); setError(null); } }, [open, teams]);
  const submit = async () => {
    const e: Record<string, string> = {};
    if (f.full_name.trim().length < 2) e.full_name = 'Enter the full name.';
    if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = 'Enter a valid email.';
    if (f.password.length < 8 || !/[A-Za-z]/.test(f.password) || !/\d/.test(f.password)) e.password = 'At least 8 characters with a letter and a number.';
    if (f.role === 'relief_team' && !f.relief_team_id) e.relief_team_id = 'Choose a team.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true); setError(null);
    try { await api('/api/users', { body: { ...f, relief_team_id: f.relief_team_id || null } }); onCreated(); } catch (err) { if (err instanceof ApiError) setErrors(err.fieldErrors); setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Create staff account" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy}>Create account</Button></>}>
      <div className="space-y-3">
        <Field label="Full name" required error={errors.full_name}>{(id) => <Input id={id} value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} />}</Field>
        <Field label="Email" required error={errors.email}>{(id) => <Input id={id} type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Temporary password" required error={errors.password}>{(id) => <Input id={id} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />}</Field>
        <Field label="Role" required>{(id) => <Select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{(Object.keys(ROLE_LABELS) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</Select>}</Field>
        {(f.role === 'relief_team' || f.role === 'medical_team') && <Field label="Team" required={f.role === 'relief_team'} error={errors.relief_team_id}>{(id) => <Select id={id} value={f.relief_team_id} onChange={(e) => setF({ ...f, relief_team_id: e.target.value })}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
