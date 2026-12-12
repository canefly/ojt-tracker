import { Router } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { BACKUP_DIR, db } from '../db.js';
import { requireActive, requireSuper, sha256 } from '../auth.js';
import { audit, bad, getUser, idParam, notFound, parse, publicUser } from '../common.js';
import { listBackups, runBackup } from '../backup.js';
import { refreshHolidays } from '../holidays.js';
import { getSystem, setSystem, systemSchema, SYSTEM_DEFAULTS, type UserRow } from '../settings.js';

export const admin = Router();
admin.use('/admin', requireActive, requireSuper);

admin.get('/admin/settings', (_req, res) => {
  res.json({ settings: getSystem(), defaults: SYSTEM_DEFAULTS });
});

admin.patch('/admin/settings', (req, res) => {
  const patch = parse(systemSchema.partial(), req.body);
  const before = getSystem();
  setSystem(patch);
  audit({ actorId: req.user!.id, targetUserId: null, entity: 'system_settings', action: 'update', before, after: getSystem() });
  res.json({ settings: getSystem(), defaults: SYSTEM_DEFAULTS });
});

admin.get('/admin/users', (_req, res) => {
  const rows = db.prepare(`SELECT u.*, (SELECT MAX(last_seen_at) FROM sessions s WHERE s.user_id = u.id) AS last_seen,
      (SELECT COUNT(*) FROM group_members m WHERE m.user_id = u.id) AS group_count
    FROM users u ORDER BY u.display_name`).all() as (UserRow & { last_seen: string | null; group_count: number })[];
  res.json(rows.map((u) => ({
    ...publicUser(u), workplace: u.workplace, isSuperAdmin: !!u.is_super_admin, disabled: !!u.disabled_at,
    createdAt: u.created_at, lastSeen: u.last_seen, groupCount: u.group_count,
  })));
});

admin.patch('/admin/users/:id', (req, res) => {
  const actor = req.user!;
  const target = getUser(idParam(req.params.id));
  const body = parse(z.object({ isSuperAdmin: z.boolean().optional(), disabled: z.boolean().optional() }), req.body);
  if (target.id === actor.id && (body.isSuperAdmin === false || body.disabled)) throw bad("You can't remove your own super admin or disable yourself");
  const after = {
    is_super_admin: body.isSuperAdmin === undefined ? target.is_super_admin : body.isSuperAdmin ? 1 : 0,
    disabled_at: body.disabled === undefined ? target.disabled_at : body.disabled ? (target.disabled_at ?? new Date().toISOString()) : null,
  };
  db.prepare('UPDATE users SET is_super_admin = ?, disabled_at = ? WHERE id = ?').run(after.is_super_admin, after.disabled_at, target.id);
  if (after.disabled_at) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
  audit({ actorId: actor.id, targetUserId: target.id, entity: 'user', entityId: target.id, action: 'update',
    before: { isSuperAdmin: !!target.is_super_admin, disabled: !!target.disabled_at }, after: { isSuperAdmin: !!after.is_super_admin, disabled: !!after.disabled_at } });
  res.json({ ok: true });
});

export function makeResetCode(actorId: number, userId: number) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const raw = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
  const code = `${raw.slice(0, 4)}-${raw.slice(4)}`;
  db.prepare('INSERT INTO password_resets (code_hash, user_id, created_by, expires_at) VALUES (?, ?, ?, ?)')
    .run(sha256(code), userId, actorId, new Date(Date.now() + 24 * 3600_000).toISOString());
  audit({ actorId, targetUserId: userId, entity: 'password_reset', entityId: userId, action: 'create' });
  return code;
}

admin.post('/admin/users/:id/reset-code', (req, res) => {
  const target = getUser(idParam(req.params.id));
  res.json({ code: makeResetCode(req.user!.id, target.id), expiresInHours: 24 });
});

admin.get('/admin/events', (_req, res) => {
  const from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
  res.json(db.prepare("SELECT * FROM calendar_events WHERE scope = 'global' AND deleted_at IS NULL AND date >= ? ORDER BY date LIMIT 300").all(from));
});

admin.get('/admin/backups', (_req, res) => {
  res.json(listBackups());
});

admin.post('/admin/backups', async (_req, res) => {
  res.json({ name: await runBackup('manual') });
});

admin.get('/admin/backups/:name', (req, res) => {
  const name = String(req.params.name);
  if (!listBackups().some((b) => b.name === name)) throw notFound();
  res.download(path.join(BACKUP_DIR, name));
});

admin.post('/admin/holidays/refresh', async (_req, res) => {
  try {
    res.json(await refreshHolidays());
  } catch (e) {
    throw bad(`Holiday API failed: ${(e as Error).message}. The saved list is still used.`);
  }
});

admin.get('/admin/legal', (_req, res) => {
  res.json(db.prepare('SELECT kind, version, body_md, published_at FROM legal_documents ORDER BY kind, version DESC').all());
});

admin.put('/admin/legal/:kind', (req, res) => {
  const kind = z.enum(['terms', 'privacy']).parse(req.params.kind);
  const body = parse(z.object({ body: z.string().trim().min(10).max(20000) }), req.body).body;
  const v = (db.prepare('SELECT MAX(version) AS v FROM legal_documents WHERE kind = ?').get(kind) as { v: number }).v + 1;
  db.prepare('INSERT INTO legal_documents (kind, version, body_md) VALUES (?, ?, ?)').run(kind, v, body);
  audit({ actorId: req.user!.id, targetUserId: null, entity: 'legal_document', entityId: `${kind}:${v}`, action: 'create' });
  res.json({ kind, version: v });
});

admin.get('/admin/audit', (req, res) => {
  const limit = Math.min(Number(req.query.limit ?? 100), 500);
  const rows = db.prepare(`SELECT a.*, u.display_name AS actor_name, t.display_name AS target_name FROM audit_log a
    LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_user_id ORDER BY a.id DESC LIMIT ?`).all(limit);
  res.json(rows);
});
