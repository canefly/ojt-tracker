import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, type PublicUser } from '../api';
import { Avatar, Button, ErrorText, inputCls, Loading, useAsync } from '../ui';
import { RecordCalendar } from './Calendar';

export function PeoplePage() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [results, setResults] = useState<PublicUser[] | null>(null);
  useEffect(() => {
    if (!q.trim()) { setResults(null); return; }
    const t = setTimeout(() => api.get<PublicUser[]>(`/users/search?q=${encodeURIComponent(q)}`).then(setResults), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-extrabold">People</h1>
      <input className={inputCls} type="search" placeholder="Search by name" value={q} onChange={(e) => setParams({ q: e.target.value }, { replace: true })} autoFocus />
      {results && (results.length ? (
        <ul className="space-y-2">
          {results.map((u) => (
            <li key={u.id}>
              <Link to={`/people/${u.id}`} className="flex items-center gap-3 bg-white border border-line rounded-2xl p-3 hover:border-ink/40">
                <Avatar user={u} size={40} />
                <div><p className="font-semibold">{u.displayName}</p><p className="text-sm text-ink-soft">@{u.username}</p></div>
              </Link>
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-soft">No one by that name.</p>)}
    </div>
  );
}

interface Profile extends PublicUser { sharedGroups: { id: number; name: string }[]; canManage: boolean; canInviteTo: { id: number; name: string }[] }

export function PersonPage() {
  const { id } = useParams();
  const { data: p, error, reload } = useAsync(() => api.get<Profile>(`/users/${id}`), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  if (error) return <ErrorText error={error} />;
  if (!p) return <Loading />;
  return (
    <div className="space-y-6">
      <header className="flex items-center gap-4">
        <Avatar user={p} size={64} />
        <div>
          <h1 className="text-3xl font-extrabold leading-tight">{p.displayName}</h1>
          <p className="text-ink-soft">@{p.username}</p>
        </div>
      </header>
      {p.sharedGroups.length > 0 && <p className="text-sm">In your groups: {p.sharedGroups.map((g) => <Link key={g.id} to={`/groups/${g.id}`} className="font-semibold underline underline-offset-4 mr-2">{g.name}</Link>)}</p>}
      {p.canInviteTo.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {p.canInviteTo.map((g) => (
            <Button key={g.id} kind="stamp" onClick={async () => {
              try { await api.post(`/groups/${g.id}/invites`, { userId: p.id }); setMsg(`Invited to ${g.name}.`); reload(); } catch (e) { setMsg((e as Error).message); }
            }}>Invite to {g.name}</Button>
          ))}
        </div>
      )}
      {msg && <p className="text-sm font-semibold text-stamp">{msg}</p>}
      {p.canManage ? (
        <section>
          <p className="text-sm text-ink-soft mb-3">You're a group admin for {p.displayName.split(' ')[0]}, so you can log and fix their times. Every change shows in their edit history and they get a notification.</p>
          <RecordCalendar userId={p.id} />
        </section>
      ) : null}
    </div>
  );
}
