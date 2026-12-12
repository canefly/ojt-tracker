import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { db } from './db.js';
import type { UserRow } from './settings.js';
import { requestContext } from './context.js';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

export const bad = (msg: string, code?: string) => new HttpError(400, msg, code);
export const forbidden = (msg = 'Not allowed') => new HttpError(403, msg);
export const notFound = (msg = 'Not found') => new HttpError(404, msg);

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issue = r.error.issues[0];
    throw bad(`${issue.path.join('.') || 'input'}: ${issue.message}`);
  }
  return r.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
  const e = err as { code?: string; message?: string };
  if (e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
  console.error(err);
  res.status(500).json({ error: 'Something broke on the server' });
}

export function audit(entry: {
  actorId: number | null; targetUserId: number | null; entity: string; entityId?: string | number | null;
  action: 'create' | 'update' | 'delete'; before?: unknown; after?: unknown; reason?: string | null; isCorrection?: boolean;
}) {
  db.prepare(`INSERT INTO audit_log (actor_id, target_user_id, entity, entity_id, action, before_json, after_json, reason, is_correction, via)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    entry.actorId, entry.targetUserId, entry.entity, entry.entityId == null ? null : String(entry.entityId), entry.action,
    entry.before === undefined ? null : JSON.stringify(entry.before),
    entry.after === undefined ? null : JSON.stringify(entry.after),
    entry.reason ?? null, entry.isCorrection ? 1 : 0, requestContext.getStore()?.via ?? null,
  );
}

export function notify(userId: number, type: string, payload: Record<string, unknown>) {
  db.prepare('INSERT INTO notifications (user_id, type, payload_json) VALUES (?, ?, ?)').run(userId, type, JSON.stringify(payload));
}

export function avatarUrl(p: string | null) {
  return p ? `/uploads/${p}` : null;
}

export function publicUser(u: Pick<UserRow, 'id' | 'username' | 'display_name' | 'avatar_path'>) {
  return { id: u.id, username: u.username, displayName: u.display_name, avatarUrl: avatarUrl(u.avatar_path) };
}

export function getUser(id: number): UserRow {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
  if (!u) throw notFound('User not found');
  return u;
}

export function groupRole(groupId: number, userId: number): 'member' | 'admin' | null {
  const r = db.prepare('SELECT role FROM group_members WHERE group_id = ? AND user_id = ?').get(groupId, userId) as { role: 'member' | 'admin' } | undefined;
  return r?.role ?? null;
}

/** Can actor manage (view times and edit logs of) target? Self, super admin, or admin of a shared group. */
export function canManage(actor: UserRow, targetId: number): boolean {
  if (actor.id === targetId || actor.is_super_admin) return true;
  return !!db.prepare(`SELECT 1 FROM group_members a JOIN group_members t ON a.group_id = t.group_id
                       WHERE a.user_id = ? AND a.role = 'admin' AND t.user_id = ?`).get(actor.id, targetId);
}

/** Can actor see target's hours at all (shares any group, or can manage)? */
export function canView(actor: UserRow, targetId: number): boolean {
  if (canManage(actor, targetId)) return true;
  return !!db.prepare(`SELECT 1 FROM group_members a JOIN group_members t ON a.group_id = t.group_id
                       WHERE a.user_id = ? AND t.user_id = ?`).get(actor.id, targetId);
}

export const idParam = (v: unknown) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw bad('Bad id');
  return n;
};
