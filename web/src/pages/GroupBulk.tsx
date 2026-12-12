// Group admin tools: clock several people in/out together, and log past days for several people at once.
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, type PublicUser, type Status } from '../api';
import { Avatar, Button, ErrorText, Field, fmt12, fmtDate, inputCls, Sheet, STATUS_LABEL, WEEKDAYS } from '../ui';

export interface PickMember extends PublicUser { today: string | null; todayIn: string | null; todayOut: string | null }

function nowHHMM() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}
function todayISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(new Date());
}

/** Checkbox list with "select all". `note` shows a short state next to each name. */
function MemberPicker({ members, selected, onChange, note, disabled }: {
  members: PickMember[]; selected: Set<number>; onChange: (s: Set<number>) => void;
  note?: (m: PickMember) => string | null; disabled?: (m: PickMember) => boolean;
}) {
  const pickable = members.filter((m) => !disabled?.(m));
  const all = pickable.length > 0 && pickable.every((m) => selected.has(m.id));
  const toggle = (id: number) => { const s = new Set(selected); if (s.has(id)) s.delete(id); else s.add(id); onChange(s); };
  return (
    <div className="bg-white border border-line rounded-2xl">
      <label className="flex items-center gap-3 px-3 py-2.5 border-b border-line font-semibold cursor-pointer">
        <input type="checkbox" className="size-4 accent-[var(--color-stamp)]" checked={all}
          onChange={() => onChange(all ? new Set() : new Set(pickable.map((m) => m.id)))} />
        Everyone ({selected.size} of {pickable.length} picked)
      </label>
      <ul className="max-h-64 overflow-y-auto divide-y divide-line">
        {members.map((m) => {
          const off = disabled?.(m) ?? false;
          return (
            <li key={m.id}>
              <label className={`flex items-center gap-3 px-3 py-2 ${off ? 'opacity-45' : 'cursor-pointer'}`}>
                <input type="checkbox" className="size-4 accent-[var(--color-stamp)]" disabled={off} checked={selected.has(m.id)} onChange={() => toggle(m.id)} />
                <Avatar user={m} size={28} />
                <span className="flex-1 min-w-0 truncate font-semibold">{m.displayName}</span>
                {note?.(m) && <span className="text-xs text-ink-soft shrink-0">{note(m)}</span>}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface ClockResult { done: { id: number; name: string }[]; skipped: { id: number; name: string; why: string }[] }

export function GroupClockSheet({ open, onClose, groupId, members }: { open: boolean; onClose: () => void; groupId: number; members: PickMember[] }) {
  const [action, setAction] = useState<'in' | 'out'>('in');
  const [time, setTime] = useState(nowHHMM());
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<ClockResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Default: clocking out → whoever is in now; clocking in → whoever hasn't logged today.
  const canPick = (m: PickMember) => action === 'in' ? !m.today : m.today === 'in';
  useEffect(() => {
    if (!open) return;
    setTime(nowHHMM()); setResult(null); setErr(null);
    setSelected(new Set(members.filter(canPick).map((m) => m.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, action]);

  const run = async () => {
    setBusy(true); setErr(null);
    try { setResult(await api.post<ClockResult>(`/groups/${groupId}/bulk/clock`, { userIds: [...selected], action, time })); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Clock in together">
      {result ? (
        <div className="space-y-3">
          <p className="font-display text-xl font-bold">{result.done.length ? `Clocked ${action} ${result.done.length} ${result.done.length === 1 ? 'person' : 'people'} at ${fmt12(time)}.` : 'Nobody was clocked ' + action + '.'}</p>
          {result.done.length > 0 && <p className="text-ink-soft">{result.done.map((d) => d.name).join(', ')}</p>}
          {result.skipped.length > 0 && (
            <div className="rounded-xl bg-real-soft p-3 text-sm">
              <p className="font-semibold mb-1">Skipped</p>
              <ul className="space-y-0.5">{result.skipped.map((s) => <li key={s.id}>{s.name}: {s.why}</li>)}</ul>
            </div>
          )}
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Clock in or out">
            {(['in', 'out'] as const).map((a) => (
              <button key={a} role="radio" aria-checked={action === a} onClick={() => setAction(a)}
                className={`rounded-xl border px-3 py-2.5 font-semibold ${action === a ? 'bg-ink text-paper border-ink' : 'bg-white border-line'}`}>
                {a === 'in' ? 'Clock in' : 'Clock out'}
              </button>
            ))}
          </div>
          <Field label="Time" hint="Everyone picked gets this exact time. Each person gets a notification.">
            <input type="time" className={`${inputCls} tnum text-lg`} value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <MemberPicker members={members} selected={selected} onChange={setSelected} disabled={(m) => !canPick(m)}
            note={(m) => m.today === 'in' ? `in since ${fmt12(m.todayIn)}` : m.today === 'done' ? `out at ${fmt12(m.todayOut)}` : m.today ? STATUS_LABEL[m.today as Status] ?? m.today : null} />
          <ErrorText error={err} />
          <Button kind={action === 'in' ? 'stamp' : 'primary'} className="w-full py-3 text-lg" disabled={busy || !selected.size} onClick={run}>
            Clock {action} {selected.size} {selected.size === 1 ? 'person' : 'people'} at {fmt12(time)}
          </Button>
        </div>
      )}
    </Sheet>
  );
}

interface BulkResult {
  preview: boolean; created: number; replaced: number; skipped: number;
  people: { id: number; name: string; created: number; replaced: number; skipped: number }[];
  problems: { name: string; date: string; why: string }[];
}

const STATUSES: Status[] = ['onsite', 'absent', 'class_suspension', 'storm_suspension', 'holiday'];

export function BulkLogSheet({ open, onClose, groupId, members }: { open: boolean; onClose: () => void; groupId: number; members: PickMember[] }) {
  const today = todayISO();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [f, setF] = useState({ from: '', to: today, status: 'onsite' as Status, realIn: '07:00', realOut: '18:00', skipHolidays: true, mode: 'skip' as 'skip' | 'replace', reason: '' });
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [preview, setPreview] = useState<BulkResult | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (open) { setResult(null); setPreview(null); setErr(null); } }, [open]);

  const body = useMemo(() => ({
    userIds: [...selected], from: f.from, to: f.to, weekdays, status: f.status,
    realIn: f.status === 'onsite' ? f.realIn : null, realOut: f.status === 'onsite' ? f.realOut : null,
    skipHolidays: f.skipHolidays, mode: f.mode, reason: f.reason || null,
  }), [selected, f, weekdays]);

  // Live preview of how many days this would write.
  useEffect(() => {
    setPreview(null);
    if (!open || !selected.size || !f.from || !f.to || !weekdays.length) return;
    if (f.mode === 'replace' && !f.reason.trim()) return;
    const t = setTimeout(() => {
      api.post<BulkResult>(`/groups/${groupId}/bulk/logs`, { ...body, preview: true })
        .then((r) => { setPreview(r); setErr(null); })
        .catch((e) => setErr(e instanceof ApiError ? e.message : 'Could not check those dates'));
    }, 300);
    return () => clearTimeout(t);
  }, [open, body, groupId, selected.size, f.from, f.to, f.mode, f.reason, weekdays.length]);

  const run = async () => {
    setBusy(true); setErr(null);
    try { setResult(await api.post<BulkResult>(`/groups/${groupId}/bulk/logs`, body)); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const toggleDay = (d: number) => setWeekdays((w) => w.includes(d) ? w.filter((x) => x !== d) : [...w, d].sort());
  const writes = preview ? preview.created + preview.replaced : 0;

  return (
    <Sheet open={open} onClose={onClose} title="Add past days">
      {result ? (
        <div className="space-y-3">
          <p className="font-display text-xl font-bold">Saved {result.created + result.replaced} day{result.created + result.replaced === 1 ? '' : 's'}.</p>
          <ul className="text-sm space-y-0.5">
            {result.people.map((p) => <li key={p.id}><strong>{p.name}</strong>: {p.created} added{p.replaced ? `, ${p.replaced} replaced` : ''}{p.skipped ? `, ${p.skipped} skipped` : ''}</li>)}
          </ul>
          {result.problems.length > 0 && (
            <div className="rounded-xl bg-real-soft p-3 text-sm">
              <p className="font-semibold mb-1">Not saved</p>
              <ul>{result.problems.map((p, i) => <li key={i}>{p.name}, {fmtDate(p.date)}: {p.why}</li>)}</ul>
            </div>
          )}
          <p className="text-sm text-ink-soft">Each person got one notification, and every day shows in their edit history.</p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">For days from before you started using the app. Pick who, which dates, and the times everyone had.</p>
          <MemberPicker members={members} selected={selected} onChange={setSelected} />
          <div className="grid grid-cols-2 gap-3">
            <Field label="From"><input type="date" className={inputCls} max={today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label="To"><input type="date" className={inputCls} max={today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold mb-1">Only on these days</legend>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button type="button" key={d} onClick={() => toggleDay(d)} aria-pressed={weekdays.includes(d)}
                  className={`rounded-full px-3 py-1.5 text-sm font-semibold border ${weekdays.includes(d) ? 'bg-ink text-paper border-ink' : 'bg-white border-line'}`}>{WEEKDAYS[d]}</button>
              ))}
            </div>
          </fieldset>
          <Field label="Status">
            <select className={inputCls} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Status })}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
          {f.status === 'onsite' && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="Real IN"><input type="time" className={`${inputCls} tnum`} value={f.realIn} onChange={(e) => setF({ ...f, realIn: e.target.value })} /></Field>
              <Field label="Real OUT"><input type="time" className={`${inputCls} tnum`} value={f.realOut} onChange={(e) => setF({ ...f, realOut: e.target.value })} /></Field>
            </div>
          )}
          <label className="flex gap-3 items-center text-sm">
            <input type="checkbox" className="size-4 accent-[var(--color-stamp)]" checked={f.skipHolidays} onChange={(e) => setF({ ...f, skipHolidays: e.target.checked })} />
            Skip holidays and suspensions
          </label>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-semibold mb-1">Days someone already logged</legend>
            <label className="flex gap-3 items-center text-sm"><input type="radio" name="mode" className="accent-[var(--color-stamp)]" checked={f.mode === 'skip'} onChange={() => setF({ ...f, mode: 'skip' })} />Leave them as they are</label>
            <label className="flex gap-3 items-center text-sm"><input type="radio" name="mode" className="accent-[var(--color-stamp)]" checked={f.mode === 'replace'} onChange={() => setF({ ...f, mode: 'replace' })} />Replace them with these times</label>
          </fieldset>
          {f.mode === 'replace' && (
            <Field label="Reason" hint="Needed when replacing. It's saved in each person's edit history.">
              <input className={inputCls} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="e.g. Copying our paper DTR for October" />
            </Field>
          )}
          {preview && (
            <p className={`rounded-xl p-3 text-sm ${writes ? 'bg-stamp-soft' : 'bg-line/60'}`}>
              {writes
                ? <>This adds <strong>{preview.created}</strong> day{preview.created === 1 ? '' : 's'}{preview.replaced ? <>, replaces <strong>{preview.replaced}</strong></> : null} across {preview.people.filter((p) => p.created + p.replaced).length} {preview.people.length === 1 ? 'person' : 'people'}{preview.skipped ? `, and skips ${preview.skipped}` : ''}.</>
                : `Nothing to add. ${preview.skipped ? `${preview.skipped} day${preview.skipped === 1 ? ' is' : 's are'} already logged or a holiday.` : 'No dates match those weekdays.'}`}
            </p>
          )}
          <ErrorText error={err} />
          <Button className="w-full py-3" disabled={busy || !writes} onClick={run}>{writes ? `Save ${writes} day${writes === 1 ? '' : 's'}` : 'Save days'}</Button>
        </div>
      )}
    </Sheet>
  );
}
