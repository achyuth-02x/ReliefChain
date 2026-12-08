import { useEffect, useRef, useState } from 'react';
import { ScanSearch, Upload, Cpu, CheckCircle2, Pencil, ImageOff, Layers, FlaskConical } from 'lucide-react';
import { api, errorMessage, fetchImageUrl } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { dateTime, pct, severityColor, titleCase } from '../lib/format';
import type { Disaster } from '../lib/types';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Field, KeyValue, Loading, Modal, PageHeader, Select, Textarea, cx, severityTone } from '../components/ui';

interface Assessment {
  id: string; code: string; disaster_id: string | null; disaster_title: string | null; image_type: string; image_path: string; image_sha256: string; overlay_path: string | null;
  analysis_mode: 'model' | 'heuristic'; model_name: string; predicted_severity: string; confidence: number | null; damaged_area_pct: number | null; flood_area_pct: number | null;
  fire_area_pct: number | null; labels: { label: string; score: number }[]; findings: string[]; report: string; review_status: string; corrected_severity: string | null;
  review_notes: string | null; reviewed_by_name: string | null; reviewed_at: string | null; created_by_name: string | null; created_at: string;
}

function useProtectedImage(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!path) return;
    let revoked: string | null = null;
    let cancelled = false;
    setFailed(false);
    fetchImageUrl(path).then((u) => { if (cancelled) URL.revokeObjectURL(u); else { revoked = u; setUrl(u); } }).catch(() => !cancelled && setFailed(true));
    return () => { cancelled = true; if (revoked) URL.revokeObjectURL(revoked); };
  }, [path]);
  return { url, failed };
}

function ProtectedImage({ path, alt, className }: { path: string | null; alt: string; className?: string }) {
  const { url, failed } = useProtectedImage(path);
  if (!path || failed) return <div className={cx('flex items-center justify-center bg-slate-100 text-slate-400', className)}><ImageOff size={22} /></div>;
  if (!url) return <div className={cx('animate-pulse bg-slate-200', className)} />;
  return <img src={url} alt={alt} className={cx('object-contain', className)} />;
}

export function ModeBadge({ mode, model }: { mode: string; model?: string }) {
  return mode === 'model'
    ? <Badge tone="blue" title={model}><Cpu size={11} /> Pretrained model (zero-shot)</Badge>
    : <Badge tone="violet" title={model}><FlaskConical size={11} /> Heuristic, not a trained model</Badge>;
}

function AssessmentDetail({ a, onReview }: { a: Assessment; onReview?: () => void }) {
  const [overlay, setOverlay] = useState(true);
  const finalSeverity = a.corrected_severity ?? a.predicted_severity;
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div>
        <div className="relative overflow-hidden rounded-xl bg-slate-900">
          <ProtectedImage path={overlay && a.overlay_path ? a.overlay_path : a.image_path} alt="Assessment image" className="h-72 w-full" />
          {a.overlay_path && (
            <button onClick={() => setOverlay((o) => !o)} className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg bg-white/90 px-2 py-1 text-xs font-medium text-slate-800 shadow">
              <Layers size={12} /> {overlay ? 'Show original' : 'Show detection overlay'}
            </button>
          )}
        </div>
        {overlay && a.overlay_path && (
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgb(30,140,255)' }} /> Water</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-red-600" /> Flames</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgb(90,30,90)' }} /> Charred</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-yellow-400" /> Rubble-like texture</span>
          </div>
        )}
        <p className="mt-2 break-all font-mono text-[11px] text-slate-400">SHA-256 {a.image_sha256}</p>
      </div>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg px-3 py-1.5 text-sm font-bold uppercase text-white" style={{ background: severityColor(finalSeverity) }}>{finalSeverity}</span>
          <ModeBadge mode={a.analysis_mode} model={a.model_name} />
          <Badge tone={a.review_status === 'pending_review' ? 'orange' : 'green'}>{a.review_status === 'pending_review' ? 'Pending human review' : a.review_status === 'confirmed' ? 'Confirmed by reviewer' : 'Corrected by reviewer'}</Badge>
        </div>
        {a.corrected_severity && <p className="text-xs text-slate-600">AI/heuristic suggested <b className="uppercase">{a.predicted_severity}</b>; reviewer corrected to <b className="uppercase">{a.corrected_severity}</b>.</p>}
        <KeyValue cols={3} items={[
          ['Damaged area', pct(a.damaged_area_pct)],
          ['Water-covered', pct(a.flood_area_pct)],
          ['Fire-affected', pct(a.fire_area_pct)],
          ['Confidence', a.confidence == null ? 'Not calibrated' : `${Math.round(a.confidence * 100)}%`],
          ['Image type', titleCase(a.image_type)],
          ['Incident', a.disaster_title ?? 'Not linked'],
        ]} />
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Findings</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-700">{a.findings.map((f, i) => <li key={i}>{f}</li>)}</ul>
        </div>
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assessment report</p>
          <p className="mt-1 whitespace-pre-line rounded-lg bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">{a.report}</p>
        </div>
        <p className="text-xs text-slate-500">Model: {a.model_name} · Uploaded by {a.created_by_name ?? '—'} {dateTime(a.created_at)}</p>
        {a.reviewed_at && <p className="text-xs text-slate-500">Reviewed by {a.reviewed_by_name} {dateTime(a.reviewed_at)}{a.review_notes ? `: “${a.review_notes}”` : ''}</p>}
        {onReview && <Button icon={<Pencil size={14} />} onClick={onReview}>{a.review_status === 'pending_review' ? 'Review assessment' : 'Update review'}</Button>}
      </div>
    </div>
  );
}

export default function AssessmentsPage() {
  const { can } = useAuth();
  const status = useApiQuery<any>('/api/assessments/ai-status');
  const list = useApiQuery<{ assessments: Assessment[] }>('/api/assessments', { live: ['assessment'] });
  const disasters = useApiQuery<{ disasters: Disaster[] }>('/api/disasters?status=verified,active,contained');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [imageType, setImageType] = useState('drone');
  const [disasterId, setDisasterId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Assessment | null>(null);
  const [selected, setSelected] = useState<Assessment | null>(null);
  const [reviewing, setReviewing] = useState<Assessment | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { setError('Choose a JPEG, PNG or WebP image.'); return; }
    if (f.size > 10 * 1024 * 1024) { setError('The image must be smaller than 10 MB.'); return; }
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setResult(null);
  };

  const analyse = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append('image', file);
      form.append('image_type', imageType);
      if (disasterId) form.append('disaster_id', disasterId);
      const res = await api<{ assessment: Assessment }>('/api/assessments', { form, timeoutMs: 120_000 });
      const full = await api<{ assessment: Assessment }>(`/api/assessments/${res.assessment.id}`);
      setResult(full.assessment);
      void list.refetch();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const ai = status.data;
  return (
    <div>
      <PageHeader title="AI Disaster Damage Detection" subtitle="Upload satellite, drone or ground-level images for automated damage assessment with human review" icon={<ScanSearch size={22} />} />

      {ai && (ai.online ? (
        ai.fallback
          ? <Alert tone="info" title="Ready: using the built-in image analyser" className="mb-4">The separate Python AI service is not running, so images are analysed by the backend's built-in colour/texture analyser (JPEG and PNG). Results are labelled as heuristic. To use the Python service (and the optional CLIP model), run <code>npm run dev:ai</code>.</Alert>
          : ai.mode === 'model'
          ? <Alert tone="info" title="AI service online: pretrained model active" className="mb-4">{ai.model_name}. Severity comes from the model; area percentages from colour/texture segmentation. Every result needs human review.</Alert>
          : <Alert tone="warning" title="AI service online: heuristic mode (no trained model configured)" className="mb-4">Results come from colour/texture image analysis and are labelled as heuristic, never as model predictions. To enable the pretrained CLIP model, see the README (AI_MODEL=clip).{ai.model_error && <span className="mt-1 block text-xs">Model load error: {ai.model_error}</span>}</Alert>
      ) : <Alert tone="error" title="AI service offline" className="mb-4">{ai.message}</Alert>)}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[380px_1fr]">
        {can('createAssessment') ? (
          <Card title="New assessment" icon={<Upload size={15} />}>
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0]); }}
              onClick={() => input.current?.click()}
              className={cx('flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-4 text-center transition', drag ? 'border-blue-500 bg-blue-50' : 'border-slate-300 hover:border-slate-400')}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && input.current?.click()}
            >
              {preview ? <img src={preview} alt="Selected" className="max-h-52 rounded-lg object-contain" /> : (
                <>
                  <Upload size={26} className="text-slate-400" />
                  <p className="mt-2 text-sm font-medium text-slate-700">Drop an image or click to choose</p>
                  <p className="text-xs text-slate-500">JPEG, PNG or WebP · max 10 MB</p>
                </>
              )}
              <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            </div>
            {file && <p className="mt-2 truncate text-xs text-slate-500">{file.name} · {(file.size / 1024).toFixed(0)} KB</p>}
            <div className="mt-4 space-y-3">
              <Field label="Image type">{(id) => <Select id={id} value={imageType} onChange={(e) => setImageType(e.target.value)}><option value="satellite">Satellite</option><option value="drone">Drone / aerial</option><option value="ground">Ground-level photo</option></Select>}</Field>
              <Field label="Related incident">{(id) => <Select id={id} value={disasterId} onChange={(e) => setDisasterId(e.target.value)}><option value="">Not linked</option>{disasters.data?.disasters.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</Select>}</Field>
              {error && <Alert tone="error">{error}</Alert>}
              <Button className="w-full" icon={<ScanSearch size={16} />} disabled={!file} loading={busy} onClick={analyse}>{busy ? 'Analysing image…' : 'Analyse image'}</Button>
              <p className="text-[11px] text-slate-500">Images are stored on the server and only their SHA-256 hash is ever shared. Test images: <code>ai-service/samples/</code> (synthetic).</p>
            </div>
          </Card>
        ) : <Card><EmptyState title="View only" message="Your role can view assessments but not upload new images." /></Card>}

        <Card title={result ? `Result · ${result.code}` : 'Analysis result'}>
          {busy ? <Loading label="Running image analysis…" /> : result ? <AssessmentDetail a={result} onReview={can('reviewAssessment') ? () => setReviewing(result) : undefined} /> : <EmptyState icon={<ScanSearch size={22} />} title="No image analysed yet" message="Upload an image to see detected damage, affected-area percentages and a written report." />}
        </Card>
      </div>

      <Card title="Assessment history" className="mt-4" bodyClassName="p-0 sm:p-0">
        {list.error && !list.data && <div className="p-4"><ErrorState error={list.error} onRetry={list.refetch} /></div>}
        {!list.data && !list.error && <Loading />}
        {list.data?.assessments.length === 0 && <EmptyState title="No assessments yet" message="No damage assessments have been uploaded. (No sample AI results are pre-loaded, so that every result shown is a real analysis.)" />}
        <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {list.data?.assessments.map((a) => (
            <button key={a.id} onClick={() => setSelected(a)} className="overflow-hidden rounded-xl border border-slate-200 bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
              <ProtectedImage path={a.overlay_path ?? a.image_path} alt={a.code} className="h-36 w-full bg-slate-900" />
              <div className="space-y-1.5 p-3">
                <div className="flex items-center gap-2">
                  <Badge tone={severityTone(a.corrected_severity ?? a.predicted_severity)} className="uppercase">{a.corrected_severity ?? a.predicted_severity}</Badge>
                  <span className="text-xs text-slate-500">{pct(a.damaged_area_pct)} affected</span>
                </div>
                <ModeBadge mode={a.analysis_mode} />
                <p className="truncate text-xs text-slate-600">{a.code} · {a.disaster_title ?? 'No incident'} · {dateTime(a.created_at)}</p>
                <p className="text-xs">{a.review_status === 'pending_review' ? <span className="text-orange-600">Pending review</span> : <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 size={12} /> Reviewed</span>}</p>
              </div>
            </button>
          ))}
        </div>
      </Card>

      <Modal open={!!selected} onClose={() => setSelected(null)} title={`Assessment ${selected?.code ?? ''}`} size="xl">
        {selected && <AssessmentDetail a={selected} onReview={can('reviewAssessment') ? () => { setReviewing(selected); setSelected(null); } : undefined} />}
      </Modal>
      <ReviewModal a={reviewing} onClose={() => setReviewing(null)} onDone={(a) => { setReviewing(null); if (result?.id === a.id) setResult({ ...result, ...a }); void list.refetch(); }} />
    </div>
  );
}

function ReviewModal({ a, onClose, onDone }: { a: Assessment | null; onClose: () => void; onDone: (a: Assessment) => void }) {
  const [decision, setDecision] = useState<'confirm' | 'correct'>('confirm');
  const [sev, setSev] = useState('moderate');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (a) { setDecision(a.review_status === 'pending_review' ? 'confirm' : 'correct'); setSev(a.corrected_severity ?? (a.predicted_severity === 'unknown' ? 'moderate' : a.predicted_severity)); setNotes(a.review_notes ?? ''); setError(null); } }, [a]);
  const submit = async () => {
    if (!a) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ assessment: Assessment }>(`/api/assessments/${a.id}/review`, { body: { decision, corrected_severity: decision === 'correct' ? sev : undefined, review_notes: notes || null } });
      onDone({ ...a, ...res.assessment });
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={!!a} onClose={onClose} title="Review AI assessment" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy}>Save review</Button></>}>
      {a && (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">Suggested severity: <b className="uppercase">{a.predicted_severity}</b> ({a.analysis_mode === 'model' ? 'pretrained model' : 'heuristic'}). Your decision is recorded with your name and time.</p>
          <div className="flex gap-2">
            <Button variant={decision === 'confirm' ? 'primary' : 'secondary'} onClick={() => setDecision('confirm')} disabled={a.review_status !== 'pending_review'}>Confirm as correct</Button>
            <Button variant={decision === 'correct' ? 'primary' : 'secondary'} onClick={() => setDecision('correct')}>Correct severity</Button>
          </div>
          {decision === 'correct' && <Field label="Corrected severity">{(id) => <Select id={id} value={sev} onChange={(e) => setSev(e.target.value)}>{['none', 'minor', 'moderate', 'severe', 'destroyed'].map((s) => <option key={s} value={s}>{titleCase(s)}</option>)}</Select>}</Field>}
          <Field label="Review notes">{(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What did you verify? (e.g. field report, other imagery)" />}</Field>
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}
