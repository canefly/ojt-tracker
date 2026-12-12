import { useEffect, useRef, useState } from 'react';
import { shrinkPhoto } from './PhotoCrop';
import { Link } from 'react-router';
import { api, ApiError, type Bank, type CalEvent, type Log, type Me, type PaperDay, type Photo, type PublicUser, type Status } from './api';
import { useAuth, useMe } from './auth';
import { ago, Avatar, Button, ErrorText, EVENT_LABEL, Field, fmt12, fmtDate, fmtH, inputCls, Sheet, STATUS_LABEL, useAsync } from './ui';

/** Note + photos for one of your own days. Private to you. */
export function DayExtras({ date }: { date: string }) {
  const { data, setData } = useAsync(() => api.get<{ note: string; photos: Photo[] }>(`/me/days/${date}`), [date]);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState<Photo | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (data) setNote(data.note); }, [data]);

  const saveNote = async () => {
    if (!data || note === data.note) return;
    setSaved('saving');
    try { await api.put(`/me/days/${date}/note`, { body: note }); setData({ ...data, note }); setSaved('saved'); }
    catch (e) { setErr((e as Error).message); setSaved('idle'); }
  };
  const addPhotos = async (files: FileList | null) => {
    if (!files || !data) return;
    setErr(null);
    let photos = data.photos;
    for (const f of Array.from(files)) {
      try { photos = [...photos, await api.upload<Photo>(`/me/days/${date}/photos`, await shrinkPhoto(f))]; setData({ ...data, photos }); }
      catch (e) { setErr((e as Error).message); break; }
    }
    if (fileRef.current) fileRef.current.value = '';
  };
  const removePhoto = async (p: Photo) => {
    if (!data || !confirm('Delete this photo?')) return;
    await api.del(`/photos/${p.id}`);
    setData({ ...data, photos: data.photos.filter((x) => x.id !== p.id) });
    setView(null);
  };

  if (!data) return null;
  return (
    <div className="space-y-3">
      <Field label="Notes" hint={saved === 'saving' ? 'Saving…' : saved === 'saved' ? 'Saved. Only you can see this.' : 'Only you can see this.'}>
        <textarea className={`${inputCls} min-h-24`} value={note} onChange={(e) => { setNote(e.target.value); setSaved('idle'); }} onBlur={saveNote}
          placeholder="What did you work on? Anything to remember?" maxLength={5000} />
      </Field>
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-semibold">Photos</span>
          <Button kind="ghost" className="!py-1.5 text-sm" onClick={() => fileRef.current?.click()}>Add photos</Button>
          <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
        </div>
        {data.photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {data.photos.map((p) => (
              <button key={p.id} onClick={() => setView(p)} className="aspect-square rounded-xl overflow-hidden bg-line">
                <img src={p.url} alt="" className="size-full object-cover" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        <ErrorText error={err} />
      </div>
      {view && (
        <div className="fixed inset-0 z-[60] bg-ink/90 grid place-items-center p-4" onClick={() => setView(null)}>
          <img src={view.url} alt="" className="max-h-[80vh] max-w-full rounded-xl" />
          <div className="absolute bottom-6 flex gap-3" onClick={(e) => e.stopPropagation()}>
            <Button kind="ghost" onClick={() => setView(null)}>Close</Button>
            <Button kind="danger" onClick={() => removePhoto(view)}>Delete photo</Button>
          </div>
        </div>
      )}
    </div>
  );
}

interface HistoryRow {
  id: number; at: string; action: string; reason: string | null; isCorrection: boolean; aiApp: string | null;
  before: { status: Status; realIn: string | null; realOut: string | null } | null;
  after: { status: Status; realIn: string | null; realOut: string | null } | null;
  by: PublicUser | null;
}

function describe(s: HistoryRow['after']) {
  if (!s) return 'nothing';
  if (s.status !== 'onsite') return STATUS_LABEL[s.status];
  return `${fmt12(s.realIn)} – ${s.realOut ? fmt12(s.realOut) : '…'}`;
}

function History({ userId, date }: { userId: number | 'me'; date: string }) {
  const { data } = useAsync(() => api.get<HistoryRow[]>(`/logs/${userId}/${date}/history`), [userId, date]);
  if (!data?.length) return null;
  return (
    <details className="group">
      <summary className="cursor-pointer text-sm font-semibold text-ink-soft">Edit history ({data.length})</summary>
      <ol className="mt-3 space-y-3 border-l-2 border-line pl-4">
        {data.map((h) => (
          <li key={h.id} className="text-sm">
            <div className="flex items-center gap-2">
              {h.by && <Avatar user={h.by} size={20} />}
              <span className="font-semibold">{h.by?.displayName ?? 'Someone'}</span>
              <span className="text-ink-soft">{h.action === 'create' ? 'logged' : h.action === 'delete' ? 'deleted' : h.isCorrection ? 'corrected' : 'changed'}, {ago(h.at)}{h.aiApp ? ` through ${h.aiApp}` : ''}</span>
            </div>
            <p className="tnum mt-0.5">{h.action === 'create' ? describe(h.after) : h.action === 'delete' ? `was ${describe(h.before)}` : `${describe(h.before)} → ${describe(h.after)}`}</p>
            {h.reason && <p className="text-ink-soft italic">“{h.reason}”</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

const STATUSES: Status[] = ['onsite', 'absent', 'class_suspension', 'storm_suspension', 'holiday'];

/** Edit a day's real log. Asks for a reason only when the server says one is needed. */
function LogEditor({ userId, date, log, today, onSaved }: { userId: number | 'me'; date: string; log: Log | undefined; today: string; onSaved: () => void }) {
  const [status, setStatus] = useState<Status>(log?.status ?? 'onsite');
  const [realIn, setIn] = useState(log?.realIn ?? '');
  const [realOut, setOut] = useState(log?.realOut ?? '');
  const [reason, setReason] = useState('');
  const [needReason, setNeedReason] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const future = date > today;

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      await api.put(`/logs/${userId}/${date}`, { status, realIn: realIn || null, realOut: realOut || null, reason: reason || null });
      setNeedReason(null); setReason(''); onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'reason_required') setNeedReason(e.message);
      else setErr((e as Error).message);
    } finally { setBusy(false); }
  };
  const remove = async () => {
    const r = prompt('Why are you deleting this day? (needed for the edit history)');
    if (!r) return;
    try { await api.del(`/logs/${userId}/${date}`, { reason: r }); onSaved(); } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Status">
        {STATUSES.filter((s) => !(future && s === 'onsite')).map((s) => (
          <button key={s} role="radio" aria-checked={status === s} onClick={() => setStatus(s)}
            className={`rounded-full px-3 py-1.5 text-sm font-semibold border ${status === s ? 'bg-ink text-paper border-ink' : 'bg-white border-line'}`}>
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>
      {status === 'onsite' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Real IN"><input type="time" className={`${inputCls} tnum`} value={realIn} onChange={(e) => setIn(e.target.value)} /></Field>
          <Field label="Real OUT"><input type="time" className={`${inputCls} tnum`} value={realOut} onChange={(e) => setOut(e.target.value)} /></Field>
        </div>
      )}
      {status !== 'onsite' && <p className="text-sm text-ink-soft">Counts as 0 hours, and extra hours won't be placed on this day.</p>}
      {needReason && (
        <Field label="Reason" hint={needReason}>
          <input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Forgot to clock out, left at 5" autoFocus />
        </Field>
      )}
      <ErrorText error={err} />
      <div className="flex gap-2">
        <Button onClick={save} disabled={busy || (!!needReason && !reason.trim())}>{log ? 'Save changes' : 'Save day'}</Button>
        {log && <Button kind="danger" onClick={remove}>Delete</Button>}
      </div>
    </div>
  );
}

export const SHIFTS = [
  ['whole', 'Whole day', 'Starts at your paper IN and can fill the whole day, like 8:00 AM – 5:00 PM. Anything more moves on to the next free day.'],
  ['morning', 'Morning', 'Only before lunch, like 8:00 AM – 12:00 PM. Good if you have class in the afternoon.'],
  ['afternoon', 'Afternoon', 'Only after lunch, like 1:00 PM – 5:00 PM. Good if you have class in the morning.'],
] as const;

/** Whole day / Morning / Afternoon switch for where carried-over hours sit. It's the person's own setting, so it moves every extra-hours day at once. */
function ShiftToggle({ onChanged }: { onChanged?: () => void }) {
  const me = useMe();
  const { setMe } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cur = me.settings.spill_shift;
  const pick = async (v: Me['settings']['spill_shift']) => {
    if (v === cur || busy) return;
    setBusy(true); setErr(null);
    try { setMe(await api.patch<Me>('/me', { settings: { spill_shift: v } })); onChanged?.(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2">
      <div className="inline-flex rounded-full border border-stamp/40 bg-white p-0.5" role="radiogroup" aria-label="Time of day for extra hours">
        {SHIFTS.map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={cur === v} disabled={busy} onClick={() => pick(v)}
            className={`rounded-full px-3 py-1 text-sm font-semibold ${cur === v ? 'bg-stamp text-white' : 'text-ink-soft'}`}>
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-ink-soft mt-1">Moves all your extra-hours days. Morning and Afternoon hold up to 4 hours a day; anything more is banked for you to place.</p>
      <ErrorText error={err} />
    </div>
  );
}

export function PaperBlock({ day, canShift, onChanged, userId, canPlace }: {
  day: PaperDay; canShift?: boolean; onChanged?: () => void; userId?: number | 'me'; canPlace?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const takeBack = async () => {
    setBusy(true); setErr(null);
    try { await api.del(`/bank/${userId ?? 'me'}/${day.date}`); onChanged?.(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className={`stamp rounded-2xl p-3 bg-stamp-soft/50 ${day.projected ? 'opacity-70' : ''}`}>
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">On paper{day.projected ? ' (projected)' : ''}</span>
        <span className="font-display font-bold text-xl tnum">{fmtH(day.paperMin)}</span>
      </div>
      <p className="tnum font-display text-lg">{fmt12(day.paperIn)} – {fmt12(day.paperOut)}</p>
      {day.spillFrom.length > 0 && <p className="text-sm mt-1">Extra hours from {day.spillFrom.map((s) => `${fmtDate(s.date, false)} (${fmtH(s.min)})`).join(', ')}</p>}
      {day.fromBank > 0 && (
        <div className="text-sm mt-1">
          <p>{fmtH(day.fromBank)} of banked hours placed here.</p>
          {canPlace && <button type="button" disabled={busy} onClick={takeBack} className="underline underline-offset-4 font-semibold">Move them back to the bank</button>}
          <ErrorText error={err} />
        </div>
      )}
      {canShift && day.kind === 'spill' && <ShiftToggle onChanged={onChanged} />}
      {day.spillTo.length > 0 && <p className="text-sm mt-1">{fmtH(day.extraMin)} extra moved to {day.spillTo.map((s) => `${fmtDate(s.date)} (${fmtH(s.min)})`).join(', ')}</p>}
    </div>
  );
}

export function DaySheet({ open, onClose, date, userId, isSelf, canEdit, today, log, paper, events, bank, onChanged }: {
  open: boolean; onClose: () => void; date: string; userId: number | 'me'; isSelf: boolean; canEdit: boolean; today: string;
  log: Log | undefined; paper: PaperDay | undefined; events: CalEvent[]; bank?: Bank; onChanged: () => void;
}) {
  const canTakeBank = canEdit && !!bank && bank.leftMin > 0 && !log && events.length === 0 && !!bank.since && date > bank.since;
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [date]);
  return (
    <Sheet open={open} onClose={onClose} title={fmtDate(date)}>
      <div className="space-y-4">
        {events.map((e) => (
          <p key={e.id} className="rounded-xl bg-sky/10 text-sky px-3 py-2 text-sm font-semibold">{EVENT_LABEL[e.type] ?? e.type}: {e.name}</p>
        ))}

        <div className="rounded-2xl p-3 bg-real-soft border border-real">
          <div className="flex items-baseline justify-between">
            <span className="font-semibold">Real</span>
            {paper?.kind === 'onsite' && !paper.open && <span className="font-display font-bold text-xl tnum">{fmtH(paper.workedMin)}</span>}
          </div>
          {log ? (
            log.status === 'onsite'
              ? <p className="tnum font-display text-lg">{fmt12(log.realIn)} – {log.realOut ? fmt12(log.realOut) : 'still in'}{paper?.lunchApplied ? <span className="block text-sm font-sans text-ink-soft">Lunch hour taken off</span> : null}</p>
              : <p className="font-display text-lg">{STATUS_LABEL[log.status]}</p>
          ) : <p className="text-ink-soft">{paper?.kind === 'spill' ? 'Not onsite. This day holds extra hours on paper.' : 'Nothing logged.'}</p>}
          {canEdit && !editing && <Button kind="ghost" className="mt-2 !py-1.5 text-sm" onClick={() => setEditing(true)}>{log ? 'Edit day' : 'Log this day'}</Button>}
        </div>

        {editing && <LogEditor userId={userId} date={date} log={log} today={today} onSaved={() => { setEditing(false); onChanged(); }} />}

        {paper && paper.paperMin > 0 && <PaperBlock day={paper} canShift={isSelf} onChanged={onChanged} userId={userId} canPlace={canEdit} />}
        {canTakeBank && <PlaceHere date={date} userId={userId} bank={bank!} onChanged={onChanged} />}

        {isSelf && <DayExtras date={date} />}
        {log && <History userId={userId} date={date} />}
      </div>
    </Sheet>
  );
}

const hoursOptions = (left: number) => [...new Set([left, ...Array.from({ length: Math.floor(left / 60) }, (_, i) => (i + 1) * 60)])].sort((a, b) => b - a);

/** In a day sheet: put some banked hours on this free day. The server only keeps what fits the person's shift. */
function PlaceHere({ date, userId, bank, onChanged }: { date: string; userId: number | 'me'; bank: Bank; onChanged: () => void }) {
  const [min, setMin] = useState(bank.leftMin);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => setMin(bank.leftMin), [bank.leftMin]);
  const place = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/bank/${userId}/place`, { date, minutes: min }); onChanged(); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="rounded-2xl border border-dashed border-stamp p-3 space-y-2">
      <p className="font-semibold">Put banked hours here</p>
      <p className="text-sm text-ink-soft">{fmtH(bank.leftMin)} is waiting in the bank. This day only takes what fits the shift; the rest stays banked.</p>
      <div className="flex gap-2 items-center">
        <select className={`${inputCls} !w-auto`} value={min} onChange={(e) => setMin(Number(e.target.value))} aria-label="How many hours">
          {hoursOptions(bank.leftMin).map((m) => <option key={m} value={m}>{fmtH(m)}</option>)}
        </select>
        <Button type="button" disabled={busy} onClick={place}>Put them here</Button>
      </div>
      <ErrorText error={err} />
    </div>
  );
}

/**
 * Gentle note when extra hours didn't fit the morning/afternoon window. Not a perk: it asks where they should go,
 * and spreading them automatically first asks the person to check with their HR or coordinator.
 */
export function BankNote({ bank, userId, name, onChanged, calendarLink }: {
  bank: Bank; userId: number | 'me'; name?: string; onChanged: () => void; calendarLink?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (bank.leftMin <= 0 && !msg) return null;
  const spread = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ placed: { date: string; min: number }[] }>(`/bank/${userId}/spread`, {});
      setMsg(`Placed on ${r.placed.map((p) => `${fmtDate(p.date, false)} (${fmtH(p.min)})`).join(', ')}.`);
      setAsking(false); onChanged();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const who = name ? `${name}'s` : 'Your';
  return (
    <div className="rounded-2xl border border-stamp/50 bg-stamp-soft/40 p-3 space-y-2" data-tour="bank-note">
      {bank.leftMin > 0 ? <>
        <p className="font-semibold">{fmtH(bank.leftMin)} of extra hours didn't fit {name ? 'their' : 'your'} shift</p>
        <p className="text-sm">{who} next free day was already as full as the shift allows, so these are banked, not lost. Which day should they go on?</p>
        {!asking ? (
          <div className="flex flex-wrap gap-2">
            {calendarLink
              ? <Link to="/calendar" className="rounded-full bg-ink text-white px-4 py-2 text-sm font-semibold">Pick a day</Link>
              : <p className="text-sm text-ink-soft w-full">Tap a free day on the calendar below to put them there.</p>}
            <Button type="button" kind="ghost" className="!py-2 text-sm" onClick={() => setAsking(true)}>Spread them for me</Button>
          </div>
        ) : (
          <div className="rounded-xl bg-white border border-line p-3 space-y-2">
            <p className="font-semibold text-sm">Check with your HR or OJT coordinator first</p>
            <p className="text-sm text-ink-soft">This fills the next free days on paper, up to 4 hours each. Many offices count only the hours you actually worked that day and never move them around, so make sure whoever signs {name ? 'their' : 'your'} DTR is fine with this.</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={busy} className="!py-2 text-sm" onClick={spread}>I checked, spread them</Button>
              <Button type="button" kind="quiet" className="!py-2 text-sm" onClick={() => setAsking(false)}>Not now</Button>
            </div>
          </div>
        )}
        <Link to="/help#banked-hours" className="block text-sm underline underline-offset-4">How banked hours work</Link>
      </> : null}
      {msg && <p className="text-sm text-live font-semibold">{msg}</p>}
      <ErrorText error={err} />
    </div>
  );
}
