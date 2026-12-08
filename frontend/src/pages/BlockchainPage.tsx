import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link2, ShieldCheck, ShieldX, RefreshCw, Search, Fingerprint, CheckCircle2, XCircle, CircleAlert, Database, Blocks } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useApiQuery, useDebounced } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { dateTime, EVENT_LABELS, num, shortHash, titleCase } from '../lib/format';
import type { ChainTx } from '../lib/types';
import { Alert, Badge, Button, Card, EmptyState, ErrorState, Input, KeyValue, Loading, Modal, PageHeader, Select, StaleBanner, StatCard, Table, statusTone } from '../components/ui';

interface ChainStatus { state: string; message: string; rpcUrl: string; contractAddress: string | null; chainId: number | null; blockNumber: number | null; recorder: string | null; onChainEventCount: number | null; pending: number; failed: number; confirmed: number; chainResetDetected: boolean; checkedAt: string }

export default function BlockchainPage() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [eventType, setEventType] = useState('');
  const [status, setStatus] = useState('');
  const term = useDebounced(search.trim(), 300);
  const qs = new URLSearchParams({ limit: '200' });
  if (term) qs.set('search', term);
  if (eventType) qs.set('event_type', eventType);
  if (status) qs.set('status', status);
  if (params.get('allocation')) qs.set('allocation_id', params.get('allocation')!);
  const chain = useApiQuery<ChainStatus>('/api/blockchain/status', { live: ['blockchain'], intervalMs: 30_000 });
  const txs = useApiQuery<{ transactions: ChainTx[] }>(`/api/blockchain/transactions?${qs}`, { live: ['blockchain'] });
  const [verifyId, setVerifyId] = useState<string | null>(null);
  const [trailId, setTrailId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const c = chain.data;

  return (
    <div>
      <PageHeader title="Blockchain Transparency Ledger" subtitle="Tamper-evident audit trail of every relief resource movement" icon={<Link2 size={22} />}
        actions={can('syncChain') && <Button variant="secondary" icon={<RefreshCw size={15} />} loading={syncing} onClick={async () => { setSyncing(true); setSyncError(null); try { await api('/api/blockchain/sync', { method: 'POST' }); await chain.refetch(); await txs.refetch(); } catch (err) { setSyncError(errorMessage(err)); } finally { setSyncing(false); } }}>Anchor pending records</Button>} />
      {syncError && <Alert tone="error" className="mb-4">{syncError}</Alert>}

      {c && (
        <Alert tone={c.state === 'connected' && !c.chainResetDetected ? 'success' : c.state === 'disabled' ? 'info' : 'warning'} title={c.state === 'connected' ? 'Connected to the ReliefLedger smart contract' : c.state === 'disabled' ? 'Blockchain anchoring disabled' : 'Blockchain not available: records are kept in the local hash chain'} className="mb-4">
          {c.message} {c.contractAddress && <span className="font-mono text-xs">Contract {shortHash(c.contractAddress, 12)} · chain {c.chainId} · block {c.blockNumber}</span>}
        </Alert>
      )}
      {chain.error && !c && <ErrorState error={chain.error} onRetry={chain.refetch} />}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Anchored on-chain" value={num(c?.confirmed)} icon={<Blocks size={18} />} tone="green" />
        <StatCard label="Pending anchoring" value={num(c?.pending)} icon={<Database size={18} />} tone="orange" hint="Local hash chain only" />
        <StatCard label="Failed" value={num(c?.failed)} icon={<XCircle size={18} />} tone={c?.failed ? 'red' : 'slate'} />
        <StatCard label="Events in contract" value={num(c?.onChainEventCount)} icon={<Fingerprint size={18} />} tone="navy" hint={c?.recorder ? `Recorder ${shortHash(c.recorder, 8)}` : undefined} />
      </div>

      <Card bodyClassName="p-0 sm:p-0">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row">
          <div className="relative flex-1"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><Input className="pl-9" placeholder="Search transaction ID, hash, resource or allocation code" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search transactions" /></div>
          <Select value={eventType} onChange={(e) => setEventType(e.target.value)} className="lg:w-56" aria-label="Event type"><option value="">All events</option>{Object.entries(EVENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="lg:w-44" aria-label="Status"><option value="">All statuses</option><option value="confirmed">On-chain</option><option value="pending">Pending</option><option value="failed">Failed</option></Select>
        </div>
        {txs.stale && <div className="p-4"><StaleBanner lastUpdated={txs.lastUpdated} error={txs.error} onRetry={txs.refetch} /></div>}
        {!txs.data ? (txs.error ? <div className="p-4"><ErrorState error={txs.error} onRetry={txs.refetch} /></div> : <Loading />) : (
          <div className="px-4 sm:px-5">
            <Table head={['Tx ID', 'Event', 'Resource', 'Allocation', 'Previous', 'Hash / Tx hash', 'Status', 'Time', '']} empty={txs.data.transactions.length === 0 && <EmptyState title="No transactions match" />}>
              {txs.data.transactions.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs font-semibold first:pl-4 sm:first:pl-5">{t.tx_label}</td>
                  <td className="px-4 py-2.5 text-xs">{EVENT_LABELS[t.event_type]}</td>
                  <td className="px-4 py-2.5 text-xs"><button className="font-mono text-blue-700 hover:underline" onClick={() => setTrailId(t.resource_id)}>{t.resource_code}</button><p className="max-w-[12rem] truncate text-slate-500">{t.resource_name}</p></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{t.allocation_code ?? '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{t.prev_tx_label ?? 'Genesis'}</td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500"><p title={t.data_hash}>data {shortHash(t.data_hash, 10)}</p>{t.tx_hash && <p title={t.tx_hash}>tx {shortHash(t.tx_hash, 10)}</p>}</td>
                  <td className="px-4 py-2.5"><Badge tone={statusTone(t.chain_status)}>{t.chain_status === 'confirmed' ? `Block ${t.block_number}` : titleCase(t.chain_status)}</Badge>{t.last_error && t.chain_status !== 'confirmed' && <p className="mt-0.5 max-w-[12rem] truncate text-[11px] text-slate-400" title={t.last_error}>{t.last_error}</p>}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{dateTime(t.created_at)}</td>
                  <td className="px-4 py-2.5 text-right"><Button size="sm" variant="secondary" icon={<ShieldCheck size={13} />} onClick={() => setVerifyId(t.id)}>Verify</Button></td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Only non-sensitive data is hashed: resource and delivery codes, quantities, place names and photo hashes. Victim names, contacts and photos never leave the database.</p>

      <VerifyModal id={verifyId} onClose={() => setVerifyId(null)} />
      <TrailModal id={trailId} onClose={() => setTrailId(null)} onVerify={(id) => { setTrailId(null); setVerifyId(id); }} />
    </div>
  );
}

function Check({ ok, label, detail }: { ok: boolean | null; label: string; detail: string }) {
  return (
    <li className="flex gap-3 rounded-xl border border-slate-200 p-3">
      {ok === true ? <CheckCircle2 className="shrink-0 text-emerald-600" size={20} /> : ok === false ? <XCircle className="shrink-0 text-red-600" size={20} /> : <CircleAlert className="shrink-0 text-amber-500" size={20} />}
      <div><p className="text-sm font-medium text-slate-800">{label}</p><p className="text-xs text-slate-600">{detail}</p></div>
    </li>
  );
}

function VerifyModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const q = useApiQuery<any>(id ? `/api/blockchain/transactions/${id}/verify` : null);
  const v = q.data;
  return (
    <Modal open={!!id} onClose={onClose} title={`Verify ${v?.transaction.tx_label ?? 'transaction'}`} size="lg">
      {!v ? (q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : <Loading label="Verifying against the database and the smart contract…" />) : (
        <div className="space-y-4">
          <div className={`flex items-center gap-3 rounded-xl p-4 ${v.verdict === 'tampered_or_mismatch' ? 'bg-red-50 text-red-900' : v.verdict === 'verified_on_chain' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
            {v.verdict === 'tampered_or_mismatch' ? <ShieldX size={28} /> : <ShieldCheck size={28} />}
            <div>
              <p className="font-semibold">{v.verdict === 'verified_on_chain' ? 'Verified on the blockchain' : v.verdict === 'verified_locally' ? 'Verified locally (not yet anchored on-chain)' : 'Mismatch detected: the record may have been altered'}</p>
              <p className="text-xs opacity-80">{EVENT_LABELS[v.transaction.event_type]} · {v.transaction.tx_label}</p>
            </div>
          </div>
          <ul className="space-y-2">
            <Check ok={v.checks.hashMatches} label="Record hash" detail={v.checks.hashMatches ? 'Recomputed SHA-256 of the stored record matches its hash.' : 'The stored record no longer produces the same hash.'} />
            <Check ok={v.checks.linkValid} label="Chain link" detail={v.checks.linkMessage} />
            <Check ok={v.checks.onChain.matches} label="On-chain copy" detail={v.checks.onChain.message} />
          </ul>
          <KeyValue items={[
            ['Data hash', <span className="break-all font-mono text-xs">{v.transaction.data_hash}</span>],
            ['Recomputed hash', <span className="break-all font-mono text-xs">{v.checks.recomputedHash}</span>],
            ['Transaction hash', <span className="break-all font-mono text-xs">{v.transaction.tx_hash ?? 'Not anchored yet'}</span>],
            ['Block / contract event', v.transaction.block_number ? `Block ${v.transaction.block_number} · event #${v.transaction.chain_event_id}` : '—'],
            ['Sender account', <span className="break-all font-mono text-xs">{v.transaction.from_account ?? v.checks.onChain.event?.recorder ?? '—'}</span>],
            ['Recorded', dateTime(v.transaction.created_at)],
          ]} />
          <details className="rounded-xl bg-slate-50 p-3">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Hashed record (canonical JSON)</summary>
            <pre className="mt-2 max-h-64 overflow-auto text-[11px] text-slate-700">{JSON.stringify(v.transaction.payload, null, 2)}</pre>
          </details>
        </div>
      )}
    </Modal>
  );
}

function TrailModal({ id, onClose, onVerify }: { id: string | null; onClose: () => void; onVerify: (id: string) => void }) {
  const q = useApiQuery<any>(id ? `/api/blockchain/resources/${id}/trail` : null);
  const d = q.data;
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [results, setResults] = useState<Record<string, string>>({});
  return (
    <Modal open={!!id} onClose={() => { setResults({}); onClose(); }} title={`Audit trail · ${d?.resource.code ?? ''}`} size="xl"
      footer={d && <Button variant="secondary" icon={<ShieldCheck size={15} />} loading={verifyingAll} onClick={async () => {
        setVerifyingAll(true);
        const out: Record<string, string> = {};
        for (const t of d.trail) { try { out[t.id] = (await api<any>(`/api/blockchain/transactions/${t.id}/verify`)).verdict; } catch { out[t.id] = 'error'; } }
        setResults(out); setVerifyingAll(false);
      }}>Verify every record</Button>}>
      {!d ? (q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : <Loading />) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-slate-700"><b>{d.resource.name}</b> · {d.resource.warehouse_name}</p>
            <Badge tone={d.chainIntact ? 'green' : 'red'}>{d.chainIntact ? 'Hash chain intact' : 'Hash chain broken'}</Badge>
          </div>
          <ol className="relative space-y-3 border-l-2 border-slate-200 pl-5">
            {d.trail.map((t: any) => (
              <li key={t.id} className="relative">
                <span className={`absolute -left-[27px] top-1 h-3 w-3 rounded-full ${t.chain_status === 'confirmed' ? 'bg-emerald-500' : t.chain_status === 'failed' ? 'bg-red-500' : 'bg-amber-400'}`} />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold">{t.tx_label}</span>
                  <span className="text-sm font-medium">{EVENT_LABELS[t.event_type]}</span>
                  {t.allocation_code && <span className="font-mono text-xs text-slate-500">{t.allocation_code}</span>}
                  <Badge tone={statusTone(t.chain_status)}>{t.chain_status === 'confirmed' ? 'On-chain' : titleCase(t.chain_status)}</Badge>
                  {!t.link_ok && <Badge tone="red">Link broken</Badge>}
                  {results[t.id] && <Badge tone={results[t.id] === 'verified_on_chain' ? 'green' : results[t.id] === 'verified_locally' ? 'orange' : 'red'}>{titleCase(results[t.id])}</Badge>}
                  <button className="ml-auto text-xs font-medium text-blue-700 hover:underline" onClick={() => onVerify(t.id)}>Details</button>
                </div>
                <p className="text-xs text-slate-500">{dateTime(t.created_at)} · data {shortHash(t.data_hash, 12)}</p>
                <p className="text-xs text-slate-600">{Object.entries(t.payload.details ?? {}).filter(([, v]) => v !== null && typeof v !== 'object').slice(0, 5).map(([k, v]) => `${titleCase(k)}: ${v}`).join(' · ')}</p>
              </li>
            ))}
          </ol>
        </div>
      )}
    </Modal>
  );
}
