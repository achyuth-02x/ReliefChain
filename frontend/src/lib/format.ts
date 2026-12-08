const nf = new Intl.NumberFormat('en-IN');
export const num = (n: number | null | undefined) => (n == null ? '—' : nf.format(n));
export const km = (n: number | null | undefined) => (n == null ? '—' : `${n.toFixed(n < 10 ? 2 : 1)} km`);
export const pct = (n: number | null | undefined, digits = 1) => (n == null ? '—' : `${n.toFixed(digits)}%`);

export function dateTime(v: string | Date | null | undefined) {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function timeAgo(v: string | Date | null | undefined) {
  if (!v) return 'never';
  const s = Math.round((Date.now() - new Date(v).getTime()) / 1000);
  if (s < 0) return 'just now';
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const titleCase = (s: string | null | undefined) =>
  (s ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export const shortHash = (h: string | null | undefined, n = 10) => (h ? `${h.slice(0, n)}…${h.slice(-6)}` : '—');

export const STATUS_LABELS: Record<string, string> = {
  allocated: 'Allocated',
  dispatched: 'Dispatched',
  in_transit: 'In Transit',
  arrived: 'Arrived at Destination',
  distributed: 'Delivered to Victims',
  confirmed: 'Delivery Confirmed',
  cancelled: 'Cancelled',
};

export const CATEGORY_LABELS: Record<string, string> = {
  food: 'Food packets',
  water: 'Drinking water',
  medicine: 'Medicines',
  medical_equipment: 'Medical equipment',
  clothing: 'Clothing',
  rescue_equipment: 'Rescue equipment',
  shelter: 'Temporary shelters',
};

export const EVENT_LABELS: Record<string, string> = {
  resource_created: 'Resource created',
  resource_allocated: 'Resource allocated',
  resource_dispatched: 'Resource dispatched',
  vehicle_arrived: 'Vehicle arrived',
  resource_distributed: 'Resource distributed',
  delivery_confirmed: 'Delivery confirmed',
};

export const PRIORITY_LABELS: Record<string, string> = {
  P1: 'Immediate life-threatening',
  P2: 'Urgent assistance',
  P3: 'Essential assistance',
  P4: 'Non-emergency',
};

export const VULNERABILITY_LABELS: Record<string, string> = {
  child_under_5: 'Child under 5',
  elderly: 'Elderly (65+)',
  pregnant: 'Pregnant',
  disability: 'Disability',
  chronic_illness: 'Chronic illness',
  single_parent: 'Single parent',
  other: 'Other',
};

/** Colour tokens shared by charts and map markers. */
export const COLORS = {
  critical: '#dc2626',
  high: '#ea580c',
  moderate: '#f59e0b',
  low: '#16a34a',
  info: '#2563eb',
  navy: '#0b1530',
  slate: '#64748b',
  P1: '#dc2626',
  P2: '#ea580c',
  P3: '#2563eb',
  P4: '#64748b',
} as const;

export const severityColor = (s: string | null | undefined) =>
  s === 'critical' || s === 'destroyed' ? COLORS.critical : s === 'high' || s === 'severe' ? COLORS.high : s === 'moderate' ? COLORS.moderate : s === 'low' || s === 'minor' ? COLORS.low : COLORS.slate;
