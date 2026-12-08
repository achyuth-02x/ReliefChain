import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Boxes, Plus, PackagePlus, AlertTriangle, Check, X, Truck, Warehouse, SlidersHorizontal, ArrowRight } from 'lucide-react';
import { api, ApiError, errorMessage } from '../lib/api';
import { useApiQuery } from '../lib/hooks';
import { useAuth } from '../lib/auth';
import { CATEGORY_LABELS, dateTime, num, STATUS_LABELS, titleCase } from '../lib/format';
import type { Allocation, Disaster, Resource, Vehicle } from '../lib/types';
import { Alert, Badge, Button, Card, DemoBadge, EmptyState, ErrorState, Field, Input, Loading, Modal, PageHeader, Select, StaleBanner, StatCard, Table, Tabs, Textarea, cx, statusTone } from '../components/ui';
import { CoordinatePicker } from '../components/forms';

export default function InventoryPage() {
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'stock' | 'allocations' | 'fleet'>('stock');
  const [category, setCategory] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const qs = new URLSearchParams();
  if (category) qs.set('category', category);
  if (warehouse) qs.set('warehouse_id', warehouse);
  const resources = useApiQuery<{ resources: Resource[] }>(`/api/resources?${qs}`, { live: ['resource', 'allocation'] });
  const allResources = useApiQuery<{ resources: Resource[] }>('/api/resources', { live: ['resource', 'allocation'] });
  const warehouses = useApiQuery<{ warehouses: any[] }>('/api/warehouses', { live: ['resource'] });
  const allocations = useApiQuery<{ allocations: Allocation[] }>('/api/allocations', { live: ['allocation'] });
  const vehicles = useApiQuery<{ vehicles: Vehicle[] }>('/api/vehicles', { live: ['vehicle', 'allocation'] });
  const [addOpen, setAddOpen] = useState(false);
  const [adjusting, setAdjusting] = useState<Resource | null>(null);
  const [allocating, setAllocating] = useState<Resource | null | 'new'>(null);
  const highlight = params.get('highlight');

  const lowStock = allResources.data?.resources.filter((r) => r.is_low_stock) ?? [];
  const pendingApproval = allocations.data?.allocations.filter((a) => a.approval_status === 'pending' && a.status === 'allocated') ?? [];
  const totals = useMemo(() => {
    const rs = allResources.data?.resources ?? [];
    return { lines: rs.length, available: rs.reduce((s, r) => s + r.quantity, 0), reserved: rs.reduce((s, r) => s + r.reserved, 0), transit: rs.reduce((s, r) => s + r.in_transit, 0) };
  }, [allResources.data]);

  return (
    <div>
      <PageHeader title="Relief Resource Inventory" subtitle="Stock across warehouses, allocations and approvals" icon={<Boxes size={22} />}
        actions={
          <>
            {can('createAllocation') && <Button variant="secondary" icon={<Truck size={15} />} onClick={() => setAllocating('new')}>New allocation</Button>}
            {can('manageInventory') && <Button icon={<PackagePlus size={15} />} onClick={() => setAddOpen(true)}>Add resource</Button>}
          </>
        } />
      {resources.stale && <StaleBanner lastUpdated={resources.lastUpdated} error={resources.error} onRetry={resources.refetch} />}

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Stock lines" value={num(totals.lines)} icon={<Boxes size={18} />} tone="slate" />
        <StatCard label="Units available" value={num(totals.available)} icon={<Warehouse size={18} />} tone="blue" />
        <StatCard label="Reserved / in transit" value={`${num(totals.reserved)} / ${num(totals.transit)}`} icon={<Truck size={18} />} tone="orange" />
        <StatCard label="Low-stock alerts" value={num(lowStock.length)} icon={<AlertTriangle size={18} />} tone={lowStock.length ? 'red' : 'green'} pulse={lowStock.length > 0} />
      </div>

      {lowStock.length > 0 && (
        <Alert tone="warning" title={`${lowStock.length} item${lowStock.length > 1 ? 's are' : ' is'} at or below the low-stock threshold`} className="mb-4">
          {lowStock.map((r) => `${r.name} @ ${r.warehouse_code} (${r.quantity} ${r.unit}, threshold ${r.low_stock_threshold})`).join(' · ')}
        </Alert>
      )}
      {pendingApproval.length > 0 && can('approveAllocation') && (
        <Alert tone="info" title={`${pendingApproval.length} allocation${pendingApproval.length > 1 ? 's' : ''} awaiting your approval`} className="mb-4">
          <button className="font-medium underline" onClick={() => setTab('allocations')}>Review allocations</button>
        </Alert>
      )}

      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[{ value: 'stock', label: 'Stock', count: totals.lines }, { value: 'allocations', label: 'Allocations', count: allocations.data?.allocations.length }, { value: 'fleet', label: 'Warehouses & vehicles' }]} /></div>

      {tab === 'stock' && (
        <Card bodyClassName="p-0 sm:p-0">
          <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
            <Select value={category} onChange={(e) => setCategory(e.target.value)} className="sm:w-56" aria-label="Category"><option value="">All categories</option>{Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
            <Select value={warehouse} onChange={(e) => setWarehouse(e.target.value)} className="sm:w-72" aria-label="Warehouse"><option value="">All warehouses</option>{warehouses.data?.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
          </div>
          {resources.error && !resources.data && <div className="p-4"><ErrorState error={resources.error} onRetry={resources.refetch} /></div>}
          {!resources.data && !resources.error ? <Loading /> : resources.data && (
            <div className="px-4 sm:px-5">
              <Table head={['Resource', 'Category', 'Warehouse', 'Available', 'Reserved', 'In transit', 'Distributed', '']} empty={resources.data.resources.length === 0 && <EmptyState title="No resources" message="Add stock to start allocating relief." />}>
                {resources.data.resources.map((r) => (
                  <tr key={r.id} className={cx(highlight === r.id && 'bg-blue-50', r.is_low_stock && 'bg-red-50/40')}>
                    <td className="px-4 py-3 first:pl-4 sm:first:pl-5"><p className="font-medium text-slate-800">{r.name}</p><p className="font-mono text-[11px] text-slate-500">{r.code} <DemoBadge show={r.is_demo} label="Demo" /></p></td>
                    <td className="px-4 py-3"><Badge>{CATEGORY_LABELS[r.category]}</Badge></td>
                    <td className="px-4 py-3 text-xs">{r.warehouse_name}</td>
                    <td className="px-4 py-3"><span className={cx('font-semibold tabular-nums', r.is_low_stock ? 'text-red-600' : 'text-slate-900')}>{num(r.quantity)}</span> <span className="text-xs text-slate-500">{r.unit}</span>{r.is_low_stock && <p className="text-[11px] font-medium text-red-600">Low stock (≤ {r.low_stock_threshold})</p>}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{num(r.reserved)}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{num(r.in_transit)}</td>
                    <td className="px-4 py-3 tabular-nums text-slate-600">{num(r.distributed)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {can('createAllocation') && <Button size="sm" variant="secondary" disabled={r.quantity === 0} onClick={() => setAllocating(r)}>Allocate</Button>}
                      {can('manageInventory') && <Button size="sm" variant="ghost" icon={<SlidersHorizontal size={13} />} onClick={() => setAdjusting(r)} className="ml-1">Adjust</Button>}
                    </td>
                  </tr>
                ))}
              </Table>
            </div>
          )}
        </Card>
      )}

      {tab === 'allocations' && <AllocationsTable q={allocations} />}

      {tab === 'fleet' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Warehouses" bodyClassName="p-0 sm:p-0">
            <div className="px-4 sm:px-5">
              <Table head={['Warehouse', 'Items', 'Units', 'Location']}>
                {warehouses.data?.warehouses.map((w) => (
                  <tr key={w.id}><td className="px-4 py-3 first:pl-4 sm:first:pl-5"><p className="font-medium">{w.name}</p><p className="font-mono text-[11px] text-slate-500">{w.code}</p></td><td className="px-4 py-3">{w.item_count}</td><td className="px-4 py-3 tabular-nums">{num(w.stock_units)}</td><td className="px-4 py-3 text-xs text-slate-500">{w.address}</td></tr>
                ))}
              </Table>
            </div>
          </Card>
          <Card title="Relief vehicles" bodyClassName="p-0 sm:p-0">
            <div className="px-4 sm:px-5">
              <Table head={['Vehicle', 'Team', 'Status', 'Last position']}>
                {vehicles.data?.vehicles.map((v) => (
                  <tr key={v.id}>
                    <td className="px-4 py-3 first:pl-4 sm:first:pl-5"><p className="font-mono font-medium">{v.registration}</p><p className="text-xs text-slate-500">{titleCase(v.vehicle_type)}</p></td>
                    <td className="px-4 py-3 text-xs">{v.team_name ?? '—'}</td>
                    <td className="px-4 py-3"><Badge tone={v.status === 'on_mission' ? 'blue' : v.status === 'maintenance' ? 'orange' : 'green'}>{titleCase(v.status)}</Badge>{v.active_allocation_code && <Link to={`/tracking?id=${v.active_allocation_id}`} className="ml-2 font-mono text-xs text-blue-700">{v.active_allocation_code}</Link>}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{v.last_seen_at ? dateTime(v.last_seen_at) : 'No GPS yet'}{v.last_source && <span className="ml-1">({v.last_source === 'demo' ? 'demo' : v.last_source === 'device_gps' ? 'GPS' : 'manual'})</span>}</td>
                  </tr>
                ))}
              </Table>
            </div>
          </Card>
        </div>
      )}

      <AddResourceModal open={addOpen} onClose={() => setAddOpen(false)} warehouses={warehouses.data?.warehouses ?? []} />
      <AdjustModal r={adjusting} onClose={() => setAdjusting(null)} />
      <AllocationModal open={allocating !== null} preset={allocating === 'new' ? null : allocating} onClose={() => setAllocating(null)} resources={allResources.data?.resources ?? []} vehicles={vehicles.data?.vehicles ?? []} onCreated={() => { setAllocating(null); setTab('allocations'); }} />
    </div>
  );
}

function AllocationsTable({ q }: { q: ReturnType<typeof useApiQuery<{ allocations: Allocation[] }>> }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Allocation | null>(null);
  const [reason, setReason] = useState('');
  const run = async (id: string, fn: () => Promise<unknown>) => {
    setBusy(id); setError(null);
    try { await fn(); await q.refetch(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };
  return (
    <Card bodyClassName="p-0 sm:p-0">
      {error && <div className="p-4"><Alert tone="error">{error}</Alert></div>}
      {!q.data ? (q.error ? <div className="p-4"><ErrorState error={q.error} onRetry={q.refetch} /></div> : <Loading />) : (
        <div className="px-4 sm:px-5">
          <Table head={['ID', 'Resource', 'Qty', 'Warehouse → Destination', 'Vehicle / Team', 'Dispatched', 'Expected', 'Status', '']} empty={q.data.allocations.length === 0 && <EmptyState title="No allocations yet" />}>
            {q.data.allocations.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-3 first:pl-4 sm:first:pl-5"><span className="font-mono text-xs font-semibold">{a.code}</span><div><DemoBadge show={a.is_demo} label="Demo" /></div></td>
                <td className="px-4 py-3"><p className="font-medium text-slate-800">{a.resource_name}</p><p className="text-xs text-slate-500">{CATEGORY_LABELS[a.category]}</p></td>
                <td className="px-4 py-3 tabular-nums">{num(a.quantity)} <span className="text-xs text-slate-500">{a.unit}</span></td>
                <td className="max-w-[16rem] px-4 py-3 text-xs"><p className="truncate">{a.warehouse_name}</p><p className="truncate font-medium text-slate-800">→ {a.destination_name}</p></td>
                <td className="px-4 py-3 text-xs"><p className="font-mono">{a.vehicle_registration ?? '—'}</p><p className="text-slate-500">{a.team_name ?? '—'}</p></td>
                <td className="whitespace-nowrap px-4 py-3 text-xs">{dateTime(a.dispatched_at)}</td>
                <td className="whitespace-nowrap px-4 py-3 text-xs">{dateTime(a.expected_delivery_at)}</td>
                <td className="px-4 py-3">
                  {a.status === 'allocated' && a.approval_status === 'pending' ? <Badge tone="orange">Awaiting approval</Badge> : <Badge tone={statusTone(a.status)}>{a.status === 'allocated' ? 'Approved, ready' : STATUS_LABELS[a.status]}</Badge>}
                  {(a.status === 'arrived' || a.status === 'distributed') && <p className="mt-0.5 text-[11px] font-medium text-orange-600">Pending verification</p>}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right">
                  {a.approval_status === 'pending' && a.status === 'allocated' && can('approveAllocation') ? (
                    <>
                      <Button size="sm" variant="success" icon={<Check size={13} />} loading={busy === a.id} onClick={() => run(a.id, () => api(`/api/allocations/${a.id}/approve`, { method: 'POST' }))}>Approve</Button>
                      <Button size="sm" variant="ghost" icon={<X size={13} />} className="ml-1" onClick={() => { setRejecting(a); setReason(''); }}>Reject</Button>
                    </>
                  ) : <Link to={`/tracking?id=${a.id}`} className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline">Track <ArrowRight size={12} /></Link>}
                </td>
              </tr>
            ))}
          </Table>
        </div>
      )}
      <Modal open={!!rejecting} onClose={() => setRejecting(null)} title={`Reject ${rejecting?.code}`} footer={<><Button variant="secondary" onClick={() => setRejecting(null)}>Cancel</Button><Button variant="danger" disabled={reason.trim().length < 5} loading={busy === rejecting?.id} onClick={() => rejecting && run(rejecting.id, () => api(`/api/allocations/${rejecting.id}/reject`, { body: { reason: reason.trim() } })).then(() => setRejecting(null))}>Reject & return stock</Button></>}>
        <Field label="Reason" required hint="At least 5 characters. The reserved stock goes back to the warehouse.">{(id) => <Textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Modal>
    </Card>
  );
}

function AddResourceModal({ open, onClose, warehouses }: { open: boolean; onClose: () => void; warehouses: any[] }) {
  const empty = { name: '', category: 'food', unit: 'units', quantity: '', low_stock_threshold: '0', warehouse_id: '', expiry_date: '' };
  const [f, setF] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ ...empty, warehouse_id: warehouses[0]?.id ?? '' }); setErrors({}); setError(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async () => {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 2) e.name = 'Enter a name.';
    if (!/^\d+$/.test(f.quantity)) e.quantity = 'Enter a whole number (0 or more).';
    if (!/^\d+$/.test(f.low_stock_threshold)) e.low_stock_threshold = 'Enter a whole number.';
    if (!f.warehouse_id) e.warehouse_id = 'Choose a warehouse.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true); setError(null);
    try {
      await api('/api/resources', { body: { ...f, name: f.name.trim(), quantity: Number(f.quantity), low_stock_threshold: Number(f.low_stock_threshold), expiry_date: f.expiry_date || null } });
      onClose();
    } catch (err) { if (err instanceof ApiError) setErrors(err.fieldErrors); setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title="Add resource stock" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy}>Add & record on ledger</Button></>}>
      <div className="space-y-3">
        <Field label="Resource name" required error={errors.name}>{(id) => <Input id={id} value={f.name} onChange={set('name')} placeholder="e.g. Dry ration packets (5 kg)" invalid={!!errors.name} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category" required>{(id) => <Select id={id} value={f.category} onChange={set('category')}>{Object.entries(CATEGORY_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
          <Field label="Unit" required>{(id) => <Input id={id} value={f.unit} onChange={set('unit')} placeholder="packets, litres, kits" />}</Field>
          <Field label="Quantity" required error={errors.quantity}>{(id) => <Input id={id} inputMode="numeric" value={f.quantity} onChange={set('quantity')} invalid={!!errors.quantity} />}</Field>
          <Field label="Low-stock threshold" error={errors.low_stock_threshold}>{(id) => <Input id={id} inputMode="numeric" value={f.low_stock_threshold} onChange={set('low_stock_threshold')} invalid={!!errors.low_stock_threshold} />}</Field>
        </div>
        <Field label="Warehouse" required error={errors.warehouse_id}>{(id) => <Select id={id} value={f.warehouse_id} onChange={set('warehouse_id')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>}</Field>
        <Field label="Expiry date (optional)">{(id) => <Input id={id} type="date" value={f.expiry_date} onChange={set('expiry_date')} />}</Field>
        <p className="text-xs text-slate-500">Creating a resource writes a “Resource created” record to the blockchain audit trail.</p>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

function AdjustModal({ r, onClose }: { r: Resource | null; onClose: () => void }) {
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setDelta(''); setReason(''); setError(null); }, [r]);
  const n = Number(delta);
  const invalid = !/^-?\d+$/.test(delta) || n === 0 || reason.trim().length < 3 || (r ? r.quantity + n < 0 : false);
  return (
    <Modal open={!!r} onClose={onClose} title={`Adjust stock · ${r?.name ?? ''}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={invalid} loading={busy} onClick={async () => {
      if (!r) return; setBusy(true); setError(null);
      try { await api(`/api/resources/${r.id}/adjust`, { body: { delta: n, reason: reason.trim() } }); onClose(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
    }}>Save adjustment</Button></>}>
      {r && (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Current stock: <b>{num(r.quantity)} {r.unit}</b>. Use a positive number to restock, negative to write off.</p>
          <Field label="Change" required error={r && /^-?\d+$/.test(delta) && r.quantity + n < 0 ? `Cannot go below zero (max −${r.quantity}).` : undefined}>{(id) => <Input id={id} inputMode="numeric" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="+500 or -20" />}</Field>
          <Field label="Reason" required>{(id) => <Input id={id} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Donation received / damaged in storage" />}</Field>
          {/^-?\d+$/.test(delta) && n !== 0 && r.quantity + n >= 0 && <p className="text-xs text-slate-500">New stock will be <b>{num(r.quantity + n)}</b> {r.unit}.</p>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}

function AllocationModal({ open, preset, onClose, resources, vehicles, onCreated }: { open: boolean; preset: Resource | null; onClose: () => void; resources: Resource[]; vehicles: Vehicle[]; onCreated: () => void }) {
  const facilities = useApiQuery<{ facilities: any[] }>(open ? '/api/facilities' : null);
  const disasters = useApiQuery<{ disasters: Disaster[] }>(open ? '/api/disasters?status=verified,active,contained' : null);
  const teams = useApiQuery<{ teams: any[] }>(open ? '/api/teams' : null);
  const empty = { resource_id: '', quantity: '', facility: '', destination_name: '', dest_lat: '', dest_lng: '', disaster_id: '', vehicle_id: '', relief_team_id: '', expected_delivery_at: '', notes: '' };
  const [f, setF] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ ...empty, resource_id: preset?.id ?? '' }); setErrors({}); setError(null); } }, [open, preset]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const res = resources.find((r) => r.id === f.resource_id);
  const available = vehicles.filter((v) => v.status === 'available');

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!res) e.resource_id = 'Choose a resource.';
    const q = Number(f.quantity);
    if (!/^\d+$/.test(f.quantity) || q < 1) e.quantity = 'Enter at least 1.';
    else if (res && q > res.quantity) e.quantity = `Only ${res.quantity} ${res.unit} available.`;
    if (f.destination_name.trim().length < 2) e.destination_name = 'Enter or choose a destination.';
    if (f.dest_lat === '' || f.dest_lng === '' || !Number.isFinite(Number(f.dest_lat)) || !Number.isFinite(Number(f.dest_lng))) e.dest_lat = 'Set the destination location.';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true); setError(null);
    try {
      await api('/api/allocations', { body: {
        resource_id: f.resource_id, quantity: q, destination_name: f.destination_name.trim(), dest_lat: Number(f.dest_lat), dest_lng: Number(f.dest_lng),
        destination_facility_id: f.facility || null, disaster_id: f.disaster_id || null, vehicle_id: f.vehicle_id || null, relief_team_id: f.relief_team_id || null,
        expected_delivery_at: f.expected_delivery_at ? new Date(f.expected_delivery_at).toISOString() : null, notes: f.notes.trim() || null,
      } });
      onCreated();
    } catch (err) { if (err instanceof ApiError) setErrors(err.fieldErrors); setError(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Allocate relief resources" size="lg" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={submit} loading={busy} icon={<Plus size={15} />}>Create allocation</Button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_140px]">
          <Field label="Resource" required error={errors.resource_id}>{(id) => (
            <Select id={id} value={f.resource_id} onChange={set('resource_id')} invalid={!!errors.resource_id}>
              <option value="">Choose…</option>
              {resources.filter((r) => r.quantity > 0).map((r) => <option key={r.id} value={r.id}>{r.name} · {r.warehouse_code} ({num(r.quantity)} {r.unit})</option>)}
            </Select>
          )}</Field>
          <Field label="Quantity" required error={errors.quantity} hint={res ? `${num(res.quantity)} ${res.unit} available` : undefined}>{(id) => <Input id={id} inputMode="numeric" value={f.quantity} onChange={set('quantity')} invalid={!!errors.quantity} />}</Field>
        </div>
        <Field label="Destination facility" hint="Or type a custom destination below and set it on the map.">{(id) => (
          <Select id={id} value={f.facility} onChange={(e) => {
            const fac = facilities.data?.facilities.find((x) => x.id === e.target.value);
            setF((x) => ({ ...x, facility: e.target.value, ...(fac ? { destination_name: fac.name, dest_lat: String(fac.lat), dest_lng: String(fac.lng), disaster_id: fac.disaster_id ?? x.disaster_id } : {}) }));
          }}>
            <option value="">Custom destination</option>
            {facilities.data?.facilities.map((x) => <option key={x.id} value={x.id}>{x.name} ({titleCase(x.facility_type)})</option>)}
          </Select>
        )}</Field>
        <Field label="Destination name" required error={errors.destination_name}>{(id) => <Input id={id} value={f.destination_name} onChange={set('destination_name')} invalid={!!errors.destination_name} />}</Field>
        <CoordinatePicker lat={f.dest_lat} lng={f.dest_lng} onChange={(lat, lng) => setF((x) => ({ ...x, dest_lat: lat, dest_lng: lng }))} error={errors.dest_lat} />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Incident">{(id) => <Select id={id} value={f.disaster_id} onChange={set('disaster_id')}><option value="">Not linked</option>{disasters.data?.disasters.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</Select>}</Field>
          <Field label="Expected delivery">{(id) => <Input id={id} type="datetime-local" value={f.expected_delivery_at} onChange={set('expected_delivery_at')} />}</Field>
          <Field label="Vehicle" hint="Only available vehicles are listed.">{(id) => <Select id={id} value={f.vehicle_id} onChange={(e) => { const v = available.find((x) => x.id === e.target.value); setF((x) => ({ ...x, vehicle_id: e.target.value, relief_team_id: v?.relief_team_id ?? x.relief_team_id })); }}><option value="">Assign later</option>{available.map((v) => <option key={v.id} value={v.id}>{v.registration} ({titleCase(v.vehicle_type)}{v.team_name ? `, ${v.team_name}` : ''})</option>)}</Select>}</Field>
          <Field label="Relief team">{(id) => <Select id={id} value={f.relief_team_id} onChange={set('relief_team_id')}><option value="">Assign later</option>{teams.data?.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>
        </div>
        <Field label="Notes">{(id) => <Textarea id={id} rows={2} value={f.notes} onChange={set('notes')} />}</Field>
        <Alert tone="info">Stock is reserved immediately. The allocation must be approved by the Disaster Management Authority (or an administrator) before dispatch.</Alert>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Modal>
  );
}
