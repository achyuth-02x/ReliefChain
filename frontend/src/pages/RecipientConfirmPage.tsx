import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PackageCheck, Camera, CheckCircle2 } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { dateTime, STATUS_LABELS } from '../lib/format';
import { Alert, Button, Field, Input, KeyValue, Textarea } from '../components/ui';
import { PublicShell } from './PublicTrackPage';

/** Receiving coordinator confirms a delivery with the one-time code (no account needed). */
export default function RecipientConfirmPage() {
  const [params] = useSearchParams();
  const [f, setF] = useState({ allocation_code: params.get('code') ?? '', code: '', quantity_received: '', recipient_label: '', notes: '' });
  const [delivery, setDelivery] = useState<any>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);

  const lookup = async () => {
    const code = f.allocation_code.trim().toUpperCase();
    if (!/^ALC-[A-Z0-9]{6}$/.test(code)) { setErrors({ allocation_code: 'Delivery codes look like ALC-7K2M9Q.' }); return; }
    setErrors({}); setError(null); setBusy(true);
    try { const r = await api(`/api/public/delivery/${code}`); setDelivery(r.delivery); setF((x) => ({ ...x, allocation_code: code, quantity_received: String(r.delivery.distributed_quantity ?? r.delivery.quantity) })); }
    catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!/^\d{6}$/.test(f.code.trim())) errs.code = 'Enter the 6-digit code.';
    if (!/^\d+$/.test(f.quantity_received)) errs.quantity_received = 'Enter the quantity you received.';
    else if (delivery && Number(f.quantity_received) > delivery.quantity) errs.quantity_received = `Cannot exceed ${delivery.quantity}.`;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true); setError(null);
    try {
      const form = new FormData();
      Object.entries(f).forEach(([k, v]) => v && form.append(k, k === 'code' ? v.trim() : v));
      if (photo) form.append('photo', photo);
      const r = await api('/api/public/confirm-delivery', { form, timeoutMs: 60_000 });
      setDone(r.confirmation);
    } catch (err) { if (err instanceof ApiError) setErrors(err.fieldErrors); setError(errorMessage(err)); } finally { setBusy(false); }
  };

  if (done) {
    return (
      <PublicShell title="Delivery confirmed" subtitle="Thank you for confirming receipt">
        <div className="space-y-4 text-center">
          <CheckCircle2 size={48} className="mx-auto text-emerald-600" />
          <p className="text-sm text-slate-600">Confirmation ID</p>
          <p className="font-mono text-2xl font-bold text-navy-900">{done.confirmation_code}</p>
          <KeyValue items={[['Quantity received', `${done.quantity_received} ${delivery?.unit ?? ''}`], ['Confirmed at', dateTime(done.confirmed_at)]]} />
          {done.has_discrepancy && <Alert tone="warning">The quantity differs from what was dispatched. The discrepancy has been recorded for the authorities.</Alert>}
          <p className="text-xs text-slate-500">This confirmation is recorded on the tamper-evident blockchain audit trail.</p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell title="Confirm a relief delivery" subtitle="For camp coordinators receiving relief goods">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="flex items-end gap-2">
          <Field label="Delivery code" className="flex-1" error={errors.allocation_code}>{(id) => <Input id={id} value={f.allocation_code} onChange={(e) => { setF({ ...f, allocation_code: e.target.value }); setDelivery(null); }} placeholder="ALC-XXXXXX" className="font-mono uppercase" invalid={!!errors.allocation_code} />}</Field>
          <Button type="button" variant="secondary" onClick={lookup} loading={busy && !delivery}>Look up</Button>
        </div>
        {delivery && (
          <>
            <Alert tone={['arrived', 'distributed'].includes(delivery.status) ? 'info' : 'warning'}>
              <b>{delivery.quantity} {delivery.unit}</b> of {delivery.resource_name} for {delivery.destination_name}. Status: <b>{STATUS_LABELS[delivery.status]}</b>.
              {!['arrived', 'distributed'].includes(delivery.status) && ' This delivery cannot be confirmed yet.'}
            </Alert>
            <Field label="6-digit confirmation code" required error={errors.code} hint="Given to you by the relief coordinator (not by the driver).">{(id) => <Input id={id} inputMode="numeric" maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })} className="font-mono text-lg tracking-[0.4em]" invalid={!!errors.code} autoComplete="one-time-code" />}</Field>
            <Field label={`Quantity received (${delivery.unit})`} required error={errors.quantity_received}>{(id) => <Input id={id} inputMode="numeric" value={f.quantity_received} onChange={(e) => setF({ ...f, quantity_received: e.target.value })} invalid={!!errors.quantity_received} />}</Field>
            <Field label="Your role">{(id) => <Input id={id} value={f.recipient_label} onChange={(e) => setF({ ...f, recipient_label: e.target.value })} placeholder="Camp coordinator" />}</Field>
            <Field label="Proof photo (optional)">{(id) => (
              <label htmlFor={id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-600"><Camera size={16} /> {photo ? photo.name : 'Take or choose a photo'}
                <input id={id} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
              </label>
            )}</Field>
            <Field label="Notes">{(id) => <Textarea id={id} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Any damaged or missing items?" />}</Field>
            <Button type="submit" variant="success" className="w-full" loading={busy} icon={<PackageCheck size={16} />} disabled={!['arrived', 'distributed'].includes(delivery.status)}>Confirm receipt</Button>
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </PublicShell>
  );
}
