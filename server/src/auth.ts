import { hash, verify } from '@node-rs/argon2';
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.js';
import { HttpError } from './common.js';
import { getSystem, type UserRow } from './settings.js';
import { INTERNAL_SECRET, requestContext } from './context.js';

export const COOKIE = 'ojt_session';
const secure = process.env.NODE_ENV === 'production';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: UserRow; sessionId?: string }
  }
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
export const hashPassword = (pw: string) => hash(pw);
export const verifyPassword = (h: string, pw: string) => verify(h, pw).catch(() => false);

function setCookie(res: Response, token: string, days: number) {
  res.cookie(COOKIE, token, { httpOnly: true, secure, sameSite: 'lax', maxAge: days * 86400_000, path: '/' });
}

export function createSession(req: Request, res: Response, userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const days = getSystem().session_days;
  db.prepare('INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)')
    .run(sha256(token), userId, new Date(Date.now() + days * 86400_000).toISOString(), (req.get('user-agent') ?? '').slice(0, 200));
  setCookie(res, token, days);
}

export function destroySession(req: Request, res: Response) {
  if (req.sessionId) db.prepare('DELETE FROM sessions WHERE id = ?').run(req.sessionId);
  res.clearCookie(COOKIE, { path: '/' });
}

/** Loads req.user from the cookie and keeps the session rolling (renewed at most once a day). */
export function loadUser(req: Request, res: Response, next: NextFunction) {
  // The MCP tools calling our own API for the user whose AI app made the request.
  if (req.get('x-ojt-internal') === INTERNAL_SECRET) {
    req.user = db.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(Number(req.get('x-ojt-user'))) as UserRow | undefined;
    return requestContext.run({ via: decodeURIComponent(req.get('x-ojt-via') ?? 'AI app') }, next);
  }
  const token = req.cookies?.[COOKIE];
  if (!token) return next();
  const id = sha256(token);
  const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as { user_id: number; last_seen_at: string; expires_at: string } | undefined;
  if (!s || s.expires_at < new Date().toISOString()) return next();
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND disabled_at IS NULL').get(s.user_id) as UserRow | undefined;
  if (!u) return next();
  req.user = u;
  req.sessionId = id;
  if (Date.now() - Date.parse(s.last_seen_at) > 86400_000) {
    const days = getSystem().session_days;
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?')
      .run(new Date().toISOString(), new Date(Date.now() + days * 86400_000).toISOString(), id);
    setCookie(res, token, days);
  }
  next();
}

export function latestLegal() {
  const rows = db.prepare('SELECT kind, MAX(version) AS v FROM legal_documents GROUP BY kind').all() as { kind: string; v: number }[];
  return { terms: rows.find((r) => r.kind === 'terms')?.v ?? 0, privacy: rows.find((r) => r.kind === 'privacy')?.v ?? 0 };
}

export function needsLegal(u: UserRow) {
  const l = latestLegal();
  return u.accepted_terms_version < l.terms || u.accepted_privacy_version < l.privacy;
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Please log in', 'auth'));
  next();
}

/** Like requireUser, but also blocks until the latest terms and privacy notice are accepted. */
export function requireActive(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Please log in', 'auth'));
  if (needsLegal(req.user)) return next(new HttpError(403, 'Please accept the updated terms', 'legal'));
  next();
}

export function requireSuper(req: Request, _res: Response, next: NextFunction) {
  if (!req.user?.is_super_admin) return next(new HttpError(403, 'Super admin only'));
  next();
}

// Simple in-memory login throttle: 10 failed tries per username+IP per 15 minutes.
const fails = new Map<string, { n: number; until: number }>();
export function clientIp(req: Request) {
  return (req.get('cf-connecting-ip') ?? req.ip ?? '').toString();
}
export function checkThrottle(key: string) {
  const f = fails.get(key);
  if (f && f.until > Date.now() && f.n >= 10) throw new HttpError(429, 'Too many tries. Wait 15 minutes.');
}
export function recordFail(key: string) {
  const f = fails.get(key);
  if (!f || f.until < Date.now()) fails.set(key, { n: 1, until: Date.now() + 15 * 60_000 });
  else f.n++;
}
export function clearFails(key: string) {
  fails.delete(key);
}
