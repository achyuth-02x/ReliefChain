import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, LifeBuoy, Megaphone, Search, Copy, Check, Map as MapIcon, CloudSun } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { dateTime, titleCase } from '../lib/format';
import { Alert, Badge, Button, Card, EmptyState, Loading, Modal, PageHeader, severityTone } from '../components/ui';
import { DisasterFormModal, PriorityExplanation, VictimFields, emptyVictim, validateVictim, victimPayload, type VictimFormValues } from '../components/forms';

export default function PublicHomePage() {
  const { user } = useAuth();
  const requests = useApiQuery<{ requests: any[] }>('/api/public/my-requests', { live: ['victim'] });
  const reports = useApiQuery<{ reports: any[] }>('/api/public/my-reports', { live: ['disaster'] });
  const [requestOpen, setRequestOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [submitted, setSubmitted] = useState<{ reference: string; priority: string; recommendation: any } | null>(null);
  const [reported, setReported] = useState<string | null>(null);

  return (
    <div>
      <PageHeader title={`Hello, ${user?.full_name.split(' ')[0]}`} subtitle="Report a disaster, request assistance and track your requests" icon={<Home size={22} />} />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <button onClick={() => setRequestOpen(true)} className="flex items-center gap-4 rounded-2xl bg-red-600 p-5 text-left text-white shadow-lg shadow-red-600/20 transition hover:bg-red-700">
          <span className="rounded-xl bg-white/15 p-3"><LifeBuoy size={26} /></span>
          <span><span className="block text-lg font-bold">Request assistance</span><span className="text-sm text-red-100">Food, water, shelter or medical help for your household</span></span>
        </button>
        <button onClick={() => setReportOpen(true)} className="flex items-center gap-4 rounded-2xl bg-navy-900 p-5 text-left text-white shadow-lg transition hover:bg-navy-800">
          <span className="rounded-xl bg-white/10 p-3"><Megaphone size={26} /></span>
          <span><span className="block text-lg font-bold">Report a disaster</span><span className="text-sm text-slate-300">Tell authorities about flooding, fire, landslides and more</span></span>
        </button>
      </div>
      <Alert tone="warning" className="mt-4" title="In a life-threatening emergency, call 112 first.">This platform helps coordinate relief. It does not replace emergency services.</Alert>

      {reported && <Alert tone="success" className="mt-4">Report {reported} submitted. Authorities will verify it before it appears on the public map.</Alert>}

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="My assistance requests" actions={<Link to="/track" className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"><Search size={12} /> Track by reference</Link>} bodyClassName="p-0 sm:p-0">
          {!requests.data ? <Loading /> : requests.data.requests.length === 0 ? <EmptyState title="No requests yet" message="Submit a request and you will get a secure reference ID to track it." /> : (
            <ul className="divide-y divide-slate-100">
              {requests.data.requests.map((r) => (
                <li key={r.public_reference} className="px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold">{r.public_reference}</span>
                    <Badge tone={severityTone(r.priority)}>{r.priority}</Badge>
                    <Badge tone={r.assistance_status === 'assisted' ? 'green' : r.assistance_status === 'registered' ? 'orange' : 'blue'} className="ml-auto">{titleCase(r.assistance_status)}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{r.statusText}</p>
                  <p className="text-xs text-slate-400">{r.location_name} · {r.family_members} people · submitted {dateTime(r.created_at)} · updated {dateTime(r.updated_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="My disaster reports" bodyClassName="p-0 sm:p-0">
          {!reports.data ? <Loading /> : reports.data.reports.length === 0 ? <EmptyState title="No reports yet" /> : (
            <ul className="divide-y divide-slate-100">
              {reports.data.reports.map((r) => (
                <li key={r.code} className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
                  <span className="text-sm font-medium text-slate-800">{r.title}</span>
                  <span className="text-xs text-slate-500">{titleCase(r.disaster_type)} · {dateTime(r.created_at)}</span>
                  <Badge tone={r.status === 'reported' ? 'orange' : r.status === 'rejected' ? 'red' : 'green'} className="ml-auto">{r.status === 'reported' ? 'Awaiting verification' : titleCase(r.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Link to="/map" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md"><MapIcon className="text-blue-600" /><span><b className="block text-sm">Disaster map</b><span className="text-xs text-slate-500">Verified incidents, shelters, hospitals and relief camps</span></span></Link>
        <Link to="/weather" className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm hover:shadow-md"><CloudSun className="text-blue-600" /><span><b className="block text-sm">Weather & risk</b><span className="text-xs text-slate-500">Forecasts for affected regions</span></span></Link>
      </div>

      <RequestModal open={requestOpen} onClose={() => setRequestOpen(false)} onDone={(r) => { setRequestOpen(false); setSubmitted(r); void requests.refetch(); }} />
      <DisasterFormModal open={reportOpen} onClose={() => setReportOpen(false)} mode="public" onSaved={(r) => { setReported(r.report.code); void reports.refetch(); }} />
      <Modal open={!!submitted} onClose={() => setSubmitted(null)} title="Request submitted" footer={<Button onClick={() => setSubmitted(null)}>Done</Button>}>
        {submitted && <SubmittedView s={submitted} />}
      </Modal>
    </div>
  );
}

function SubmittedView({ s }: { s: { reference: string; recommendation: any } }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-4 text-center">
      <p className="text-sm text-slate-600">Save this secure reference ID. You can track your request with it at any time, even without signing in.</p>
      <p className="font-mono text-xl font-bold text-navy-900">{s.reference}</p>
      <Button size="sm" variant="secondary" icon={copied ? <Check size={13} /> : <Copy size={13} />} onClick={() => { void navigator.clipboard?.writeText(s.reference); setCopied(true); }}>{copied ? 'Copied' : 'Copy reference'}</Button>
      <div className="text-left"><PriorityExplanation result={s.recommendation} /></div>
    </div>
  );
}

function RequestModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (r: any) => void }) {
  const [f, setF] = useState<VictimFormValues>(emptyVictim);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const e = validateVictim(f);
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true); setError(null);
    try { const r = await api('/api/public/requests', { body: victimPayload(f) }); setF(emptyVictim); onDone(r); }
    catch (err) { if (err instanceof ApiError) setErrors(err.fieldErrors); setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Request assistance" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" onClick={submit} loading={busy}>Submit request</Button></>}>
      <VictimFields f={f} setF={setF} errors={errors} />
      {error && <Alert tone="error" className="mt-3">{error}</Alert>}
    </Modal>
  );
}
