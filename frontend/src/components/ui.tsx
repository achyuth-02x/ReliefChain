import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Info, Inbox, Loader2, RefreshCw, WifiOff, X, FlaskConical } from 'lucide-react';
import { timeAgo } from '../lib/format';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- layout

export function PageHeader({ title, subtitle, icon, actions }: { title: string; subtitle?: ReactNode; icon?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="flex items-start gap-3">
        {icon && <div className="mt-0.5 rounded-xl bg-blue-600/10 p-2.5 text-blue-700">{icon}</div>}
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">{title}</h1>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className, bodyClassName, icon }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string; icon?: ReactNode;
}) {
  return (
    <section className={cx('animate-slide-up rounded-2xl border border-slate-200/80 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {icon && <span className="text-slate-400">{icon}</span>}
            <div className="min-w-0">
              {title && <h2 className="truncate text-sm font-semibold text-slate-800">{title}</h2>}
              {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
            </div>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx('p-4 sm:p-5', bodyClassName)}>{children}</div>
    </section>
  );
}

const TONES = {
  blue: 'bg-blue-50 text-blue-700',
  red: 'bg-red-50 text-red-700',
  orange: 'bg-orange-50 text-orange-700',
  green: 'bg-emerald-50 text-emerald-700',
  slate: 'bg-slate-100 text-slate-700',
  violet: 'bg-violet-50 text-violet-700',
  navy: 'bg-navy-900 text-white',
} as const;
export type Tone = keyof typeof TONES;

export function StatCard({ label, value, icon, tone = 'blue', hint, pulse }: { label: string; value: ReactNode; icon: ReactNode; tone?: Tone; hint?: ReactNode; pulse?: boolean }) {
  return (
    <div className="animate-slide-up rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        <span className={cx('rounded-lg p-2', TONES[tone], pulse && 'animate-pulse-ring')}>{icon}</span>
      </div>
      <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

export function Badge({ children, tone = 'slate', className, title }: { children: ReactNode; tone?: Tone; className?: string; title?: string }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', TONES[tone], className)}>
      {children}
    </span>
  );
}

export const severityTone = (s: string | null | undefined): Tone =>
  s === 'critical' || s === 'destroyed' || s === 'P1' ? 'red' : s === 'high' || s === 'severe' || s === 'P2' ? 'orange' : s === 'moderate' || s === 'P3' ? 'blue' : s === 'low' || s === 'minor' || s === 'none' ? 'green' : 'slate';

export const statusTone = (s: string): Tone =>
  ({ confirmed: 'green', distributed: 'violet', arrived: 'orange', in_transit: 'blue', dispatched: 'blue', allocated: 'slate', cancelled: 'red', pending: 'orange', failed: 'red' } as Record<string, Tone>)[s] ?? 'slate';

export function DemoBadge({ show = true, label = 'Demo data' }: { show?: boolean; label?: string }) {
  if (!show) return null;
  return (
    <Badge tone="violet" title="Demonstration data, not a real event or measurement" className="uppercase tracking-wide">
      <FlaskConical size={11} /> {label}
    </Badge>
  );
}

// ---------------------------------------------------------------- buttons & inputs

type BtnVariant = 'primary' | 'secondary' | 'danger' | 'ghost' | 'success';
const BTN: Record<BtnVariant, string> = {
  primary: 'bg-blue-600 text-white hover:bg-blue-700 focus-visible:ring-blue-500',
  secondary: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus-visible:ring-slate-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:ring-emerald-500',
  ghost: 'text-slate-600 hover:bg-slate-100 focus-visible:ring-slate-400',
};

export function Button({ variant = 'primary', size = 'md', loading, icon, children, className, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode;
}) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60',
        size === 'sm' ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-sm',
        BTN[variant],
        className,
      )}
    >
      {loading ? <Loader2 size={size === 'sm' ? 13 : 15} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}

/** Explicit width classes (e.g. "w-64") replace the default full width. */
const widthAware = (base: string, className?: string) => (/(^|\s)w-/.test(className ?? '') ? base.replace('w-full ', '') : base);
const inputBase = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm transition placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-50';

export function Field({ label, error, hint, children, required, className }: { label: string; error?: string; hint?: ReactNode; children: (id: string) => ReactNode; required?: boolean; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-700">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      {children(id)}
      {error ? <p className="mt-1 text-xs text-red-600" role="alert">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

export const Input = ({ className, invalid, ...p }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) => (
  <input {...p} aria-invalid={invalid || undefined} className={cx(widthAware(inputBase, className), invalid && 'border-red-400 focus:border-red-500 focus:ring-red-500/20', className)} />
);
export const Select = ({ className, invalid, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) => (
  <select {...p} aria-invalid={invalid || undefined} className={cx(widthAware(inputBase, className), 'pr-8', invalid && 'border-red-400', className)}>{children}</select>
);
export const Textarea = ({ className, invalid, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) => (
  <textarea {...p} aria-invalid={invalid || undefined} className={cx(widthAware(inputBase, className), 'min-h-[80px]', invalid && 'border-red-400', className)} />
);

// ---------------------------------------------------------------- states

export function Loading({ label = 'Loading…', className }: { label?: string; className?: string }) {
  return (
    <div className={cx('flex items-center justify-center gap-2 py-10 text-sm text-slate-500', className)} role="status">
      <Loader2 size={18} className="animate-spin text-blue-600" /> {label}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-slate-200/70', className)} />;
}

export function EmptyState({ title, message, icon, action }: { title: string; message?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
      <div className="mb-3 rounded-full bg-slate-100 p-3 text-slate-400">{icon ?? <Inbox size={22} />}</div>
      <p className="text-sm font-semibold text-slate-700">{title}</p>
      {message && <p className="mt-1 max-w-sm text-sm text-slate-500">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, compact }: { error: Error | null; onRetry?: () => void; compact?: boolean }) {
  if (!error) return null;
  const offline = (error as any).code === 'network';
  return (
    <div className={cx('flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 text-red-800', compact ? 'p-3' : 'p-4')} role="alert">
      {offline ? <WifiOff size={18} className="mt-0.5 shrink-0" /> : <AlertTriangle size={18} className="mt-0.5 shrink-0" />}
      <div className="flex-1 text-sm">
        <p className="font-medium">{offline ? 'Connection problem' : 'Could not load data'}</p>
        <p className="mt-0.5 text-red-700">{error.message}</p>
      </div>
      {onRetry && <Button size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={onRetry}>Retry</Button>}
    </div>
  );
}

/** Shown when a refresh failed but the last successful data is still displayed. */
export function StaleBanner({ lastUpdated, error, onRetry }: { lastUpdated: Date | null; error: Error | null; onRetry?: () => void }) {
  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm text-amber-900" role="status">
      <AlertTriangle size={16} className="shrink-0" />
      <span className="flex-1">
        <strong>Showing stale data</strong> from {lastUpdated ? `${lastUpdated.toLocaleTimeString()} (${timeAgo(lastUpdated)})` : 'an earlier load'}. Latest refresh failed: {error?.message}
      </span>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry} icon={<RefreshCw size={13} />}>Retry</Button>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children, className }: { tone?: 'info' | 'warning' | 'error' | 'success'; title?: string; children: ReactNode; className?: string }) {
  const styles = {
    info: ['border-blue-200 bg-blue-50 text-blue-900', <Info key="i" size={16} />],
    warning: ['border-amber-300 bg-amber-50 text-amber-900', <AlertTriangle key="w" size={16} />],
    error: ['border-red-200 bg-red-50 text-red-800', <AlertTriangle key="e" size={16} />],
    success: ['border-emerald-200 bg-emerald-50 text-emerald-900', <CheckCircle2 key="s" size={16} />],
  } as const;
  const [cls, icon] = styles[tone];
  return (
    <div className={cx('flex gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm', cls, className)} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div>{title && <p className="font-semibold">{title}</p>}<div className={title ? 'mt-0.5' : ''}>{children}</div></div>
    </div>
  );
}

// ---------------------------------------------------------------- modal

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);
  if (!open) return null;
  const width = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return (
    <div className="fixed inset-0 z-[2000] flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cx('animate-slide-up flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl outline-none sm:rounded-2xl', width)}>
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- misc

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl bg-slate-200/60 p-1" role="tablist">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cx('rounded-lg px-3 py-1.5 text-sm font-medium transition', value === t.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900')}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 rounded-full bg-slate-200 px-1.5 text-xs text-slate-600">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function KeyValue({ items, cols = 2 }: { items: [ReactNode, ReactNode][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cx('grid gap-x-4 gap-y-2.5 text-sm', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2 sm:grid-cols-3')}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="mt-0.5 break-words font-medium text-slate-800">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProgressBar({ value, tone = 'blue' }: { value: number; tone?: 'blue' | 'green' | 'orange' }) {
  const color = { blue: 'bg-blue-600', green: 'bg-emerald-500', orange: 'bg-orange-500' }[tone];
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={Math.round(clamped)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-all duration-700', color)} style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function LastUpdated({ at, live }: { at: Date | null; live?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
      {live && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
      Updated {at ? timeAgo(at) : '—'}
    </span>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="min-w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/80 text-xs uppercase tracking-wide text-slate-500">
            {head.map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-2.5 font-medium first:pl-4 sm:first:pl-5">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
      {empty}
    </div>
  );
}
