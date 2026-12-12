import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, type CalEvent, type PublicUser } from '../api';
import { useAuth, useMe } from '../auth';
import { BulkLogSheet, GroupClockSheet } from './GroupBulk';
import { useAutoTour } from '../Tour';
import { GROUP_TOUR } from '../tours';
import { PhotoCrop } from '../PhotoCrop';
import { Avatar, Button, Card, ErrorText, EVENT_LABEL, Field, fmt12, fmtDate, fmtH, inputCls, Loading, Ring, Sheet, useAsync } from '../ui';

interface GroupSummary { id: number; name: string; avatarUrl: string | null; targetMin: number; myRole: string; memberCount: number }
interface Invite { id: number; createdAt: string; group: { id: number; name: string; avatarUrl: string | null; targetMin: number }; by: PublicUser }
interface Member extends PublicUser {
  role: 'member' | 'admin'; isOwner: boolean; completedMin: number; remainingMin: number;
  today: string | null; todayIn: string | null; todayOut: string | null;
}
interface GroupDetail {
  id: number; name: string; avatarUrl: string | null; targetMin: number; ownerId: number;
  settings: { paper_cap_hours?: number; lunch_minutes?: number; lunch_threshold_hours?: number; lunch_start?: string; admin_any_time?: boolean };
  myRole: string | null; isAdmin: boolean; members: Member[];
  invites: { id: number; createdAt: string; user: PublicUser }[]; events: (CalEvent & { disabled: number })[];
}

export function GroupsPage() {
  const nav = useNavigate();
  const { refresh } = useAuth();
  const groups = useAsync(() => api.get<GroupSummary[]>('/groups'), []);
  const invites = useAsync(() => api.get<Invite[]>('/invites'), []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('300');
  const [err, setErr] = useState<string | null>(null);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { const g = await api.post<{ id: number }>('/groups', { name, targetHours: Number(target) }); await refresh(); nav(`/groups/${g.id}`); }
    catch (x) { setErr((x as Error).message); }
  };
  const answer = async (id: number, a: 'accept' | 'decline') => {
    await api.post(`/invites/${id}/${a}`);
    invites.reload(); groups.reload(); refresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">Groups</h1>
        <Button onClick={() => setCreating(true)}>New group</Button>
      </div>

      {invites.data?.map((i) => (
        <Card key={i.id} className="border-stamp/40 bg-stamp-soft/40">
          <p className="font-semibold">You were invited to <span className="font-display text-lg">{i.group.name}</span> by {i.by.displayName}.</p>
          <p className="text-sm text-ink-soft">Target: {i.group.targetMin / 60} hours</p>
          <div className="flex gap-2 mt-3">
            <Button kind="stamp" onClick={() => answer(i.id, 'accept')}>Join group</Button>
            <Button kind="ghost" onClick={() => answer(i.id, 'decline')}>Decline</Button>
          </div>
        </Card>
      ))}

      {groups.data ? (
        groups.data.length ? (
          <ul className="space-y-2">
            {groups.data.map((g) => (
              <li key={g.id}>
                <Link to={`/groups/${g.id}`} className="flex items-center gap-3 bg-white border border-line rounded-2xl p-3 hover:border-ink/40">
                  <Avatar user={{ displayName: g.name, avatarUrl: g.avatarUrl }} size={44} />
                  <div className="min-w-0 flex-1">
                    <p className="font-display font-bold text-lg truncate">{g.name}</p>
                    <p className="text-sm text-ink-soft">{g.memberCount} member{g.memberCount === 1 ? '' : 's'}, {g.targetMin / 60}h target{g.myRole === 'admin' ? ', you\'re an admin' : ''}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink-soft">You're not in a group yet. Create one with New group, or ask a friend to invite you.</p>
      ) : <Loading />}

      <Sheet open={creating} onClose={() => setCreating(false)} title="New group">
        <form onSubmit={create} className="space-y-3">
          <Field label="Group name"><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="e.g. City Hall OJT 2026" autoFocus /></Field>
          <Field label="Target hours" hint="Everyone in the group works toward this. You'll be the group admin."><input className={`${inputCls} tnum`} type="number" min={1} max={5000} value={target} onChange={(e) => setTarget(e.target.value)} required /></Field>
          <ErrorText error={err} />
          <Button className="w-full">Create group</Button>
        </form>
      </Sheet>
    </div>
  );
}

const TODAY_LABEL: Record<string, string> = { in: 'In now', done: 'Done', absent: 'Absent', class_suspension: 'No class', storm_suspension: 'Storm', holiday: 'Holiday' };

export function GroupPage() {
  const me = useMe();
  const { refresh } = useAuth();
  const nav = useNavigate();
  const { id } = useParams();
  const { data: g, error, reload } = useAsync(() => api.get<GroupDetail>(`/groups/${id}`), [id]);
  useAutoTour(GROUP_TOUR, !!g);
  const [sheet, setSheet] = useState<'invite' | 'settings' | 'event' | 'clock' | 'bulk' | Member | null>(null);
  if (error) return <ErrorText error={error} />;
  if (!g) return <Loading />;

  const inNow = g.members.filter((m) => m.today === 'in');
  const leave = async () => {
    if (!confirm(`Leave ${g.name}?`)) return;
    await api.del(`/groups/${g.id}/members/${me.id}`); await refresh(); nav('/groups');
  };

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-3">
        <Avatar user={{ displayName: g.name, avatarUrl: g.avatarUrl }} size={52} />
        <div className="min-w-0">
          <h1 className="text-3xl font-extrabold leading-tight truncate">{g.name}</h1>
          <p className="text-ink-soft">{g.targetMin / 60} hour target, {g.members.length} member{g.members.length === 1 ? '' : 's'}</p>
        </div>
      </header>

      {g.settings.admin_any_time && (
        <p className="flex gap-2 items-start rounded-xl border border-stamp/40 bg-stamp/10 px-3 py-2.5 text-sm">
          <span aria-hidden className="font-bold text-stamp">⏱</span>
          <span><strong>Admins set the times here.</strong> Admins of {g.name} can clock people in and out at any time, even later than now. Every change still shows in the {g.isAdmin ? <Link to={`/groups/${g.id}/activity`} className="underline">activity log</Link> : 'activity log'}.</span>
        </p>
      )}

      {g.isAdmin && (
        <div data-tour="group-admin" className="grid grid-cols-2 gap-2">
          <Button kind="stamp" onClick={() => setSheet('clock')}>Clock in together</Button>
          <Button kind="ghost" onClick={() => setSheet('bulk')}>Add past days</Button>
          <Link to={`/groups/${g.id}/activity`} className="col-span-2 text-center rounded-xl px-4 py-2.5 font-semibold border border-line bg-white">Activity log</Link>
        </div>
      )}

      <section data-tour="group-in" aria-label="Who's in today">
        <h2 className="text-lg font-bold mb-2">In today</h2>
        {inNow.length ? (
          <div className="flex flex-wrap gap-2">
            {inNow.map((m) => (
              <span key={m.id} className="inline-flex items-center gap-2 rounded-full bg-live/10 border border-live/40 pl-1 pr-3 py-1">
                <Avatar user={m} size={26} /><span className="font-semibold">{m.displayName.split(' ')[0]}</span>
                <span className="text-sm text-ink-soft tnum">since {fmt12(m.todayIn)}</span>
              </span>
            ))}
          </div>
        ) : <p className="text-ink-soft">Nobody's clocked in yet.</p>}
      </section>

      <section data-tour="group-progress" aria-label="Progress">
        <h2 className="text-lg font-bold mb-3">Progress</h2>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-2 gap-y-4">
          {g.members.map((m) => (
            <button key={m.id} onClick={() => g.isAdmin || m.id === me.id ? nav(m.id === me.id ? '/calendar' : `/people/${m.id}`) : setSheet(m)} className="flex flex-col items-center text-center">
              <Ring value={m.completedMin} max={g.targetMin} size={88} stroke={8}>
                <Avatar user={m} size={60} />
              </Ring>
              <span className="mt-1 font-semibold text-sm truncate max-w-full">{m.displayName.split(' ')[0]}</span>
              <span className="text-xs text-ink-soft tnum">{fmtH(m.remainingMin)} left</span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Leaderboard">
        <h2 className="text-lg font-bold mb-2">Leaderboard</h2>
        <ol className="bg-white border border-line rounded-2xl divide-y divide-line">
          {g.members.map((m, i) => {
            // Same hours, same rank (1, 1, 1, 4). Nobody is ranked before they've logged any time.
            const rank = g.members.findIndex((x) => x.completedMin === m.completedMin) + 1;
            const tied = g.members.some((x) => x.id !== m.id && x.completedMin === m.completedMin);
            return (
            <li key={m.id} className={`flex items-center gap-3 px-3 py-2.5 ${m.id === me.id ? 'bg-real-soft' : ''} ${i === 0 ? 'rounded-t-2xl' : ''} ${i === g.members.length - 1 ? 'rounded-b-2xl' : ''}`}>
              <span className="w-6 text-center font-display font-extrabold tnum text-ink-soft" aria-label={m.completedMin > 0 ? `${tied ? 'Tied for ' : 'Rank '}${rank}` : 'No hours yet'}>{m.completedMin > 0 ? rank : '–'}</span>
              <Avatar user={m} size={32} />
              <div className="min-w-0 flex-1">
                <p className="font-semibold truncate">{m.displayName}{m.role === 'admin' && <span className="ml-2 text-xs rounded-full bg-ink text-paper px-2 py-0.5 align-middle">{m.isOwner ? 'owner' : 'admin'}</span>}</p>
                {m.today && <p className="text-xs text-ink-soft">{TODAY_LABEL[m.today]}{m.today === 'done' ? `, ${fmt12(m.todayIn)} – ${fmt12(m.todayOut)}` : ''}</p>}
              </div>
              <span className="font-display font-bold tnum">{fmtH(m.completedMin)}</span>
              {g.isAdmin && <button onClick={() => setSheet(m)} className="px-2 text-ink-soft hover:text-ink text-xl" aria-label={`Manage ${m.displayName}`}>⋯</button>}
            </li>
            );
          })}
        </ol>
      </section>

      <Events g={g} reload={reload} onAdd={() => setSheet('event')} />

      {g.isAdmin && g.invites.length > 0 && (
        <section>
          <h2 className="text-lg font-bold mb-2">Invited</h2>
          <ul className="space-y-2">
            {g.invites.map((i) => (
              <li key={i.id} className="flex items-center gap-3">
                <Avatar user={i.user} size={28} /><span className="flex-1">{i.user.displayName}</span>
                <Button kind="quiet" onClick={async () => { await api.del(`/groups/${g.id}/invites/${i.id}`); reload(); }}>Cancel invite</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2 pt-2">
        {g.isAdmin && <Button kind="stamp" data-tour="group-invite" onClick={() => setSheet('invite')}>Invite people</Button>}
        {g.isAdmin && <Button kind="ghost" onClick={() => setSheet('settings')}>Group settings</Button>}
        {g.myRole && g.ownerId !== me.id && <Button kind="danger" onClick={leave}>Leave group</Button>}
      </div>

      <InviteSheet open={sheet === 'invite'} g={g} onClose={() => { setSheet(null); reload(); }} />
      <SettingsSheet open={sheet === 'settings'} g={g} onClose={() => { setSheet(null); reload(); }} />
      <EventSheet open={sheet === 'event'} path={`/groups/${g.id}/events`} onClose={() => { setSheet(null); reload(); }} />
      {g.isAdmin && <>
        <GroupClockSheet open={sheet === 'clock'} groupId={g.id} members={g.members} onClose={() => { setSheet(null); reload(); }} />
        <BulkLogSheet open={sheet === 'bulk'} groupId={g.id} members={g.members} onClose={() => { setSheet(null); reload(); }} />
      </>}
      {sheet && typeof sheet === 'object' && <MemberSheet g={g} m={sheet} onClose={() => { setSheet(null); reload(); }} />}
    </div>
  );
}

function Events({ g, reload, onAdd }: { g: GroupDetail; reload: () => void; onAdd: () => void }) {
  const upcoming = g.events.filter((e) => e.date >= new Date().toISOString().slice(0, 10)).slice(0, 8);
  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-lg font-bold">Holidays and suspensions</h2>
        {g.isAdmin && <Button kind="ghost" className="!py-1.5 text-sm" onClick={onAdd}>Add</Button>}
      </div>
      {upcoming.length ? (
        <ul className="space-y-1.5">
          {upcoming.map((e) => (
            <li key={e.id} className={`flex items-center gap-3 text-sm ${e.disabled ? 'opacity-50 line-through' : ''}`}>
              <span className="w-24 shrink-0 font-semibold tnum">{fmtDate(e.date)}</span>
              <span className="flex-1">{e.name} <span className="text-ink-soft">({EVENT_LABEL[e.type]}{e.scope === 'global' ? ', everyone' : ''})</span></span>
              {g.isAdmin && e.scope === 'global' && (
                <Button kind="quiet" className="!px-0 text-xs" onClick={async () => { await api.post(`/groups/${g.id}/events/${e.id}/toggle`, { disabled: !e.disabled }); reload(); }}>
                  {e.disabled ? 'Use again' : "Doesn't apply"}
                </Button>
              )}
              {g.isAdmin && e.scope === 'group' && (
                <Button kind="quiet" className="!px-0 text-xs" onClick={async () => { if (confirm(`Remove ${e.name}?`)) { await api.del(`/events/${e.id}`); reload(); } }}>Remove</Button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-soft text-sm">Nothing coming up.</p>}
    </section>
  );
}

export function EventSheet({ open, onClose, path }: { open: boolean; onClose: () => void; path: string }) {
  const [f, setF] = useState({ date: '', endDate: '', type: 'storm_suspension', name: '' });
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api.post(path, { ...f, endDate: f.endDate || null }); setF({ date: '', endDate: '', type: 'storm_suspension', name: '' }); onClose(); }
    catch (x) { setErr((x as Error).message); }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add a holiday or suspension">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type">
          <select className={inputCls} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {Object.entries(EVENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required placeholder="e.g. Typhoon Ada, no work" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><input type="date" className={inputCls} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
          <Field label="To" hint="Optional"><input type="date" className={inputCls} value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} /></Field>
        </div>
        <p className="text-sm text-ink-soft">These days count as 0 hours and extra hours skip them.</p>
        <ErrorText error={err} />
        <Button>Add to calendar</Button>
      </form>
    </Sheet>
  );
}

interface InviteLink { id: number; code: string; createdAt: string; expiresAt: string | null; maxUses: number | null; uses: number; createdBy: string | null }

function InviteLinks({ groupId, groupName }: { groupId: number; groupName: string }) {
  const { data: links, reload } = useAsync(() => api.get<InviteLink[]>(`/groups/${groupId}/links`), [groupId]);
  const [expires, setExpires] = useState('7');
  const [maxUses, setMaxUses] = useState('');
  const [copied, setCopied] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const url = (code: string) => `${location.origin}/join/${code}`;

  const create = async () => {
    setErr(null);
    try {
      const l = await api.post<InviteLink>(`/groups/${groupId}/links`, { expiresInDays: expires === 'never' ? null : Number(expires), maxUses: maxUses ? Number(maxUses) : null });
      reload();
      share(l);
    } catch (e) { setErr((e as Error).message); }
  };
  const share = async (l: InviteLink) => {
    const text = `Join ${groupName} on OJT Tracker: ${url(l.code)}`;
    try { await navigator.clipboard.writeText(url(l.code)); setCopied(l.id); setTimeout(() => setCopied(null), 2000); }
    catch { if (navigator.share) navigator.share({ text }).catch(() => {}); }
  };
  const left = (l: InviteLink) => {
    const parts: string[] = [];
    if (l.expiresAt) {
      const days = Math.ceil((Date.parse(l.expiresAt) - Date.now()) / 86400_000);
      parts.push(days <= 1 ? 'expires within a day' : `expires in ${days} days`);
    } else parts.push('never expires');
    parts.push(l.maxUses ? `${l.uses} of ${l.maxUses} used` : `used ${l.uses} time${l.uses === 1 ? '' : 's'}`);
    return parts.join(', ');
  };

  return (
    <div>
      <h3 className="font-bold mb-1">Invite link</h3>
      <p className="text-sm text-ink-soft mb-3">Anyone with the link can join. If they don't have an account yet, they sign up first and land in the group.</p>
      <div className="grid grid-cols-2 gap-2 mb-2">
        <Field label="Expires after">
          <select className={inputCls} value={expires} onChange={(e) => setExpires(e.target.value)}>
            <option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="never">Never</option>
          </select>
        </Field>
        <Field label="Max uses">
          <select className={inputCls} value={maxUses} onChange={(e) => setMaxUses(e.target.value)}>
            <option value="">No limit</option><option value="1">1</option><option value="5">5</option><option value="10">10</option><option value="25">25</option>
          </select>
        </Field>
      </div>
      <Button kind="stamp" className="w-full" onClick={create}>Create and copy link</Button>
      <ErrorText error={err} />
      {links && links.length > 0 && (
        <ul className="mt-4 space-y-2">
          {links.map((l) => (
            <li key={l.id} className="rounded-xl border border-line bg-white p-3">
              <div className="flex items-center gap-2">
                <code className="flex-1 min-w-0 truncate text-sm tnum">{url(l.code).replace(/^https?:\/\//, '')}</code>
                <Button kind="ghost" className="!py-1 !px-3 text-sm" onClick={() => share(l)}>{copied === l.id ? 'Copied' : 'Copy'}</Button>
              </div>
              <div className="flex items-center justify-between mt-1">
                <span className="text-xs text-ink-soft">{left(l)}{l.createdBy ? `, made by ${l.createdBy}` : ''}</span>
                <Button kind="quiet" className="!p-0 text-xs" onClick={async () => { if (confirm('Turn off this link? People who already joined stay in the group.')) { await api.del(`/groups/${groupId}/links/${l.id}`); reload(); } }}>Turn off</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function InviteSheet({ open, g, onClose }: { open: boolean; g: GroupDetail; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<PublicUser[]>([]);
  const [sent, setSent] = useState<Record<number, string>>({});
  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const t = setTimeout(() => api.get<PublicUser[]>(`/users/search?q=${encodeURIComponent(q)}`).then(setResults), 200);
    return () => clearTimeout(t);
  }, [q]);
  const inGroup = new Set(g.members.map((m) => m.id));
  const pending = new Set(g.invites.map((i) => i.user.id));
  const invite = async (u: PublicUser) => {
    try { await api.post(`/groups/${g.id}/invites`, { userId: u.id }); setSent({ ...sent, [u.id]: 'Invited' }); }
    catch (e) { setSent({ ...sent, [u.id]: (e as Error).message }); }
  };
  return (
    <Sheet open={open} onClose={onClose} title={`Invite to ${g.name}`}>
      {open && <InviteLinks groupId={g.id} groupName={g.name} />}
      <h3 className="font-bold mt-6 mb-1">Invite someone who already has an account</h3>
      <p className="text-sm text-ink-soft mb-2">They'll get an invite to accept.</p>
      <input className={inputCls} placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="mt-3 space-y-2">
        {results.map((u) => (
          <li key={u.id} className="flex items-center gap-3">
            <Avatar user={u} size={34} />
            <div className="flex-1 min-w-0"><p className="font-semibold truncate">{u.displayName}</p><p className="text-xs text-ink-soft">@{u.username}</p></div>
            {inGroup.has(u.id) ? <span className="text-sm text-ink-soft">In group</span>
              : sent[u.id] || pending.has(u.id) ? <span className="text-sm text-stamp font-semibold">{sent[u.id] ?? 'Invited'}</span>
              : <Button kind="stamp" className="!py-1.5 text-sm" onClick={() => invite(u)}>Invite</Button>}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function SettingsSheet({ open, g, onClose }: { open: boolean; g: GroupDetail; onClose: () => void }) {
  const [f, setF] = useState({ name: g.name, target: String(g.targetMin / 60), cap: String(g.settings.paper_cap_hours ?? 8), lunchStart: g.settings.lunch_start ?? '12:00', lunchMin: String(g.settings.lunch_minutes ?? 60), threshold: String(g.settings.lunch_threshold_hours ?? 5), anyTime: !!g.settings.admin_any_time });
  const [err, setErr] = useState<string | null>(null);
  const me = useMe();
  const nav = useNavigate();
  const save = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      await api.patch(`/groups/${g.id}`, { name: f.name, targetHours: Number(f.target), settings: { paper_cap_hours: Number(f.cap), lunch_start: f.lunchStart, lunch_minutes: Number(f.lunchMin), lunch_threshold_hours: Number(f.threshold), admin_any_time: f.anyTime } });
      onClose();
    } catch (x) { setErr((x as Error).message); }
  };
  const [pick, setPick] = useState<File | null>(null);
  const [photo, setPhoto] = useState(g.avatarUrl);
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  return (
    <>
    <PhotoCrop file={pick} onCancel={() => setPick(null)} onSave={async (out) => { const r = await api.upload<{ avatarUrl: string | null }>(`/groups/${g.id}/avatar`, out); setPhoto(r.avatarUrl); setPick(null); }} />
    <Sheet open={open && !pick} onClose={onClose} title="Group settings">
      <form onSubmit={save} className="space-y-3">
        <Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></Field>
        <Field label="Target hours"><input type="number" className={`${inputCls} tnum`} value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} min={1} /></Field>
        <div>
          <p className="text-sm font-semibold mb-1">Group photo</p>
          <div className="flex items-center gap-3">
            <Avatar user={{ displayName: f.name || g.name, avatarUrl: photo }} size={56} />
            <label className="cursor-pointer rounded-xl px-4 py-2.5 font-semibold border border-line bg-white focus-within:ring-2 focus-within:ring-sky">
              {photo ? 'Change photo' : 'Add a photo'}
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => { setPhotoErr(null); setPick(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            </label>
            {photo && <Button type="button" kind="quiet" onClick={async () => { try { await api.del(`/groups/${g.id}/avatar`); setPhoto(null); } catch (x) { setPhotoErr((x as Error).message); } }}>Remove</Button>}
          </div>
          <ErrorText error={photoErr} />
        </div>
        <h3 className="font-bold pt-2">Workplace rules</h3>
        <p className="text-sm text-ink-soft -mt-2">Used by everyone whose main group is this one.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Paper hours per day"><input type="number" step="0.25" className={`${inputCls} tnum`} value={f.cap} onChange={(e) => setF({ ...f, cap: e.target.value })} /></Field>
          <Field label="Lunch starts"><input type="time" className={`${inputCls} tnum`} value={f.lunchStart} onChange={(e) => setF({ ...f, lunchStart: e.target.value })} /></Field>
          <Field label="Lunch minutes"><input type="number" className={`${inputCls} tnum`} value={f.lunchMin} onChange={(e) => setF({ ...f, lunchMin: e.target.value })} /></Field>
          <Field label="Take lunch off after" hint="hours worked"><input type="number" step="0.5" className={`${inputCls} tnum`} value={f.threshold} onChange={(e) => setF({ ...f, threshold: e.target.value })} /></Field>
        </div>
        <h3 className="font-bold pt-2">Admin time control</h3>
        <label className="flex items-start gap-3 rounded-xl border border-line bg-white p-3 cursor-pointer">
          <input type="checkbox" className="mt-1 size-5 accent-stamp shrink-0" checked={f.anyTime} onChange={(e) => setF({ ...f, anyTime: e.target.checked })} />
          <span>
            <span className="block font-semibold">Admins can set any time</span>
            <span className="block text-sm text-ink-soft">Admins can clock themselves and members in or out at a time later than now, like 6:00 PM while it's still 5:30. Members keep the usual "not later than now" check. Everyone in the group sees that this is on.</span>
          </span>
        </label>
        <ErrorText error={err} />
        <Button>Save settings</Button>
      </form>
      {(g.ownerId === me.id || me.isSuperAdmin) && (
        <div className="mt-8 border-t border-line pt-4">
          <Button kind="danger" onClick={async () => { if (confirm(`Delete ${g.name} for everyone? Logs are kept, only the group goes.`)) { await api.del(`/groups/${g.id}`); nav('/groups'); } }}>Delete group</Button>
        </div>
      )}
    </Sheet>
    </>
  );
}

function MemberSheet({ g, m, onClose }: { g: GroupDetail; m: Member; onClose: () => void }) {
  const me = useMe();
  const nav = useNavigate();
  const [err, setErr] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); onClose(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Sheet open onClose={onClose} title={m.displayName}>
      <div className="flex items-center gap-4 mb-4">
        <Ring value={m.completedMin} max={g.targetMin} size={84} stroke={8}><Avatar user={m} size={56} /></Ring>
        <div>
          <p className="font-display text-xl font-bold tnum">{fmtH(m.completedMin)} done</p>
          <p className="text-ink-soft tnum">{fmtH(m.remainingMin)} left</p>
        </div>
      </div>
      {g.isAdmin && (
        <div className="space-y-2">
          <Button className="w-full" onClick={() => nav(m.id === me.id ? '/calendar' : `/people/${m.id}`)}>Open their calendar</Button>
          <Button kind="ghost" className="w-full" onClick={() => nav(`/groups/${g.id}/activity?user=${m.id}`)}>See changes to their days</Button>
          {m.role === 'member'
            ? <Button kind="ghost" className="w-full" onClick={() => run(() => api.patch(`/groups/${g.id}/members/${m.id}`, { role: 'admin' }))}>Make admin</Button>
            : !m.isOwner && <Button kind="ghost" className="w-full" onClick={() => run(() => api.patch(`/groups/${g.id}/members/${m.id}`, { role: 'member' }))}>Remove admin</Button>}
          {(g.ownerId === me.id || me.isSuperAdmin) && !m.isOwner && (
            <Button kind="ghost" className="w-full" onClick={() => confirm(`Make ${m.displayName} the owner?`) && run(() => api.post(`/groups/${g.id}/owner`, { userId: m.id }))}>Make owner</Button>
          )}
          {!m.isOwner && m.id !== me.id && (
            <Button kind="danger" className="w-full" onClick={() => confirm(`Remove ${m.displayName} from ${g.name}?`) && run(() => api.del(`/groups/${g.id}/members/${m.id}`))}>Remove from group</Button>
          )}
        </div>
      )}
      <ErrorText error={err} />
    </Sheet>
  );
}
