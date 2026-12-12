import { useEffect, useState, type ReactNode } from 'react';
import type { PublicUser, Status } from './api';

// ---- Formatting ----

export function fmtH(min: number) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function fmt12(t: string | null | undefined) {
  if (!t) return '—';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS = WD;
export function fmtDate(d: string, withWeekday = true) {
  const dt = new Date(d + 'T00:00:00Z');
  return `${withWeekday ? WD[dt.getUTCDay()] + ', ' : ''}${MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}
export function fmtMonth(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;
}
export function ago(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const STATUS_LABEL: Record<Status, string> = {
  onsite: 'Onsite', absent: 'Absent', class_suspension: 'Class suspension', storm_suspension: 'Storm suspension', holiday: 'Holiday',
};
export const EVENT_LABEL: Record<string, string> = {
  holiday: 'Holiday', special_non_working: 'Special non-working day', class_suspension: 'Class suspension', storm_suspension: 'Storm suspension',
};

// ---- Components ----

export function Avatar({ user, size = 36 }: { user: Pick<PublicUser, 'displayName' | 'avatarUrl'>; size?: number }) {
  const initials = user.displayName.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  return user.avatarUrl
    ? <img src={user.avatarUrl} alt="" width={size} height={size} className="rounded-full object-cover shrink-0 bg-line" style={{ width: size, height: size, minWidth: size, aspectRatio: '1' }} />
    : <span aria-hidden className="rounded-full bg-ink text-paper grid place-items-center font-semibold shrink-0" style={{ width: size, height: size, minWidth: size, fontSize: size * 0.38 }}>{initials}</span>;
}

/** Progress ring: real hours fill in yellow over a navy track. */
export function Ring({ value, max, size = 120, stroke = 12, children }: { value: number; max: number; size?: number; stroke?: number; children?: ReactNode }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${Math.round(pct * 100)}% done`}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#E6E8EF" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-real)" strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 700ms ease' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

type BtnKind = 'primary' | 'stamp' | 'ghost' | 'danger' | 'quiet';
const BTN: Record<BtnKind, string> = {
  primary: 'bg-ink text-paper hover:bg-ink/90',
  stamp: 'bg-stamp text-white hover:bg-stamp/90',
  ghost: 'border border-line bg-white hover:border-ink/40',
  danger: 'border border-danger/30 text-danger bg-white hover:bg-danger/5',
  quiet: 'text-ink-soft hover:text-ink underline underline-offset-4',
};
export function Button({ kind = 'primary', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: BtnKind }) {
  return <button {...p} className={`rounded-xl px-4 py-2.5 font-semibold disabled:opacity-50 disabled:cursor-not-allowed ${BTN[kind]} ${className}`} />;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-sm font-semibold mb-1">{label}</span>
      {children}
      {hint && <span className="block text-xs text-ink-soft mt-1">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-xl border border-line bg-white px-3 py-2.5 focus:border-stamp outline-none';

export function ErrorText({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <p role="alert" className="text-sm text-danger font-medium">{error}</p>;
}

export function Card({ className = '', tour, children }: { className?: string; tour?: string; children: ReactNode }) {
  return <section data-tour={tour} className={`bg-white rounded-2xl border border-line p-4 ${className}`}>{children}</section>;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-ink/40" onClick={onClose} />
      <div className="relative bg-paper w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 pb-8">
        <div className="flex items-start justify-between gap-3 mb-4">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={onClose} className="text-ink-soft hover:text-ink px-2 text-2xl leading-none" aria-label="Close">×</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Loading() {
  return <p className="text-ink-soft py-10 text-center">Loading…</p>;
}

/** Tiny markdown for legal text: paragraphs, "- " lists, **bold**. */
export function Md({ text }: { text: string }) {
  const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p);
  return (
    <div className="space-y-3 text-[15px] leading-relaxed">
      {text.split(/\n\n+/).map((block, i) => {
        const lines = block.split('\n');
        if (lines.every((l) => /^\s*- |^\s{2,}/.test(l))) {
          const items: string[] = [];
          for (const l of lines) if (/^\s*- /.test(l)) items.push(l.replace(/^\s*- /, '')); else items[items.length - 1] += ' ' + l.trim();
          return <ul key={i} className="list-disc pl-5 space-y-1">{items.map((it, j) => <li key={j}>{bold(it)}</li>)}</ul>;
        }
        return <p key={i}>{bold(lines.join(' '))}</p>;
      })}
    </div>
  );
}

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fn().then((d) => { if (live) { setData(d); setError(null); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1), setData };
}
