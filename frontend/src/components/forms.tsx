import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Marker } from 'react-leaflet';
import { MapPin, Crosshair } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { useApiQuery, useDebounced } from '../lib/hooks';
import { PRIORITY_LABELS, VULNERABILITY_LABELS, titleCase } from '../lib/format';
import type { Disaster, Priority } from '../lib/types';
import { Alert, Badge, Button, Field, Input, Modal, Select, Textarea, cx, severityTone } from './ui';
import { BaseMap, ClickToPick, FitBounds, pinIcon } from './map/mapKit';

export const DISASTER_TYPES = ['flood', 'cyclone', 'earthquake', 'fire', 'landslide', 'drought', 'tsunami', 'heatwave', 'other'];

/** Small map for choosing coordinates by clicking, plus a "use my location" button. */
export function CoordinatePicker({ lat, lng, onChange, error }: { lat: string; lng: string; onChange: (lat: string, lng: string) => void; error?: string }) {
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const hasPoint = lat !== '' && lng !== '' && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Latitude" required error={error}>{(id) => <Input id={id} inputMode="decimal" value={lat} onChange={(e) => onChange(e.target.value, lng)} placeholder="13.0827" invalid={!!error} />}</Field>
        <Field label="Longitude" required>{(id) => <Input id={id} inputMode="decimal" value={lng} onChange={(e) => onChange(lat, e.target.value)} placeholder="80.2707" />}</Field>
      </div>
      <div className="mt-2 h-48 overflow-hidden rounded-xl ring-1 ring-slate-200">
        <BaseMap center={hasPoint ? [Number(lat), Number(lng)] : [20.5, 79]} zoom={hasPoint ? 11 : 4}>
          <ClickToPick onPick={(a, b) => onChange(String(a), String(b))} />
          {hasPoint && <><Marker position={[Number(lat), Number(lng)]} icon={pinIcon(<MapPin size={14} />, '#2563eb')} /><FitBounds points={[[Number(lat), Number(lng)]]} fitKey={`${lat},${lng}`} /></>}
        </BaseMap>
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500">
        <span className="inline-flex items-center gap-1"><Crosshair size={12} /> Click the map to set the location</span>
        <button type="button" className="font-medium text-blue-700 hover:underline disabled:opacity-50" disabled={locating} onClick={() => {
          if (!navigator.geolocation) { setGeoError('Location is not supported by this browser.'); return; }
          setLocating(true);
          setGeoError(null);
          navigator.geolocation.getCurrentPosition(
            (p) => { setLocating(false); onChange(p.coords.latitude.toFixed(6), p.coords.longitude.toFixed(6)); },
            (e) => { setLocating(false); setGeoError(e.code === 1 ? 'Location permission denied.' : 'Could not get your location.'); },
            { enableHighAccuracy: true, timeout: 15_000 },
          );
        }}>{locating ? 'Locating…' : 'Use my location'}</button>
      </div>
      {geoError && <p className="mt-1 text-xs text-red-600">{geoError}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- incident

export function DisasterFormModal({ open, onClose, onSaved, mode }: { open: boolean; onClose: () => void; onSaved: (d: any) => void; mode: 'official' | 'public' }) {
  const empty = { title: '', disaster_type: 'flood', severity: 'moderate', region: '', description: '', lat: '', lng: '', affected_people: '0' };
  const [f, setF] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF(empty); setErrors({}); setError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (f.title.trim().length < (mode === 'public' ? 5 : 3)) errs.title = 'Describe the incident briefly.';
    const lat = Number(f.lat), lng = Number(f.lng);
    if (f.lat === '' || !Number.isFinite(lat) || lat < -90 || lat > 90 || f.lng === '' || !Number.isFinite(lng) || lng < -180 || lng > 180) errs.lat = 'Pick a valid location on the map.';
    if (!/^\d+$/.test(f.affected_people)) errs.affected_people = 'Enter a whole number.';
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    setError(null);
    try {
      const body = { title: f.title.trim(), disaster_type: f.disaster_type, severity: f.severity, region: f.region.trim() || null, description: f.description.trim() || null, lat, lng, affected_people: Number(f.affected_people) };
      const res = await api(mode === 'public' ? '/api/public/reports' : '/api/disasters', { body });
      onSaved(res);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) setErrors(err.fieldErrors);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={mode === 'public' ? 'Report a disaster' : 'Record a disaster incident'} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit as any} loading={busy}>{mode === 'public' ? 'Submit report' : 'Create incident'}</Button></>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {mode === 'public' && <Alert tone="info">Your report will be verified by the disaster management authority before it appears on the public map.</Alert>}
        <Field label="Title" required error={errors.title}>{(id) => <Input id={id} value={f.title} onChange={set('title')} placeholder="e.g. Flooding in Velachery" invalid={!!errors.title} />}</Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Type" required>{(id) => <Select id={id} value={f.disaster_type} onChange={set('disaster_type')}>{DISASTER_TYPES.map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select>}</Field>
          <Field label="Severity" required>{(id) => <Select id={id} value={f.severity} onChange={set('severity')}>{['low', 'moderate', 'high', 'critical'].map((t) => <option key={t} value={t}>{titleCase(t)}</option>)}</Select>}</Field>
          <Field label="Affected people (estimate)" error={errors.affected_people}>{(id) => <Input id={id} inputMode="numeric" value={f.affected_people} onChange={set('affected_people')} invalid={!!errors.affected_people} />}</Field>
        </div>
        <Field label="Region (state – district)">{(id) => <Input id={id} value={f.region} onChange={set('region')} placeholder="Tamil Nadu – Chennai" />}</Field>
        <Field label="Description">{(id) => <Textarea id={id} value={f.description} onChange={set('description')} rows={3} />}</Field>
        <CoordinatePicker lat={f.lat} lng={f.lng} onChange={(lat, lng) => setF((x) => ({ ...x, lat, lng }))} error={errors.lat} />
        {error && <Alert tone="error">{error}</Alert>}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- victim / assistance request

export interface VictimFormValues {
  full_name: string; is_anonymous: boolean; contact_phone: string; disaster_id: string; location_name: string; lat: string; lng: string;
  family_members: string; medical_emergency: string; medical_notes: string; food_need: string; water_need: string; shelter_need: string;
  vulnerabilities: string[]; trapped_or_unsafe: boolean;
}

export const emptyVictim: VictimFormValues = {
  full_name: '', is_anonymous: false, contact_phone: '', disaster_id: '', location_name: '', lat: '', lng: '', family_members: '1',
  medical_emergency: 'none', medical_notes: '', food_need: 'none', water_need: 'none', shelter_need: 'none', vulnerabilities: [], trapped_or_unsafe: false,
};

export function victimPayload(f: VictimFormValues) {
  return {
    full_name: f.is_anonymous ? null : f.full_name.trim() || null,
    is_anonymous: f.is_anonymous,
    contact_phone: f.contact_phone.trim() || null,
    disaster_id: f.disaster_id || null,
    location_name: f.location_name.trim(),
    lat: f.lat === '' ? null : Number(f.lat),
    lng: f.lng === '' ? null : Number(f.lng),
    family_members: Number(f.family_members),
    medical_emergency: f.medical_emergency,
    medical_notes: f.medical_notes.trim() || null,
    food_need: f.food_need,
    water_need: f.water_need,
    shelter_need: f.shelter_need,
    vulnerabilities: f.vulnerabilities,
    trapped_or_unsafe: f.trapped_or_unsafe,
  };
}

export function validateVictim(f: VictimFormValues) {
  const e: Record<string, string> = {};
  if (!f.is_anonymous && f.full_name.trim().length < 2) e.full_name = 'Enter a name or tick "Anonymous".';
  if (f.location_name.trim().length < 2) e.location_name = 'Enter the location.';
  const n = Number(f.family_members);
  if (!Number.isInteger(n) || n < 1 || n > 100) e.family_members = 'Between 1 and 100.';
  if (f.contact_phone && !/^[+\d][\d\s-]{6,19}$/.test(f.contact_phone)) e.contact_phone = 'Enter a valid phone number.';
  if ((f.lat === '') !== (f.lng === '')) e.lat = 'Provide both latitude and longitude, or neither.';
  else if (f.lat !== '' && (!Number.isFinite(Number(f.lat)) || Math.abs(Number(f.lat)) > 90 || !Number.isFinite(Number(f.lng)) || Math.abs(Number(f.lng)) > 180)) e.lat = 'Coordinates are out of range.';
  return e;
}

function Choice({ value, options, onChange, tones }: { value: string; options: [string, string][]; onChange: (v: string) => void; tones?: Record<string, string> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([v, label]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={cx('rounded-lg border px-2.5 py-1.5 text-xs font-medium transition', value === v ? tones?.[v] ?? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400')}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function VictimFields({ f, setF, errors, showDisaster = true }: { f: VictimFormValues; setF: (fn: (x: VictimFormValues) => VictimFormValues) => void; errors: Record<string, string>; showDisaster?: boolean }) {
  const disasters = useApiQuery<{ disasters: Disaster[] }>(showDisaster ? '/api/disasters?status=verified,active,contained' : null);
  const set = <K extends keyof VictimFormValues>(k: K, v: VictimFormValues[K]) => setF((x) => ({ ...x, [k]: v }));
  const [showMap, setShowMap] = useState(false);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Name" required={!f.is_anonymous} error={errors.full_name}>
          {(id) => <Input id={id} value={f.full_name} disabled={f.is_anonymous} onChange={(e) => set('full_name', e.target.value)} invalid={!!errors.full_name} />}
        </Field>
        <Field label="Contact phone (if necessary)" error={errors.contact_phone}>{(id) => <Input id={id} type="tel" value={f.contact_phone} onChange={(e) => set('contact_phone', e.target.value)} invalid={!!errors.contact_phone} />}</Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.is_anonymous} onChange={(e) => set('is_anonymous', e.target.checked)} className="h-4 w-4 rounded border-slate-300" /> Anonymous case (no name stored, only a case identifier)</label>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Location" required error={errors.location_name} className="sm:col-span-2">{(id) => <Input id={id} value={f.location_name} onChange={(e) => set('location_name', e.target.value)} placeholder="Village / street / landmark" invalid={!!errors.location_name} />}</Field>
        <Field label="Family members" required error={errors.family_members}>{(id) => <Input id={id} type="number" min={1} max={100} value={f.family_members} onChange={(e) => set('family_members', e.target.value)} invalid={!!errors.family_members} />}</Field>
      </div>
      {showDisaster && (
        <Field label="Related incident">{(id) => (
          <Select id={id} value={f.disaster_id} onChange={(e) => set('disaster_id', e.target.value)}>
            <option value="">Not linked</option>
            {disasters.data?.disasters.map((d) => <option key={d.id} value={d.id}>{d.title} ({d.region})</option>)}
          </Select>
        )}</Field>
      )}
      <div>
        <button type="button" className="text-xs font-medium text-blue-700 hover:underline" onClick={() => setShowMap((s) => !s)}>{showMap ? 'Hide map' : f.lat ? `GPS: ${f.lat}, ${f.lng} (change)` : '+ Add GPS coordinates'}</button>
        {showMap && <div className="mt-2"><CoordinatePicker lat={f.lat} lng={f.lng} onChange={(lat, lng) => setF((x) => ({ ...x, lat, lng }))} error={errors.lat} /></div>}
        {!showMap && errors.lat && <p className="mt-1 text-xs text-red-600">{errors.lat}</p>}
      </div>
      <Field label="Medical emergency status">{() => (
        <Choice value={f.medical_emergency} onChange={(v) => set('medical_emergency', v)} options={[['none', 'None'], ['minor', 'Minor'], ['serious', 'Serious'], ['critical', 'Critical / life-threatening']]}
          tones={{ critical: 'border-red-600 bg-red-600 text-white', serious: 'border-orange-500 bg-orange-500 text-white' }} />
      )}</Field>
      {f.medical_emergency !== 'none' && <Field label="Medical notes">{(id) => <Textarea id={id} rows={2} value={f.medical_notes} onChange={(e) => set('medical_notes', e.target.value)} />}</Field>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Food requirement">{() => <Choice value={f.food_need} onChange={(v) => set('food_need', v)} options={[['none', 'None'], ['low', 'Limited'], ['high', 'No food']]} />}</Field>
        <Field label="Water requirement">{() => <Choice value={f.water_need} onChange={(v) => set('water_need', v)} options={[['none', 'None'], ['low', 'Limited'], ['high', 'No safe water']]} />}</Field>
        <Field label="Shelter requirement">{() => <Choice value={f.shelter_need} onChange={(v) => set('shelter_need', v)} options={[['none', 'None'], ['temporary', 'Temporary'], ['urgent', 'Urgent']]} />}</Field>
      </div>
      <Field label="Vulnerability information">{() => (
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(VULNERABILITY_LABELS).map(([k, label]) => {
            const on = f.vulnerabilities.includes(k);
            return <button key={k} type="button" onClick={() => set('vulnerabilities', on ? f.vulnerabilities.filter((x) => x !== k) : [...f.vulnerabilities, k])} className={cx('rounded-full border px-2.5 py-1 text-xs font-medium', on ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 bg-white text-slate-700')}>{label}</button>;
          })}
        </div>
      )}</Field>
      <label className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50/60 px-3 py-2 text-sm font-medium text-red-800">
        <input type="checkbox" checked={f.trapped_or_unsafe} onChange={(e) => set('trapped_or_unsafe', e.target.checked)} className="h-4 w-4 rounded border-red-300" />
        Trapped or in immediate physical danger
      </label>
    </div>
  );
}

/** Live preview of the rule-based recommendation while the form is filled in. */
export function PriorityPreview({ f }: { f: VictimFormValues }) {
  const payload = useMemo(() => victimPayload(f), [f]);
  const debounced = useDebounced(JSON.stringify(payload), 350);
  const [result, setResult] = useState<{ priority: Priority; score: number; reasons: { label: string; points: number; forcesPriority?: string }[]; explanation: string } | null>(null);
  useEffect(() => {
    const p = JSON.parse(debounced);
    if (!p.location_name || p.location_name.length < 2 || (!p.is_anonymous && !p.full_name)) { setResult(null); return; }
    let cancelled = false;
    api('/api/victims/preview-priority', { body: p }).then((r) => !cancelled && setResult(r)).catch(() => !cancelled && setResult(null));
    return () => { cancelled = true; };
  }, [debounced]);
  return <PriorityExplanation result={result} />;
}

export function PriorityExplanation({ result, footer }: { result: { priority: string; score: number; reasons: { label: string; points: number; forcesPriority?: string }[]; explanation?: string } | null; footer?: ReactNode }) {
  if (!result) return <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">Fill in the name/anonymous flag and location to see the recommended priority and the reasons.</p>;
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-2">
        <Badge tone={severityTone(result.priority)} className="text-sm">{result.priority}</Badge>
        <span className="text-sm font-semibold text-slate-800">{PRIORITY_LABELS[result.priority]}</span>
        <span className="ml-auto text-xs text-slate-500">Score {result.score}</span>
      </div>
      {result.explanation && <p className="mt-2 text-xs text-slate-600">{result.explanation}</p>}
      <ul className="mt-2 space-y-1">
        {result.reasons.map((r, i) => (
          <li key={i} className="flex items-center justify-between text-xs">
            <span className="text-slate-700">{r.label}{r.forcesPriority && <Badge tone="red" className="ml-1.5">always {r.forcesPriority}</Badge>}</span>
            <span className="font-mono text-slate-500">+{r.points}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 border-t border-slate-200 pt-2 text-[11px] text-slate-500">Rule-based decision support. Authorised personnel can override with a recorded reason; no one is denied assistance by this score.</p>
      {footer}
    </div>
  );
}
