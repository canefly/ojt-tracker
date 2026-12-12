import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { safeNext } from './Join';
import { api, type Me } from '../api';
import { useAuth } from '../auth';
import { Button, ErrorText, Field, inputCls, Md, Sheet, useAsync } from '../ui';

function Shell({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <main className="min-h-dvh grid place-items-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8">
          <div className="inline-flex items-center gap-2 mb-6">
            <img src="/favicon.svg" alt="" className="size-9" />
            <span className="font-display font-extrabold text-lg">OJT Tracker</span>
          </div>
          <h1 className="text-[2.1rem] leading-[1.05] font-extrabold">{title}</h1>
          <p className="text-ink-soft mt-2">{sub}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

export function Login() {
  const [params] = useSearchParams();
  const loc = useLocation();
  // An AI app sends people to /connect: stay there after logging in.
  const next = safeNext(loc.pathname === '/connect' ? loc.pathname + loc.search : params.get('next'));
  const carry = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ username: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const m = await api.post<Me>('/auth/login', f); nav(next, { replace: true }); setMe(m); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Log your real hours." sub="We'll work out the paper record and where your extra hours go.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username"><input className={inputCls} autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required /></Field>
        <Field label="Password"><input className={inputCls} type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <ErrorText error={err} />
        <Button className="w-full" disabled={busy}>Log in</Button>
      </form>
      <div className="mt-6 flex justify-between text-sm">
        <Link to={`/signup${carry}`} className="font-semibold underline underline-offset-4">Create an account</Link>
        <Link to="/reset" className="text-ink-soft underline underline-offset-4">Have a reset code?</Link>
      </div>
    </Shell>
  );
}

function LegalDocs({ onClose, open }: { open: boolean; onClose: () => void }) {
  const { data } = useAsync(() => api.get<{ kind: string; body_md: string }[]>('/legal'), []);
  return (
    <Sheet open={open} onClose={onClose} title="Disclaimer and privacy">
      <div className="space-y-6">{data?.map((d) => <Md key={d.kind} text={d.body_md} />)}</div>
    </Sheet>
  );
}

export function Signup() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const carry = next === '/' ? '' : `?next=${encodeURIComponent(next)}`;
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ displayName: '', username: '', password: '', workplace: 'government' as 'government' | 'private', ojtStartDate: '', accept: false });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [legal, setLegal] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const m = await api.post<Me>('/auth/signup', {
        displayName: f.displayName, username: f.username, password: f.password, workplace: f.workplace,
        ojtStartDate: f.ojtStartDate || null, acceptTerms: f.accept, acceptPrivacy: f.accept,
      });
      // Navigate first: once `me` is set, this page unmounts and can't redirect anymore.
      nav(next, { replace: true });
      setMe(m);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Make your time card." sub="Takes a minute. You can add a photo later.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Your name"><input className={inputCls} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} required maxLength={50} /></Field>
        <Field label="Username" hint="Letters, numbers, _ and ."><input className={inputCls} autoComplete="username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required minLength={3} maxLength={24} /></Field>
        <Field label="Password" hint="At least 8 characters"><input className={inputCls} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={8} /></Field>
        <fieldset>
          <legend className="text-sm font-semibold mb-1">Where's your OJT?</legend>
          <div className="grid grid-cols-2 gap-2">
            {(['government', 'private'] as const).map((w) => (
              <label key={w} className={`rounded-xl border px-3 py-2.5 cursor-pointer text-center font-semibold ${f.workplace === w ? 'border-ink bg-ink text-paper' : 'border-line bg-white'}`}>
                <input type="radio" name="wp" className="sr-only" checked={f.workplace === w} onChange={() => setF({ ...f, workplace: w })} />
                {w === 'government' ? 'Government' : 'Private'}
              </label>
            ))}
          </div>
          <p className="text-xs text-ink-soft mt-1">{f.workplace === 'government' ? 'Extra hours go to Mon–Thu (no Fridays).' : 'Extra hours go to Mon–Fri.'} You can change this later.</p>
        </fieldset>
        <Field label="OJT start date" hint="Optional"><input className={inputCls} type="date" value={f.ojtStartDate} onChange={(e) => setF({ ...f, ojtStartDate: e.target.value })} /></Field>
        <label className="flex gap-3 items-start text-sm">
          <input type="checkbox" className="mt-1 size-4 accent-[var(--color-stamp)]" checked={f.accept} onChange={(e) => setF({ ...f, accept: e.target.checked })} required />
          <span>I've read and accept the <button type="button" onClick={() => setLegal(true)} className="font-semibold underline underline-offset-4">disclaimer and privacy notice</button>.</span>
        </label>
        <ErrorText error={err} />
        <Button className="w-full" disabled={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-sm">Already have one? <Link to={`/login${carry}`} className="font-semibold underline underline-offset-4">Log in</Link></p>
      <LegalDocs open={legal} onClose={() => setLegal(false)} />
    </Shell>
  );
}

export function Reset() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ username: '', code: '', password: '' });
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try { setMe(await api.post<Me>('/auth/reset', f)); nav('/'); } catch (x) { setErr((x as Error).message); }
  };
  return (
    <Shell title="Set a new password." sub="Ask the app admin for a reset code. It works once and expires after 24 hours.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Username"><input className={inputCls} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} required /></Field>
        <Field label="Reset code"><input className={`${inputCls} tnum uppercase tracking-widest`} placeholder="ABCD-EFGH" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} required /></Field>
        <Field label="New password"><input className={inputCls} type="password" autoComplete="new-password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required /></Field>
        <ErrorText error={err} />
        <Button className="w-full">Save password and log in</Button>
      </form>
      <p className="mt-6 text-sm"><Link to="/login" className="underline underline-offset-4">Back to log in</Link></p>
    </Shell>
  );
}

export function AcceptLegal() {
  const { setMe } = useAuth();
  const { data } = useAsync(() => api.get<{ kind: string; version: number; body_md: string }[]>('/legal'), []);
  return (
    <Shell title="We updated the fine print." sub="Read it and accept to keep using the app.">
      <div className="space-y-6 bg-white border border-line rounded-2xl p-4 max-h-[50vh] overflow-y-auto">{data?.map((d) => <Md key={d.kind} text={d.body_md} />)}</div>
      <Button className="w-full mt-4" onClick={async () => setMe(await api.post<Me>('/me/accept-legal'))}>Accept and continue</Button>
    </Shell>
  );
}
