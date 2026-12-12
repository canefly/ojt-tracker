import { useState } from 'react';
import { Link } from 'react-router';
import { api, type CalEvent, type PublicUser } from '../api';
import { useMe } from '../auth';
import { ago, Avatar, Button, Card, ErrorText, EVENT_LABEL, Field, fmtDate, inputCls, Loading, useAsync } from '../ui';
import { EventSheet } from './Groups';

type Sys = Record<string, unknown>;
interface AdminUser extends PublicUser { workplace: string; isSuperAdmin: boolean; disabled: boolean; createdAt: string; lastSeen: string | null; groupCount: number }

const LABELS: Record<string, string> = {
  paper_cap_hours: 'Paper hours per day', lunch_minutes: 'Lunch minutes', lunch_threshold_hours: 'Take lunch off after (hours)',
  lunch_start: 'Lunch starts', paper_default_in: 'Paper IN on extra-hour days', usual_in: 'Usual IN', usual_out: 'Usual OUT',
  spill_weekdays_government: 'Extra-hour days, government (0 = Sun … 6 = Sat)', spill_weekdays_private: 'Extra-hour days, private',
  spill_mode: 'Where extra hours go (forward or same_week_first)', correction_threshold_minutes: 'Edits under this many minutes need no reason',
  session_days: 'Stay logged in (days)', max_photos_per_day: 'Max photos per day', max_photo_mb: 'Max photo size (MB)',
  holiday_country: 'Holiday country code', default_target_hours: 'Default target for new groups',
};

function SystemSettings() {
  const { data, setData } = useAsync(() => api.get<{ settings: Sys; defaults: Sys }>('/admin/settings'), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  if (!data) return <Loading />;
  const show = (k: string) => draft[k] ?? (Array.isArray(data.settings[k]) ? (data.settings[k] as number[]).join(',') : String(data.settings[k]));
  const save = async () => {
    setErr(null); setMsg(null);
    const patch: Sys = {};
    for (const [k, v] of Object.entries(draft)) {
      const def = data.defaults[k];
      patch[k] = Array.isArray(def) ? v.split(',').map((x) => Number(x.trim())).filter((x) => !Number.isNaN(x)) : typeof def === 'number' ? Number(v) : v;
    }
    try { setData(await api.patch('/admin/settings', patch)); setDraft({}); setMsg('Saved.'); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Card>
      <h2 className="text-lg font-bold mb-1">System defaults</h2>
      <p className="text-sm text-ink-soft mb-3">Groups and people can override some of these for themselves.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        {Object.keys(data.defaults).map((k) => (
          <Field key={k} label={LABELS[k] ?? k}><input className={`${inputCls} tnum`} value={show(k)} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></Field>
        ))}
      </div>
      <ErrorText error={err} />
      {msg && <p className="text-sm text-live font-semibold mt-2">{msg}</p>}
      <Button className="mt-3" onClick={save} disabled={!Object.keys(draft).length}>Save defaults</Button>
    </Card>
  );
}

/** Type-to-search picker over a user list. Shows up to 8 matches as a dropdown. */
function UserCombo({ users, onPick, placeholder }: { users: AdminUser[]; onPick: (u: AdminUser) => void; placeholder: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const matches = q.trim()
    ? users.filter((u) => `${u.displayName} ${u.username}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8)
    : users.slice(0, 8);
  return (
    <div className="relative">
      <input className={inputCls} placeholder={placeholder} value={q} role="combobox" aria-expanded={open}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
      {open && (
        <ul className="absolute z-20 mt-1 w-full bg-white border border-line rounded-xl shadow-lg max-h-72 overflow-y-auto" role="listbox">
          {matches.length ? matches.map((u) => (
            <li key={u.id}>
              <button type="button" className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-stamp-soft"
                onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(u); setQ(''); setOpen(false); }}>
                <Avatar user={u} size={28} />
                <span className="flex-1 min-w-0"><span className="font-semibold">{u.displayName}</span> <span className="text-sm text-ink-soft">@{u.username}</span></span>
              </button>
            </li>
          )) : <li className="px-3 py-2 text-sm text-ink-soft">No one matches.</li>}
        </ul>
      )}
    </div>
  );
}

function SuperAdmins({ users, reload }: { users: AdminUser[]; reload: () => void }) {
  const me = useMe();
  const [err, setErr] = useState<string | null>(null);
  const supers = users.filter((u) => u.isSuperAdmin);
  const set = async (u: AdminUser, on: boolean) => {
    if (on && !confirm(`Make ${u.displayName} a super admin? They'll be able to manage everything, in every group.`)) return;
    try { await api.patch(`/admin/users/${u.id}`, { isSuperAdmin: on }); setErr(null); reload(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <Card>
      <h2 className="text-lg font-bold mb-1">Super admins</h2>
      <p className="text-sm text-ink-soft mb-3">They manage everything: every group, everyone's logs, holidays, defaults and backups.</p>
      <ul className="space-y-2 mb-4">
        {supers.map((u) => (
          <li key={u.id} className="flex items-center gap-3">
            <Avatar user={u} size={32} />
            <span className="flex-1 font-semibold">{u.displayName}{u.id === me.id && <span className="font-normal text-ink-soft"> (you)</span>}</span>
            {u.id !== me.id && <Button kind="quiet" className="!px-1 text-sm" onClick={() => set(u, false)}>Remove</Button>}
          </li>
        ))}
      </ul>
      <UserCombo users={users.filter((u) => !u.isSuperAdmin && !u.disabled)} onPick={(u) => set(u, true)} placeholder="Add a super admin: search by name" />
      <ErrorText error={err} />
    </Card>
  );
}

function Users({ users, reload }: { users: AdminUser[]; reload: () => void }) {
  const me = useMe();
  const [q, setQ] = useState('');
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const shown = users.filter((u) => !q.trim() || `${u.displayName} ${u.username}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Card>
      <h2 className="text-lg font-bold mb-3">People ({users.length})</h2>
      <input className={`${inputCls} mb-3`} type="search" placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} />
      {code && <p className="rounded-xl bg-stamp-soft p-3 mb-3">Reset code for {code.name}: <strong className="font-display text-xl tnum tracking-wider">{code.code}</strong><span className="block text-sm text-ink-soft">Works once, for 24 hours. They enter it at “Have a reset code?” on the login page.</span></p>}
      <ul className="divide-y divide-line max-h-[28rem] overflow-y-auto">
        {shown.map((u) => (
          <li key={u.id} className={`py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${u.disabled ? 'opacity-50' : ''}`}>
            <Avatar user={u} size={32} />
            <div className="flex-1 min-w-40">
              <p className="font-semibold">{u.displayName}{u.isSuperAdmin && <span className="ml-2 text-xs rounded-full bg-stamp text-white px-2 py-0.5">super admin</span>}</p>
              <p className="text-xs text-ink-soft">@{u.username}, {u.workplace}, {u.groupCount} group{u.groupCount === 1 ? '' : 's'}{u.lastSeen ? `, seen ${ago(u.lastSeen)}` : ''}</p>
            </div>
            <Button kind="quiet" className="!px-1 text-sm" onClick={async () => setCode({ name: u.displayName, ...(await api.post<{ code: string }>(`/admin/users/${u.id}/reset-code`)) })}>Reset code</Button>
            {u.id !== me.id && (
              <Button kind="quiet" className="!px-1 text-sm" onClick={async () => { if (u.disabled || confirm(`Disable ${u.displayName}? They'll be logged out and hidden.`)) { await api.patch(`/admin/users/${u.id}`, { disabled: !u.disabled }); reload(); } }}>{u.disabled ? 'Enable' : 'Disable'}</Button>
            )}
          </li>
        ))}
        {!shown.length && <li className="py-3 text-sm text-ink-soft">No one matches.</li>}
      </ul>
    </Card>
  );
}

function GlobalEvents() {
  const { data, reload } = useAsync(() => api.get<CalEvent[]>('/admin/events'), []);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <Card>
      <div className="flex items-center justify-between mb-2 gap-2">
        <h2 className="text-lg font-bold">Holidays for everyone</h2>
        <div className="flex gap-2">
          <Button kind="ghost" className="!py-1.5 text-sm" onClick={async () => { try { const r = await api.post<{ added: number }>('/admin/holidays/refresh'); setMsg(`${r.added} new holidays loaded.`); reload(); } catch (e) { setMsg((e as Error).message); } }}>Reload PH holidays</Button>
          <Button kind="ghost" className="!py-1.5 text-sm" onClick={() => setOpen(true)}>Add</Button>
        </div>
      </div>
      {msg && <p className="text-sm mb-2">{msg}</p>}
      <ul className="space-y-1.5 max-h-80 overflow-y-auto">
        {data?.map((e) => (
          <li key={e.id} className="flex items-center gap-3 text-sm">
            <span className="w-28 shrink-0 font-semibold tnum">{fmtDate(e.date)}</span>
            <span className="flex-1">{e.name} <span className="text-ink-soft">({EVENT_LABEL[e.type]}{e.source === 'api' ? ', auto' : ''})</span></span>
            <Button kind="quiet" className="!px-0 text-xs" onClick={async () => { if (confirm(`Remove ${e.name} for everyone?`)) { await api.del(`/events/${e.id}`); reload(); } }}>Remove</Button>
          </li>
        ))}
      </ul>
      <EventSheet open={open} path="/events/global" onClose={() => { setOpen(false); reload(); }} />
    </Card>
  );
}

function Backups() {
  const { data, reload } = useAsync(() => api.get<{ name: string; bytes: number }[]>('/admin/backups'), []);
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-lg font-bold">Backups</h2>
        <Button kind="ghost" className="!py-1.5 text-sm" disabled={busy} onClick={async () => { setBusy(true); try { await api.post('/admin/backups'); reload(); } finally { setBusy(false); } }}>Back up now</Button>
      </div>
      <p className="text-sm text-ink-soft mb-2">Nightly at 2:00 AM. The newest 14 are kept on the server.</p>
      <ul className="space-y-1 text-sm">
        {data?.map((b) => (
          <li key={b.name} className="flex justify-between gap-3">
            <a href={`/api/admin/backups/${b.name}`} className="underline underline-offset-4 truncate">{b.name}</a>
            <span className="tnum text-ink-soft shrink-0">{(b.bytes / 1024 / 1024).toFixed(1)} MB</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function AdminPage() {
  const { data: users, reload } = useAsync(() => api.get<AdminUser[]>('/admin/users'), []);
  return (
    <div className="space-y-5">
      <h1 className="text-3xl font-extrabold">Admin</h1>
      <Card className="flex items-center gap-4">
        <div className="flex-1">
          <h2 className="text-lg font-bold">Activity log</h2>
          <p className="text-sm text-ink-soft">Who changed what, for whom, and why. Every time edit, role change, invite and setting.</p>
        </div>
        <Link to="/admin/activity" className="rounded-xl px-4 py-2.5 font-semibold bg-ink text-paper shrink-0">Open</Link>
      </Card>
      {users ? <>
        <SuperAdmins users={users} reload={reload} />
        <Users users={users} reload={reload} />
      </> : <Loading />}
      <GlobalEvents />
      <SystemSettings />
      <Backups />
    </div>
  );
}
