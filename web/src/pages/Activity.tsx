// Activity log: who changed what, for whom, when, and why.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, type Status } from '../api';
import { Button, ErrorText, EVENT_LABEL, fmt12, fmtDate, fmtH, inputCls, Loading, STATUS_LABEL, useAsync } from '../ui';

type Who = { id: number; name: string } | null;
interface Entry {
  id: number; at: string; entity: string; entityId: string | null; action: 'create' | 'update' | 'delete';
  before: any; after: any; reason: string | null; isCorrection: boolean; aiApp: string | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  actor: Who; target: Who; group: Who;
}
type Snap = { status: Status; realIn: string | null; realOut: string | null } | null;

const KINDS = [
  { v: '', label: 'Everything' },
  { v: 'time', label: 'Time logs' },
  { v: 'members', label: 'Members and invites' },
  { v: 'groups', label: 'Group settings' },
  { v: 'events', label: 'Holidays and suspensions' },
  { v: 'accounts', label: 'Accounts', superOnly: true },
];

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>;

function snapText(s: Snap) {
  if (!s) return 'nothing';
  if (s.status !== 'onsite') return STATUS_LABEL[s.status];
  return `${fmt12(s.realIn)} – ${s.realOut ? fmt12(s.realOut) : 'still in'}`;
}

/** What changed between two day snapshots, as short "IN 8:00 AM → 7:45 AM" pieces. */
function logDiff(b: Snap, a: Snap): string[] {
  if (!b || !a) return [snapText(a ?? b)];
  if (b.status !== a.status) return [`${STATUS_LABEL[b.status]} → ${a.status === 'onsite' ? snapText(a) : STATUS_LABEL[a.status]}`];
  const out: string[] = [];
  if (b.realIn !== a.realIn) out.push(`IN ${fmt12(b.realIn)} → ${fmt12(a.realIn)}`);
  if (b.realOut !== a.realOut) out.push(b.realOut ? `OUT ${fmt12(b.realOut)} → ${fmt12(a.realOut)}` : `OUT ${fmt12(a.realOut)}`);
  return out.length ? out : ['no change'];
}

function describe(e: Entry): { text: ReactNode; detail?: string[]; correction?: boolean } {
  const actor = <B>{e.actor?.name ?? 'The system'}</B>;
  const self = e.actor && e.target && e.actor.id === e.target.id;
  const whose = self ? 'their' : <><B>{e.target?.name}</B>'s</>;
  const group = e.group ? <B>{e.group.name}</B> : 'a group';
  const a = e.after ?? {}, b = e.before ?? {};

  switch (e.entity) {
    case 'day_log': {
      const date = e.entityId ? fmtDate(e.entityId.split(':')[1]) : 'a day';
      const via = a.via === 'group_bulk' ? ' with Add past days' : a.via === 'group_clock' ? ' with Clock in together' : '';
      const ahead = a.ahead ? ['Set ahead of time (admins can set any time)'] : [];
      if (e.action === 'delete') return { text: <>{actor} deleted {whose} {date}</>, detail: [`Was ${snapText(b)}`] };
      if (e.action === 'create') {
        if (self && a.status === 'onsite' && a.realIn && !a.realOut) return { text: <>{actor} clocked in for {date}</>, detail: [fmt12(a.realIn)] };
        return { text: <>{actor} logged {whose} {date}{via}</>, detail: [snapText(a), ...ahead] };
      }
      if (self && b.realOut == null && a.realOut && b.realIn === a.realIn && b.status === a.status) return { text: <>{actor} clocked out for {date}</>, detail: [fmt12(a.realOut), ...ahead] };
      // A correction means a time that was already saved got moved by under an hour, not a first clock-out.
      const fixedSaved = (b.realIn && b.realIn !== a.realIn) || (b.realOut && b.realOut !== a.realOut);
      return { text: <>{actor} changed {whose} {date}{via}</>, detail: [...logDiff(b, a), ...ahead], correction: e.isCorrection && !!fixedSaved };
    }
    case 'bank': {
      if (e.action === 'delete') return { text: <>{actor} took {whose} banked hours off {fmtDate(String(e.entityId))}</>, detail: [`${fmtH(b.min ?? 0)} went back to the bank`] };
      const placed = (a.placed ?? [{ date: a.date, min: a.min }]) as { date: string; min: number }[];
      return {
        text: <>{actor} {a.via === 'spread' ? 'spread' : 'placed'} {whose} banked hours</>,
        detail: placed.map((p) => `${fmtH(p.min)} on ${fmtDate(p.date)}`),
      };
    }
    case 'group_member':
      if (e.action === 'create') return { text: <><B>{e.target?.name}</B> joined {group}{a.via === 'invite_link' ? ' with an invite link' : ''}</> };
      if (e.action === 'delete') return { text: self ? <>{actor} left {group}</> : <>{actor} removed <B>{e.target?.name}</B> from {group}</> };
      return { text: a.role === 'admin' ? <>{actor} made <B>{e.target?.name}</B> an admin of {group}</> : <>{actor} removed <B>{e.target?.name}</B> as admin of {group}</> };
    case 'group_invite': return { text: <>{actor} invited <B>{e.target?.name}</B> to {group}</> };
    case 'invite_link':
      return e.action === 'delete' ? { text: <>{actor} turned off an invite link for {group}</> }
        : { text: <>{actor} made an invite link for {group}</>, detail: [a.expires ? `Expires ${fmtDate(String(a.expires).slice(0, 10))}` : 'Never expires', a.maxUses ? `${a.maxUses} uses` : 'No use limit'] };
    case 'group': {
      if (e.action === 'create') return { text: <>{actor} created {group}</> };
      if (e.action === 'delete') return { text: <>{actor} deleted the group <B>{b.name}</B></> };
      if ('ownerId' in a) return { text: <>{actor} made <B>{e.target?.name}</B> the owner of {group}</> };
      const d: string[] = [];
      if (b.name !== a.name) d.push(`Name: ${b.name} → ${a.name}`);
      if (b.targetHours !== a.targetHours) d.push(`Target: ${b.targetHours}h → ${a.targetHours}h`);
      const bs = b.settings ?? {}, as = a.settings ?? {};
      const labels: Record<string, string> = { paper_cap_hours: 'Paper hours', lunch_minutes: 'Lunch minutes', lunch_start: 'Lunch starts', lunch_threshold_hours: 'Lunch after (hours)' };
      for (const k of Object.keys(labels)) if (bs[k] !== as[k] && as[k] !== undefined) d.push(`${labels[k]}: ${bs[k] ?? 'default'} → ${as[k]}`);
      if (!!bs.admin_any_time !== !!as.admin_any_time) d.push(as.admin_any_time ? 'Turned on: Admins can set any time' : 'Turned off: Admins can set any time');
      return { text: <>{actor} changed {group}'s settings</>, detail: d.length ? d : undefined };
    }
    case 'group_event_override': return { text: <>{actor} {a.disabled ? 'turned off' : 'turned back on'} a holiday for {group}</> };
    case 'calendar_event': {
      const ev = e.action === 'delete' ? b : a;
      const where = ev.scope === 'global' ? 'everyone' : group;
      const what = <>{EVENT_LABEL[ev.type] ?? 'an event'} <B>{ev.name}</B> on {ev.date ? fmtDate(ev.date) : '?'}</>;
      return { text: e.action === 'delete' ? <>{actor} removed {what} for {where}</> : <>{actor} added {what} for {where}</> };
    }
    case 'user': {
      if (e.action === 'create') return { text: <>{actor} signed up</> };
      if (a.password === 'changed') return { text: <>{actor} changed their password</> };
      if (a.password === 'reset with code') return { text: <>{actor} reset their password with a code</> };
      if ('isSuperAdmin' in a) {
        if (a.isSuperAdmin !== b.isSuperAdmin) return { text: a.isSuperAdmin ? <>{actor} made <B>{e.target?.name}</B> a super admin</> : <>{actor} removed <B>{e.target?.name}</B> as super admin</> };
        return { text: a.disabled ? <>{actor} turned off <B>{e.target?.name}</B>'s account</> : <>{actor} turned <B>{e.target?.name}</B>'s account back on</> };
      }
      const d: string[] = [];
      if (b.displayName !== a.displayName) d.push(`Name: ${b.displayName} → ${a.displayName}`);
      if (b.workplace !== a.workplace) d.push(`OJT at: ${b.workplace} → ${a.workplace}`);
      if (b.ojtStartDate !== a.ojtStartDate) d.push(`Start: ${b.ojtStartDate ?? 'none'} → ${a.ojtStartDate ?? 'none'}`);
      if (b.ojtEndDate !== a.ojtEndDate) d.push(`End: ${b.ojtEndDate ?? 'none'} → ${a.ojtEndDate ?? 'none'}`);
      return { text: <>{actor} updated their profile</>, detail: d.length ? d : undefined };
    }
    case 'password_reset': return { text: <>{actor} made a password reset code for <B>{e.target?.name}</B></> };
    case 'system_settings': return { text: <>{actor} changed the app settings</> };
    case 'legal_document': return { text: <>{actor} published a new {String(e.entityId).startsWith('privacy') ? 'privacy notice' : 'disclaimer'}</> };
    default: return { text: <>{actor} {e.action}d {e.entity.replace(/_/g, ' ')}</> };
  }
}

const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
function dayLabel(key: string) {
  const today = dayKey(new Date().toISOString());
  const yest = dayKey(new Date(Date.now() - 86400_000).toISOString());
  return key === today ? 'Today' : key === yest ? 'Yesterday' : fmtDate(key);
}

export function ActivityPage({ scope }: { scope: 'admin' | 'group' }) {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const base = scope === 'admin' ? '/admin/activity' : `/groups/${id}/activity`;
  const people = useAsync<{ id: number; name: string }[]>(async () => scope === 'admin'
    ? (await api.get<{ id: number; displayName: string }[]>('/admin/users')).map((u) => ({ id: u.id, name: u.displayName }))
    : (await api.get<{ members: { id: number; displayName: string }[] }>(`/groups/${id}`)).members.map((u) => ({ id: u.id, name: u.displayName })), [scope, id]);
  const groupName = useAsync(async () => scope === 'group' ? (await api.get<{ name: string }>(`/groups/${id}`)).name : null, [scope, id]);

  const user = params.get('user') ?? '';
  const kind = params.get('kind') ?? '';
  const changesOnly = params.get('all') !== '1';
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  const [items, setItems] = useState<Entry[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const query = (before?: number) => {
    const q = new URLSearchParams({ limit: '50' });
    if (user) q.set('user', user);
    if (kind) q.set('kind', kind);
    if (changesOnly) q.set('changesOnly', '1');
    if (before) q.set('before', String(before));
    return `${base}?${q}`;
  };
  useEffect(() => {
    setItems(null); setErr(null);
    api.get<{ items: Entry[]; next: number | null }>(query()).then((r) => { setItems(r.items); setNext(r.next); }, (e) => setErr((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, user, kind, changesOnly]);
  const more = async () => {
    if (!next) return;
    setBusy(true);
    try { const r = await api.get<{ items: Entry[]; next: number | null }>(query(next)); setItems([...(items ?? []), ...r.items]); setNext(r.next); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const days: [string, Entry[]][] = [];
  for (const e of items ?? []) {
    const k = dayKey(e.at);
    if (days.length && days[days.length - 1][0] === k) days[days.length - 1][1].push(e); else days.push([k, [e]]);
  }

  return (
    <div className="space-y-4">
      <div>
        {scope === 'group' && <Link to={`/groups/${id}`} className="text-sm text-ink-soft underline underline-offset-4">Back to {groupName.data ?? 'group'}</Link>}
        {scope === 'admin' && <Link to="/admin" className="text-sm text-ink-soft underline underline-offset-4">Back to Admin</Link>}
        <h1 className="text-3xl font-extrabold mt-1">Activity log</h1>
        <p className="text-ink-soft mt-1">
          {scope === 'admin' ? 'Every change in the app: who did it, to whom, and why.' : `Changes in ${groupName.data ?? 'this group'} and to its members' days.`}
          {' '}Notes and photos are private and never shown here.
        </p>
      </div>

      <div className="grid sm:grid-cols-2 gap-2">
        <select className={inputCls} value={user} onChange={(e) => set('user', e.target.value)} aria-label="Person">
          <option value="">Everyone</option>
          {people.data?.slice().sort((a, b) => a.name.localeCompare(b.name)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select className={inputCls} value={kind} onChange={(e) => set('kind', e.target.value)} aria-label="Type of change">
          {KINDS.filter((k) => scope === 'admin' || !k.superOnly).map((k) => <option key={k.v} value={k.v}>{k.label}</option>)}
        </select>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--color-stamp)]" checked={!changesOnly} onChange={(e) => set('all', e.target.checked ? '1' : '')} />
        Include everyday clock-ins and clock-outs
      </label>

      <ErrorText error={err} />
      {!items && !err && <Loading />}
      {items && items.length === 0 && <p className="text-ink-soft py-6">Nothing here yet{user || kind ? ' for these filters' : ''}.</p>}

      {days.map(([k, list]) => (
        <section key={k}>
          <h2 className="text-sm font-bold text-ink-soft mb-2">{dayLabel(k)}</h2>
          <ol className="bg-white border border-line rounded-2xl divide-y divide-line">
            {list.map((e) => {
              const d = describe(e);
              return (
                <li key={e.id} className="px-4 py-3 flex gap-3">
                  <span className="text-xs text-ink-soft tnum w-16 shrink-0 pt-0.5">{timeOf(e.at)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="leading-snug">{d.text}</p>
                    {d.detail && <p className="text-sm text-ink-soft mt-0.5 tnum">{d.detail.join(', ')}</p>}
                    {e.reason && <p className="text-sm mt-1 border-l-2 border-stamp pl-2">“{e.reason}”</p>}
                    {d.correction && <p className="text-xs text-ink-soft mt-1">Quick correction, under an hour</p>}
                    {e.aiApp && <p className="text-xs text-ink-soft mt-1">Done through {e.aiApp}</p>}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {next && <Button kind="ghost" className="w-full" onClick={more} disabled={busy}>{busy ? 'Loading…' : 'Show older'}</Button>}
    </div>
  );
}
