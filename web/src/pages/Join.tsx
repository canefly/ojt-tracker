import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Button, ErrorText, Loading, useAsync } from '../ui';

interface Preview {
  valid: boolean; why?: string;
  group?: { id: number; name: string; targetMin: number; memberCount: number };
  invitedBy?: string | null; alreadyMember?: boolean;
}

/** Only allow redirects back into this app. */
export function safeNext(next: string | null) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export function JoinPage() {
  const { code = '' } = useParams();
  const { me, refresh } = useAuth();
  const nav = useNavigate();
  const { data, error } = useAsync(() => api.get<Preview>(`/join/${encodeURIComponent(code)}`), [code, me?.id]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = encodeURIComponent(`/join/${code}`);

  const join = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ groupId: number }>(`/join/${encodeURIComponent(code)}`);
      await refresh();
      nav(`/groups/${r.groupId}`, { replace: true });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <main className="min-h-dvh grid place-items-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="inline-flex items-center gap-2 mb-8">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="font-display font-extrabold text-lg">OJT Tracker</span>
        </div>
        {error ? <ErrorText error={error} /> : !data ? <Loading /> : !data.valid ? (
          <div>
            <h1 className="text-[2rem] leading-tight font-extrabold">This link doesn't work anymore.</h1>
            <p className="text-ink-soft mt-2">{data.why} Ask your group admin for a new one.</p>
            <Link to="/" className="inline-block mt-6 font-semibold underline underline-offset-4">{me ? 'Go to the app' : 'Log in'}</Link>
          </div>
        ) : (
          <div>
            <p className="text-ink-soft">{data.invitedBy ? `${data.invitedBy} invited you to join` : "You've been invited to join"}</p>
            <div className="flex items-center gap-3 mt-3 mb-2">
              <Avatar user={{ displayName: data.group!.name, avatarUrl: null }} size={56} />
              <h1 className="text-[2rem] leading-tight font-extrabold">{data.group!.name}</h1>
            </div>
            <p className="text-ink-soft">{data.group!.memberCount} member{data.group!.memberCount === 1 ? '' : 's'}, working toward {data.group!.targetMin / 60} hours.</p>

            <div className="mt-8 space-y-3">
              {!me ? (
                <>
                  <Link to={`/signup?next=${next}`} className="block text-center rounded-xl px-4 py-3 font-semibold bg-stamp text-white">Create an account to join</Link>
                  <Link to={`/login?next=${next}`} className="block text-center rounded-xl px-4 py-3 font-semibold border border-line bg-white">I already have an account</Link>
                  <p className="text-sm text-ink-soft text-center">You'll join the group right after.</p>
                </>
              ) : data.alreadyMember ? (
                <>
                  <p className="font-semibold">You're already in this group.</p>
                  <Button className="w-full" onClick={() => nav(`/groups/${data.group!.id}`)}>Open group</Button>
                </>
              ) : (
                <>
                  <Button kind="stamp" className="w-full py-3 text-lg" disabled={busy} onClick={join}>Join {data.group!.name}</Button>
                  <p className="text-sm text-ink-soft text-center">Signed in as {me.displayName}. The group will see your hours and progress, never your notes or photos.</p>
                </>
              )}
              <ErrorText error={err} />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
