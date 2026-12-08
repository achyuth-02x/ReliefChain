import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search, ShieldCheck, ArrowLeft } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { dateTime, titleCase } from '../lib/format';
import { Alert, Badge, Button, Field, Input, KeyValue, severityTone } from '../components/ui';

export function PublicShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-full bg-navy-900 px-4 py-10">
      <div className="mx-auto max-w-lg">
        <Link to="/login" className="mb-6 inline-flex items-center gap-2 text-sm text-slate-300 hover:text-white"><ArrowLeft size={15} /> ReliefChain</Link>
        <div className="rounded-2xl bg-white p-6 shadow-2xl">
          <div className="mb-5 flex items-center gap-3">
            <div className="rounded-xl bg-blue-600 p-2 text-white"><ShieldCheck size={20} /></div>
            <div><h1 className="text-lg font-bold text-slate-900">{title}</h1><p className="text-xs text-slate-500">{subtitle}</p></div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export default function PublicTrackPage() {
  const [params] = useSearchParams();
  const [ref, setRef] = useState(params.get('ref') ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = ref.trim().toUpperCase();
    setResult(null);
    if (!/^REQ-[A-Z0-9]{5}-[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(value)) { setError('References look like REQ-XXXXX-XXXXX-XXXXX.'); return; }
    setBusy(true); setError(null);
    try { setResult(await api(`/api/public/track/${value}`)); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <PublicShell title="Track an assistance request" subtitle="Enter the secure reference ID you received">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Reference ID" error={error ?? undefined}>{(id) => <Input id={id} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="REQ-XXXXX-XXXXX-XXXXX" className="font-mono uppercase" autoCapitalize="characters" invalid={!!error} />}</Field>
        <Button type="submit" className="w-full" loading={busy} icon={<Search size={15} />}>Track request</Button>
      </form>
      {result && (
        <div className="mt-5 space-y-3 border-t border-slate-100 pt-5">
          <div className="flex items-center gap-2"><Badge tone={result.status === 'assisted' ? 'green' : result.status === 'registered' ? 'orange' : 'blue'}>{titleCase(result.status)}</Badge><Badge tone={severityTone(result.priority)}>{result.priority}: {result.priorityLabel}</Badge></div>
          <Alert tone={result.status === 'assisted' ? 'success' : 'info'}>{result.statusText}</Alert>
          <KeyValue items={[['Location', result.location], ['Incident', result.disaster ?? '—'], ['Medical status', titleCase(result.medicalStatus)], ['Submitted', dateTime(result.submittedAt)], ['Last updated', dateTime(result.lastUpdated)]]} />
          <p className="text-xs text-slate-500">For your privacy, personal details are not shown on this page.</p>
        </div>
      )}
    </PublicShell>
  );
}
