import { AiApps } from './AiApps';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api, type Me, type Settings as S } from '../api';
import { useAuth, useMe } from '../auth';
import { PhotoCrop } from '../PhotoCrop';
import { SHIFTS } from '../Day';
import { ago, Avatar, Button, Card, ErrorText, Field, inputCls, Md, useAsync, WEEKDAYS } from '../ui';

function Profile() {
  const me = useMe();
  const { setMe } = useAuth();
  const groups = useAsync(() => api.get<{ id: number; name: string }[]>('/groups'), []);
  const [f, setF] = useState({ displayName: me.displayName, workplace: me.workplace, ojtStartDate: me.ojtStartDate ?? '', ojtEndDate: me.ojtEndDate ?? '', mainGroupId: me.mainGroupId ?? 0 });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<File | null>(null);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setMsg(null);
    try {
      setMe(await api.patch<Me>('/me', { displayName: f.displayName, workplace: f.workplace, ojtStartDate: f.ojtStartDate || null, ojtEndDate: f.ojtEndDate || null, mainGroupId: f.mainGroupId || null }));
      setMsg('Profile saved.');
    } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Card>
      <h2 className="text-lg font-bold mb-3">Profile</h2>
      <div className="flex items-center gap-4 mb-1">
        <Avatar user={me} size={72} />
        <div className="flex flex-wrap gap-2">
          <label className="cursor-pointer rounded-xl px-4 py-2.5 font-semibold border border-line bg-white focus-within:ring-2 focus-within:ring-sky">
            {me.avatarUrl ? 'Change photo' : 'Add a photo'}
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => { setPhotoErr(null); setPick(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          </label>
          {me.avatarUrl && <Button kind="quiet" onClick={async () => { try { setMe(await api.del<Me>('/me/avatar')); } catch (x) { setPhotoErr((x as Error).message); } }}>Remove</Button>}
        </div>
      </div>
      <ErrorText error={photoErr} />
      <PhotoCrop file={pick} onCancel={() => setPick(null)} onSave={async (out) => { setMe(await api.upload<Me>('/me/avatar', out)); setPick(null); }} />
      <div className="mb-4" />
      <form onSubmit={save} className="space-y-3">
        <Field label="Name"><input className={inputCls} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required /></Field>
        <Field label="OJT at">
          <select className={inputCls} value={f.workplace} onChange={(e) => setF({ ...f, workplace: e.target.value as Me['workplace'] })}>
            <option value="government">Government</option><option value="private">Private</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="OJT start"><input type="date" className={inputCls} value={f.ojtStartDate} onChange={(e) => setF({ ...f, ojtStartDate: e.target.value })} /></Field>
          <Field label="OJT end" hint="Optional"><input type="date" className={inputCls} value={f.ojtEndDate} onChange={(e) => setF({ ...f, ojtEndDate: e.target.value })} /></Field>
        </div>
        {groups.data && groups.data.length > 1 && (
          <Field label="Main group" hint="Its target and workplace rules are used for your hours.">
            <select className={inputCls} value={f.mainGroupId} onChange={(e) => setF({ ...f, mainGroupId: Number(e.target.value) })}>
              {groups.data.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </Field>
        )}
        <ErrorText error={err} />
        {msg && <p className="text-sm text-live font-semibold">{msg}</p>}
        <Button>Save profile</Button>
      </form>
    </Card>
  );
}

function Hours() {
  const me = useMe();
  const { setMe } = useAuth();
  const s = me.settings;
  const [f, setF] = useState<Pick<S, 'paper_default_in' | 'usual_in' | 'usual_out' | 'spill_weekdays' | 'spill_mode' | 'spill_shift'>>({
    paper_default_in: s.paper_default_in, usual_in: s.usual_in, usual_out: s.usual_out, spill_weekdays: s.spill_weekdays, spill_mode: s.spill_mode, spill_shift: s.spill_shift,
  });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toggleDay = (d: number) => setF({ ...f, spill_weekdays: f.spill_weekdays.includes(d) ? f.spill_weekdays.filter((x) => x !== d) : [...f.spill_weekdays, d].sort() });
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setMe(await api.patch<Me>('/me', { settings: f })); setMsg('Saved. Your paper record is updated.'); } catch (x) { setErr((x as Error).message); }
  };
  const reset = async () => {
    setMe(await api.patch<Me>('/me', { resetSettings: ['paper_default_in', 'usual_in', 'usual_out', 'spill_weekdays', 'spill_mode', 'spill_shift'] }));
    setMsg('Back to the defaults.');
  };
  return (
    <Card>
      <h2 className="text-lg font-bold mb-1">Hours</h2>
      <p className="text-sm text-ink-soft mb-3">Paper hours per day: {s.paper_cap_hours}h. Lunch: {s.lunch_minutes} minutes from {s.lunch_start}. These come from your main group.</p>
      <form onSubmit={save} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Usual IN"><input type="time" className={`${inputCls} tnum`} value={f.usual_in} onChange={(e) => setF({ ...f, usual_in: e.target.value })} /></Field>
          <Field label="Usual OUT"><input type="time" className={`${inputCls} tnum`} value={f.usual_out} onChange={(e) => setF({ ...f, usual_out: e.target.value })} /></Field>
        </div>
        <Field label="Paper IN on days with extra hours" hint="A full 8-hour day then shows 8:00 AM – 5:00 PM.">
          <input type="time" className={`${inputCls} tnum`} value={f.paper_default_in} onChange={(e) => setF({ ...f, paper_default_in: e.target.value })} />
        </Field>
        <fieldset>
          <legend className="text-sm font-semibold mb-1">Days that can get extra hours</legend>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button type="button" key={d} onClick={() => toggleDay(d)} aria-pressed={f.spill_weekdays.includes(d)}
                className={`rounded-full px-3 py-1.5 text-sm font-semibold border ${f.spill_weekdays.includes(d) ? 'bg-stamp text-white border-stamp' : 'bg-white border-line'}`}>{WEEKDAYS[d]}</button>
            ))}
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold mb-1">Where extra hours go</legend>
          {([['forward', 'Next free day after', 'Monday\'s extra goes to Tuesday.'], ['same_week_first', 'Earlier free days in the same week first', 'Wednesday\'s extra can fill an empty Monday.']] as const).map(([v, label, hint]) => (
            <label key={v} className="flex gap-3 items-start">
              <input type="radio" name="mode" className="mt-1 accent-[var(--color-stamp)]" checked={f.spill_mode === v} onChange={() => setF({ ...f, spill_mode: v })} />
              <span><span className="font-semibold">{label}</span><span className="block text-sm text-ink-soft">{hint}</span></span>
            </label>
          ))}
        </fieldset>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold mb-1">Time of day for extra hours</legend>
          {SHIFTS.map(([v, label, hint]) => (
            <label key={v} className="flex gap-3 items-start">
              <input type="radio" name="shift" className="mt-1 accent-[var(--color-stamp)]" checked={f.spill_shift === v} onChange={() => setF({ ...f, spill_shift: v })} />
              <span><span className="font-semibold">{label}</span><span className="block text-sm text-ink-soft">{hint}</span></span>
            </label>
          ))}
        </fieldset>
        <ErrorText error={err} />
        {msg && <p className="text-sm text-live font-semibold">{msg}</p>}
        <div className="flex gap-2"><Button>Save hours</Button><Button type="button" kind="quiet" onClick={reset}>Use defaults</Button></div>
      </form>
    </Card>
  );
}

function Security() {
  const [f, setF] = useState({ current: '', password: '' });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const sessions = useAsync(() => api.get<{ id: string; created_at: string; last_seen_at: string; user_agent: string; current: boolean }[]>('/me/sessions'), []);
  const change = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api.post('/me/password', f); setMsg('Password changed. Other devices were logged out.'); setF({ current: '', password: '' }); sessions.reload(); }
    catch (x) { setErr((x as Error).message); }
  };
  return (
    <Card>
      <h2 className="text-lg font-bold mb-3">Password and devices</h2>
      <form onSubmit={change} className="space-y-3">
        <Field label="Current password"><input type="password" autoComplete="current-password" className={inputCls} value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} required /></Field>
        <Field label="New password"><input type="password" autoComplete="new-password" minLength={8} className={inputCls} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <ErrorText error={err} />
        {msg && <p className="text-sm text-live font-semibold">{msg}</p>}
        <Button>Change password</Button>
      </form>
      <h3 className="font-bold mt-6 mb-2">Logged in on</h3>
      <ul className="space-y-2">
        {sessions.data?.map((s) => (
          <li key={s.id} className="flex items-center gap-3 text-sm">
            <span className="flex-1 min-w-0 truncate">{/Mobile|Android|iPhone/.test(s.user_agent) ? 'Phone' : 'Computer'}, active {ago(s.last_seen_at)}{s.current ? ' (this device)' : ''}</span>
            {!s.current && <Button kind="quiet" onClick={async () => { await api.del(`/me/sessions/${s.id}`); sessions.reload(); }}>Log out</Button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Legal() {
  const { data } = useAsync(() => api.get<{ kind: string; body_md: string }[]>('/legal'), []);
  return (
    <Card>
      <details>
        <summary className="cursor-pointer text-lg font-bold">Disclaimer and privacy</summary>
        <div className="space-y-6 mt-3">{data?.map((d) => <Md key={d.kind} text={d.body_md} />)}</div>
      </details>
    </Card>
  );
}

export function SettingsPage() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold">Settings</h1>
      <Profile />
      <Hours />
      <Card>
        <h2 className="text-lg font-bold mb-1">Export your data</h2>
        <p className="text-sm text-ink-soft mb-3">Keep your own copy. The Excel file has your real and paper records month by month.</p>
        <div className="flex flex-wrap gap-2">
          <a className="rounded-xl px-4 py-2.5 font-semibold bg-ink text-paper" href="/api/export/xlsx">Download Excel</a>
          <a className="rounded-xl px-4 py-2.5 font-semibold border border-line bg-white" href="/api/export/photos.zip">Download photos</a>
          <a className="rounded-xl px-4 py-2.5 font-semibold border border-line bg-white" href="/api/export/json">Download everything (JSON)</a>
        </div>
      </Card>
      <AiApps />
      <Security />
      <Legal />
      <Button kind="danger" onClick={async () => { await api.post('/auth/logout'); setMe(null); nav('/login'); }}>Log out</Button>
    </div>
  );
}
