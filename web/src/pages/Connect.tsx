// "Allow this AI app?" — where OAuth sends people after they log in.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api';
import { useMe } from '../auth';
import { Button, ErrorText, Loading, useAsync } from '../ui';

export function ConnectPage() {
  const [params] = useSearchParams();
  const me = useMe();
  const { data, error } = useAsync(() => api.get<{ name: string; sendsTo: string }>(`/oauth/request?${params}`), [params.toString()]);
  const [write, setWrite] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const decide = async (allow: boolean) => {
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ redirect: string }>('/oauth/decide', { params: Object.fromEntries(params), allow, write });
      window.location.assign(r.redirect);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  };

  return (
    <main className="min-h-dvh grid place-items-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="inline-flex items-center gap-2 mb-8">
          <img src="/favicon.svg" alt="" className="size-9" />
          <span className="font-display font-extrabold text-lg">OJT Tracker</span>
        </div>
        {error ? <ErrorText error={error} /> : !data ? <Loading /> : (
          <div>
            <h1 className="text-[2rem] leading-tight font-extrabold">Let {data.name} use your account?</h1>
            <p className="text-ink-soft mt-2">Signed in as {me.displayName}. After you answer you'll go back to <strong className="font-semibold">{data.sendsTo}</strong>.</p>
            <ul className="list-disc pl-5 mt-4 space-y-1 text-sm">
              <li>It can see your hours, calendar and your own notes.</li>
              <li>In your groups it sees what you see. If you're an admin, that includes members' times.</li>
              <li>What it reads is sent to that AI's company.</li>
              <li>Only allow this if you just started connecting it yourself.</li>
            </ul>
            <label className="flex gap-3 items-start mt-5">
              <input type="checkbox" className="mt-1 size-4 accent-[var(--color-stamp)]" checked={write} onChange={(e) => setWrite(e.target.checked)} />
              <span><span className="font-semibold">Let it make changes</span><span className="block text-sm text-ink-soft">Clock in and out, edit days, and use your admin tools. Untick for view only.</span></span>
            </label>
            <ErrorText error={err} />
            <div className="mt-6 flex gap-2">
              <Button kind="stamp" className="flex-1" disabled={busy} onClick={() => decide(true)}>Allow</Button>
              <Button kind="ghost" disabled={busy} onClick={() => decide(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
