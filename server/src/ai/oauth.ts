// Sign-in for AI apps: OAuth 2.1 with PKCE and dynamic client registration, plus personal tokens.
import crypto from 'node:crypto';
import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { clientIp, requireActive, sha256 } from '../auth.js';
import { bad, idParam, notFound, parse } from '../common.js';

const ACCESS_MIN = 60;
const REFRESH_DAYS = 90;
const PERSONAL_DAYS = 365;

const random = () => crypto.randomBytes(32).toString('base64url');
const later = (ms: number) => new Date(Date.now() + ms).toISOString();
const now = () => new Date().toISOString();

/** Public address of this server, as AI apps see it. */
export function baseUrl(req: Request) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  const proto = req.get('x-forwarded-proto')?.split(',')[0].trim() || req.protocol;
  return `${proto}://${req.get('host')}`;
}

export interface Grant { id: number; user_id: number; name: string; can_write: number }

/** The grant behind a bearer token, or null if it's unknown, expired or its owner is disabled. */
export function grantFor(token: string): Grant | null {
  const g = db.prepare(`SELECT g.id, g.user_id, g.name, g.can_write FROM ai_grants g JOIN users u ON u.id = g.user_id
    WHERE g.access_hash = ? AND g.access_expires > ? AND u.disabled_at IS NULL`).get(sha256(token), now()) as Grant | undefined;
  if (!g) return null;
  db.prepare('UPDATE ai_grants SET last_used_at = ? WHERE id = ?').run(now(), g.id);
  return g;
}

const isLoopback = (u: URL) => u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);

/** HTTPS, a loopback address, or a desktop app's own scheme (cursor://, vscode://). */
function okRedirect(raw: string) {
  try {
    const u = new URL(raw);
    if (u.hash || ['javascript:', 'data:', 'file:', 'vbscript:', 'blob:'].includes(u.protocol)) return false;
    return u.protocol !== 'http:' || isLoopback(u);
  } catch { return false; }
}

/** Exact match, except that desktop apps pick a new loopback port each time (RFC 8252). */
function sameRedirect(registered: string, given: string) {
  if (registered === given) return true;
  if (!okRedirect(given)) return false;
  const a = new URL(registered), b = new URL(given);
  if (!isLoopback(a) || !isLoopback(b)) return false;
  a.port = b.port = '';
  return a.href === b.href;
}

const authParams = z.object({
  response_type: z.literal('code'),
  client_id: z.string().max(100),
  redirect_uri: z.string().max(2000),
  code_challenge: z.string().min(43).max(128),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(2000).optional(),
});

function checkRequest(data: unknown) {
  const p = parse(authParams, data);
  const client = db.prepare('SELECT * FROM oauth_clients WHERE id = ?').get(p.client_id) as { id: string; name: string; redirect_uris_json: string } | undefined;
  if (!client) throw bad('Unknown app. Remove the connection in your AI app and add it again.');
  if (!(JSON.parse(client.redirect_uris_json) as string[]).some((r) => sameRedirect(r, p.redirect_uri))) throw bad('That app asked to send you somewhere it never registered');
  return { p, client };
}

export const oauth = Router();

oauth.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (req, res) => {
  const base = baseUrl(req);
  res.json({ resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['read', 'write'], resource_name: 'OJT Tracker' });
});

oauth.get(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/mcp'], (req, res) => {
  const base = baseUrl(req);
  res.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['read', 'write'],
  });
});

// Anyone can register an app (that is how MCP clients work), so cap it per address and drop unused ones.
const registrations = new Map<string, { n: number; until: number }>();

oauth.post('/oauth/register', (req, res) => {
  const ip = clientIp(req);
  const seen = registrations.get(ip);
  if (!seen || seen.until < Date.now()) registrations.set(ip, { n: 1, until: Date.now() + 3600_000 });
  else if (++seen.n > 30) return res.status(429).json({ error: 'slow_down' });

  const r = z.object({ client_name: z.string().max(200).optional(), redirect_uris: z.array(z.string().max(2000)).min(1).max(10) }).safeParse(req.body);
  if (!r.success || !r.data.redirect_uris.every(okRedirect)) return res.status(400).json({ error: 'invalid_redirect_uri' });
  db.prepare(`DELETE FROM oauth_clients WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day')
    AND id NOT IN (SELECT client_id FROM ai_grants WHERE client_id IS NOT NULL)`).run();
  const id = random();
  const name = r.data.client_name?.trim().slice(0, 60) || 'AI app';
  db.prepare('INSERT INTO oauth_clients (id, name, redirect_uris_json) VALUES (?, ?, ?)').run(id, name, JSON.stringify(r.data.redirect_uris));
  res.status(201).json({
    client_id: id, client_name: name, redirect_uris: r.data.redirect_uris,
    token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
  });
});

// The consent screen is a page of the web app, so it uses the normal login.
oauth.get('/oauth/authorize', (req, res) => {
  checkRequest(req.query);
  res.redirect(`/connect?${new URLSearchParams(req.query as Record<string, string>)}`);
});

oauth.get('/api/oauth/request', requireActive, (req, res) => {
  const { p, client } = checkRequest(req.query);
  const to = new URL(p.redirect_uri);
  res.json({ name: client.name, sendsTo: to.host || to.protocol });
});

oauth.post('/api/oauth/decide', requireActive, (req, res) => {
  const body = parse(z.object({ params: z.record(z.string(), z.string()), allow: z.boolean(), write: z.boolean() }), req.body);
  const { p, client } = checkRequest(body.params);
  const to = new URL(p.redirect_uri);
  if (p.state) to.searchParams.set('state', p.state);
  if (!body.allow) {
    to.searchParams.set('error', 'access_denied');
    return res.json({ redirect: to.href });
  }
  const code = random();
  db.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').run(now());
  db.prepare('INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, challenge, can_write, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sha256(code), client.id, req.user!.id, p.redirect_uri, p.code_challenge, body.write ? 1 : 0, later(5 * 60_000));
  to.searchParams.set('code', code);
  res.json({ redirect: to.href });
});

function tokens(canWrite: number) {
  const access = random(), refresh = random();
  return {
    access, refresh,
    body: { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MIN * 60, refresh_token: refresh, scope: canWrite ? 'read write' : 'read' },
  };
}

const form = express.urlencoded({ extended: false, limit: '20kb' });

oauth.post('/oauth/token', form, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const b = (req.body ?? {}) as Record<string, string>;
  const fail = (error: string) => res.status(400).json({ error });

  if (b.grant_type === 'authorization_code') {
    const hash = sha256(String(b.code ?? ''));
    const c = db.prepare(`SELECT c.*, o.name FROM oauth_codes c JOIN oauth_clients o ON o.id = c.client_id
      JOIN users u ON u.id = c.user_id WHERE c.code_hash = ? AND u.disabled_at IS NULL`).get(hash) as
      { client_id: string; user_id: number; redirect_uri: string; challenge: string; can_write: number; expires_at: string; name: string } | undefined;
    db.prepare('DELETE FROM oauth_codes WHERE code_hash = ?').run(hash); // one try only
    if (!c || c.expires_at < now()) return fail('invalid_grant');
    if (c.client_id !== b.client_id || c.redirect_uri !== b.redirect_uri) return fail('invalid_grant');
    if (crypto.createHash('sha256').update(String(b.code_verifier ?? '')).digest('base64url') !== c.challenge) return fail('invalid_grant');
    const t = tokens(c.can_write);
    db.transaction(() => {
      db.prepare('DELETE FROM ai_grants WHERE user_id = ? AND client_id = ?').run(c.user_id, c.client_id);
      db.prepare(`INSERT INTO ai_grants (user_id, client_id, name, can_write, access_hash, access_expires, refresh_hash, refresh_expires)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(c.user_id, c.client_id, c.name, c.can_write,
        sha256(t.access), later(ACCESS_MIN * 60_000), sha256(t.refresh), later(REFRESH_DAYS * 86400_000));
    })();
    return res.json(t.body);
  }

  if (b.grant_type === 'refresh_token') {
    const g = db.prepare(`SELECT g.* FROM ai_grants g JOIN users u ON u.id = g.user_id
      WHERE g.refresh_hash = ? AND g.refresh_expires > ? AND u.disabled_at IS NULL`).get(sha256(String(b.refresh_token ?? '')), now()) as
      { id: number; client_id: string; can_write: number } | undefined;
    if (!g || g.client_id !== b.client_id) return fail('invalid_grant');
    const t = tokens(g.can_write);
    db.prepare('UPDATE ai_grants SET access_hash = ?, access_expires = ?, refresh_hash = ?, refresh_expires = ? WHERE id = ?')
      .run(sha256(t.access), later(ACCESS_MIN * 60_000), sha256(t.refresh), later(REFRESH_DAYS * 86400_000), g.id);
    return res.json(t.body);
  }

  fail('unsupported_grant_type');
});

oauth.post('/oauth/revoke', form, (req, res) => {
  const hash = sha256(String((req.body as Record<string, string> | undefined)?.token ?? ''));
  db.prepare('DELETE FROM ai_grants WHERE access_hash = ? OR refresh_hash = ?').run(hash, hash);
  res.status(200).end();
});

// ---- Settings: connected apps and personal tokens ----

oauth.get('/api/me/ai', requireActive, (req, res) => {
  const rows = db.prepare(`SELECT id, client_id, name, can_write, last_used_at FROM ai_grants
    WHERE user_id = ? AND COALESCE(refresh_expires, access_expires) > ? ORDER BY id DESC`)
    .all(req.user!.id, now()) as { id: number; client_id: string | null; name: string; can_write: number; last_used_at: string | null }[];
  res.json({
    url: `${baseUrl(req)}/mcp`,
    apps: rows.map((r) => ({ id: r.id, name: r.name, personal: !r.client_id, canWrite: !!r.can_write, lastUsedAt: r.last_used_at })),
  });
});

oauth.post('/api/me/ai/tokens', requireActive, (req, res) => {
  const b = parse(z.object({ name: z.string().trim().min(1).max(60), write: z.boolean() }), req.body);
  const n = (db.prepare('SELECT COUNT(*) AS n FROM ai_grants WHERE user_id = ? AND client_id IS NULL').get(req.user!.id) as { n: number }).n;
  if (n >= 10) throw bad('Delete an old token first (max 10)');
  const token = `ojt_${random()}`;
  db.prepare('INSERT INTO ai_grants (user_id, name, can_write, access_hash, access_expires) VALUES (?, ?, ?, ?, ?)')
    .run(req.user!.id, b.name, b.write ? 1 : 0, sha256(token), later(PERSONAL_DAYS * 86400_000));
  res.json({ token });
});

oauth.delete('/api/me/ai/:id', requireActive, (req, res) => {
  const r = db.prepare('DELETE FROM ai_grants WHERE id = ? AND user_id = ?').run(idParam(req.params.id), req.user!.id);
  if (!r.changes) throw notFound();
  res.json({ ok: true });
});
