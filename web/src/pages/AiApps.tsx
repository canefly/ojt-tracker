// Settings card: the address to give an AI app, what's connected, and personal tokens.
import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { ago, Button, ErrorText, inputCls, useAsync } from '../ui';

interface Ai { url: string; apps: { id: number; name: string; personal: boolean; canWrite: boolean; lastUsedAt: string | null }[] }

function Copy({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex gap-2 items-center">
      <code className="flex-1 min-w-0 break-all rounded-lg bg-line/60 px-3 py-2 text-sm">{text}</code>
      <Button type="button" kind="ghost" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); }}>{done ? 'Copied' : 'Copy'}</Button>
    </div>
  );
}

export function AiApps() {
  const ai = useAsync(() => api.get<Ai>('/me/ai'), []);
  const [name, setName] = useState('');
  const [write, setWrite] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      setToken((await api.post<{ token: string }>('/me/ai/tokens', { name, write })).token);
      setName(''); ai.reload();
    } catch (x) { setErr((x as Error).message); }
  };
  return (
    <section className="rounded-2xl border border-line bg-white p-4">
      <h2 className="text-lg font-bold mb-1">AI apps</h2>
      <p className="text-sm text-ink-soft mb-3">Chat with your time card from Claude or another app that supports MCP. Add this address there, then log in and allow it.</p>
      {ai.data && <Copy text={ai.data.url} />}
      {!!ai.data?.apps.length && (
        <ul className="mt-4 space-y-2">
          {ai.data.apps.map((a) => (
            <li key={a.id} className="flex items-center gap-3 text-sm">
              <span className="flex-1 min-w-0 truncate">
                <span className="font-semibold">{a.name}</span>
                <span className="text-ink-soft"> · {a.canWrite ? 'can make changes' : 'view only'} · {a.lastUsedAt ? `used ${ago(a.lastUsedAt)}` : 'not used yet'}</span>
              </span>
              <Button kind="quiet" onClick={async () => { await api.del(`/me/ai/${a.id}`); ai.reload(); }}>Disconnect</Button>
            </li>
          ))}
        </ul>
      )}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-semibold">My app asks for a token instead</summary>
        <form onSubmit={create} className="space-y-2 mt-3">
          <input className={inputCls} placeholder="What's it for? e.g. my laptop" value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
          <label className="flex gap-2 items-center text-sm"><input type="checkbox" className="size-4 accent-[var(--color-stamp)]" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Let it make changes</label>
          <ErrorText error={err} />
          <Button>Create token</Button>
        </form>
        {token && (
          <div className="mt-3 space-y-1">
            <p className="text-sm">Copy it now, it won't be shown again. Send it as <code>Authorization: Bearer &lt;token&gt;</code>. It works for a year.</p>
            <Copy text={token} />
          </div>
        )}
      </details>
    </section>
  );
}
