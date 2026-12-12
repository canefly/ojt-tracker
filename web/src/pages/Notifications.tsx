import { useEffect } from 'react';
import { Link } from 'react-router';
import { api, type PublicUser } from '../api';
import { ago, Avatar, fmt12, fmtDate, fmtH, Loading, STATUS_LABEL, useAsync } from '../ui';
import type { Status } from '../api';

interface N { id: number; type: string; payload: Record<string, unknown>; createdAt: string; read: boolean }
type Snap = { status: Status; realIn: string | null; realOut: string | null } | null;
const snap = (s: Snap) => !s ? 'nothing' : s.status !== 'onsite' ? STATUS_LABEL[s.status] : `${fmt12(s.realIn)} – ${s.realOut ? fmt12(s.realOut) : '…'}`;

function text(n: N): { body: string; to: string } {
  const p = n.payload as { by?: PublicUser; group?: { id: number; name: string }; date?: string; before?: Snap; after?: Snap; reason?: string; role?: string };
  const who = p.by?.displayName ?? 'Someone';
  switch (n.type) {
    case 'invite': return { body: `${who} invited you to ${p.group?.name}.`, to: '/groups' };
    case 'invite_accepted': return { body: `${who} joined ${p.group?.name}.`, to: `/groups/${p.group?.id}` };
    case 'invite_declined': return { body: `${who} declined the invite to ${p.group?.name}.`, to: `/groups/${p.group?.id}` };
    case 'log_edited': return {
      body: `${who} changed your ${fmtDate(p.date!)} from ${snap(p.before ?? null)} to ${snap(p.after ?? null)}${p.reason ? `: “${p.reason}”` : '.'}`,
      to: `/calendar?day=${p.date}`,
    };
    case 'group_clock': {
      const q = n.payload as { action: string; time: string; date: string };
      return { body: `${who} clocked you ${q.action} at ${fmt12(q.time)} with ${p.group?.name}.`, to: `/calendar?day=${q.date}` };
    }
    case 'bulk_logged': {
      const q = n.payload as { from: string; to: string; created: number; replaced: number };
      const count = q.created + q.replaced;
      return {
        body: `${who} logged ${count} past day${count === 1 ? '' : 's'} for you, ${fmtDate(q.from, false)} to ${fmtDate(q.to, false)}${q.replaced ? ` (${q.replaced} replaced${p.reason ? `: “${p.reason}”` : ''})` : ''}.`,
        to: `/calendar?day=${q.from}`,
      };
    }
    case 'bank_placed': {
      const q = n.payload as { dates: string[]; min: number };
      return { body: `${who} placed ${fmtH(q.min)} of your banked hours on ${q.dates.map((d) => fmtDate(d, false)).join(', ')}.`, to: `/calendar?day=${q.dates[0]}` };
    }
    case 'reminder': return { body: `Reminder from ${who} (${p.group?.name}): “${(n.payload as { message: string }).message}”`, to: '/' };
    case 'role_changed': return { body: `${who} made you ${p.role === 'admin' ? 'an admin' : 'a member'} of ${p.group?.name}.`, to: `/groups/${p.group?.id}` };
    case 'removed_from_group': return { body: `${who} removed you from ${p.group?.name}.`, to: '/groups' };
    case 'group_owner': return { body: `${who} made you the owner of ${p.group?.name}.`, to: `/groups/${p.group?.id}` };
    default: return { body: n.type, to: '/' };
  }
}

export function NotificationsPage({ onRead }: { onRead: () => void }) {
  const { data } = useAsync(() => api.get<N[]>('/notifications'), []);
  useEffect(() => {
    if (data?.some((n) => !n.read)) api.post('/notifications/read').then(onRead);
  }, [data, onRead]);
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-extrabold">Notifications</h1>
      {data.length ? (
        <ul className="space-y-2">
          {data.map((n) => {
            const t = text(n);
            const by = (n.payload as { by?: PublicUser }).by;
            return (
              <li key={n.id}>
                <Link to={t.to} className={`flex gap-3 rounded-2xl border p-3 ${n.read ? 'bg-white border-line' : 'bg-stamp-soft/60 border-stamp/30'}`}>
                  {by && <Avatar user={by} size={34} />}
                  <div className="min-w-0"><p>{t.body}</p><p className="text-xs text-ink-soft mt-0.5">{ago(n.createdAt)}</p></div>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-ink-soft">Nothing yet. Invites and changes to your logs show up here.</p>}
    </div>
  );
}
