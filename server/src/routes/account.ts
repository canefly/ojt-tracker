import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import {
  checkThrottle, clearFails, clientIp, createSession, destroySession, hashPassword, latestLegal, needsLegal,
  recordFail, requireActive, requireUser, sha256, verifyPassword,
} from '../auth.js';
import { audit, avatarUrl, bad, getUser, parse } from '../common.js';
import { removeUpload, saveImage, upload } from '../images.js';
import { effectiveSettings, getSystem, mainGroupId, userSettingsSchema, type UserRow } from '../settings.js';
import { isDate } from '../time.js';

export const account = Router();

const username = z.string().trim().min(3).max(24).regex(/^[a-zA-Z0-9_.]+$/, 'letters, numbers, _ and . only');
const password = z.string().min(8, 'at least 8 characters').max(200);
const displayName = z.string().trim().min(1).max(50);
const optDate = z.string().refine(isDate, 'must be a date').nullable().optional();

export function meJson(u: UserRow) {
  const legal = latestLegal();
  return {
    id: u.id, username: u.username, displayName: u.display_name, avatarUrl: avatarUrl(u.avatar_path),
    workplace: u.workplace, ojtStartDate: u.ojt_start_date, ojtEndDate: u.ojt_end_date,
    mainGroupId: mainGroupId(u), isSuperAdmin: !!u.is_super_admin,
    settings: effectiveSettings(u), overrides: JSON.parse(u.settings_json || '{}'),
    needsLegal: needsLegal(u), legal,
    ui: JSON.parse(u.ui_state_json || '{}') as { toursDone?: string[] },
  };
}

account.get('/legal', (_req, res) => {
  const rows = db.prepare(`SELECT kind, version, body_md, published_at FROM legal_documents d
    WHERE version = (SELECT MAX(version) FROM legal_documents WHERE kind = d.kind)`).all();
  res.json(rows);
});

account.post('/auth/signup', async (req, res) => {
  const body = parse(z.object({
    username, password, displayName,
    workplace: z.enum(['government', 'private']),
    ojtStartDate: optDate, ojtEndDate: optDate,
    acceptTerms: z.literal(true, { error: 'You need to accept the disclaimer' }),
    acceptPrivacy: z.literal(true, { error: 'You need to accept the privacy notice' }),
  }), req.body);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(body.username)) throw bad('That username is taken');
  const legal = latestLegal();
  const first = !(db.prepare('SELECT 1 FROM users LIMIT 1').get());
  const r = db.prepare(`INSERT INTO users (username, display_name, password_hash, workplace, ojt_start_date, ojt_end_date,
      is_super_admin, accepted_terms_version, accepted_privacy_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(body.username, body.displayName, await hashPassword(body.password), body.workplace,
      body.ojtStartDate ?? null, body.ojtEndDate ?? null, first ? 1 : 0, legal.terms, legal.privacy);
  const id = Number(r.lastInsertRowid);
  audit({ actorId: id, targetUserId: id, entity: 'user', entityId: id, action: 'create', after: { username: body.username, displayName: body.displayName, workplace: body.workplace } });
  createSession(req, res, id);
  res.json(meJson(getUser(id)));
});

account.post('/auth/login', async (req, res) => {
  const body = parse(z.object({ username: z.string().trim(), password: z.string() }), req.body);
  const key = `${body.username.toLowerCase()}|${clientIp(req)}`;
  checkThrottle(key);
  const u = db.prepare('SELECT * FROM users WHERE username = ? AND disabled_at IS NULL').get(body.username) as (UserRow & { password_hash: string }) | undefined;
  if (!u || !(await verifyPassword(u.password_hash, body.password))) {
    recordFail(key);
    throw bad('Wrong username or password');
  }
  clearFails(key);
  createSession(req, res, u.id);
  res.json(meJson(u));
});

account.post('/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

account.post('/auth/reset', async (req, res) => {
  const body = parse(z.object({ username: z.string().trim(), code: z.string().trim(), password }), req.body);
  const key = `reset|${clientIp(req)}`;
  checkThrottle(key);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(body.username) as UserRow | undefined;
  const row = u && db.prepare(`SELECT * FROM password_resets WHERE code_hash = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?`)
    .get(sha256(body.code.toUpperCase()), u.id, new Date().toISOString());
  if (!u || !row) { recordFail(key); throw bad('That code is wrong or expired'); }
  const newHash = await hashPassword(body.password);
  db.transaction(() => {
    db.prepare('UPDATE password_resets SET used_at = ? WHERE code_hash = ?').run(new Date().toISOString(), sha256(body.code.toUpperCase()));
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM ai_grants WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM oauth_codes WHERE user_id = ?').run(u.id);
  })();
  audit({ actorId: u.id, targetUserId: u.id, entity: 'user', entityId: u.id, action: 'update', after: { password: 'reset with code' } });
  createSession(req, res, u.id);
  res.json(meJson(getUser(u.id)));
});

account.get('/me', requireUser, (req, res) => {
  res.json(meJson(req.user!));
});

account.post('/me/accept-legal', requireUser, (req, res) => {
  const l = latestLegal();
  db.prepare('UPDATE users SET accepted_terms_version = ?, accepted_privacy_version = ? WHERE id = ?').run(l.terms, l.privacy, req.user!.id);
  res.json(meJson(getUser(req.user!.id)));
});

account.patch('/me', requireActive, (req, res) => {
  const u = req.user!;
  const body = parse(z.object({
    displayName: displayName.optional(),
    workplace: z.enum(['government', 'private']).optional(),
    ojtStartDate: optDate, ojtEndDate: optDate,
    mainGroupId: z.number().int().nullable().optional(),
    settings: userSettingsSchema.optional(),
    resetSettings: z.array(z.string()).optional(),
  }), req.body);
  if (body.mainGroupId && !db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(body.mainGroupId, u.id)) {
    throw bad('You are not in that group');
  }
  const overrides = { ...JSON.parse(u.settings_json || '{}'), ...(body.settings ?? {}) };
  for (const k of body.resetSettings ?? []) delete overrides[k];
  const before = { displayName: u.display_name, workplace: u.workplace, ojtStartDate: u.ojt_start_date, ojtEndDate: u.ojt_end_date, mainGroupId: u.main_group_id, settings: JSON.parse(u.settings_json) };
  const after = {
    displayName: body.displayName ?? u.display_name,
    workplace: body.workplace ?? u.workplace,
    ojtStartDate: body.ojtStartDate === undefined ? u.ojt_start_date : body.ojtStartDate,
    ojtEndDate: body.ojtEndDate === undefined ? u.ojt_end_date : body.ojtEndDate,
    mainGroupId: body.mainGroupId === undefined ? u.main_group_id : body.mainGroupId,
    settings: overrides,
  };
  db.prepare(`UPDATE users SET display_name = ?, workplace = ?, ojt_start_date = ?, ojt_end_date = ?, main_group_id = ?, settings_json = ? WHERE id = ?`)
    .run(after.displayName, after.workplace, after.ojtStartDate, after.ojtEndDate, after.mainGroupId, JSON.stringify(overrides), u.id);
  audit({ actorId: u.id, targetUserId: u.id, entity: 'user', entityId: u.id, action: 'update', before, after });
  res.json(meJson(getUser(u.id)));
});

account.post('/me/avatar', requireActive, (req, res, next) => upload(getSystem().max_photo_mb).single('file')(req, res, next), async (req, res) => {
  const u = req.user!;
  const img = await saveImage(req.file?.buffer, 'avatars', 400, true);
  db.prepare('UPDATE users SET avatar_path = ? WHERE id = ?').run(img.rel, u.id);
  removeUpload(u.avatar_path);
  res.json(meJson(getUser(u.id)));
});

account.delete('/me/avatar', requireActive, (req, res) => {
  removeUpload(req.user!.avatar_path);
  db.prepare('UPDATE users SET avatar_path = NULL WHERE id = ?').run(req.user!.id);
  res.json(meJson(getUser(req.user!.id)));
});

account.post('/me/password', requireActive, async (req, res) => {
  const body = parse(z.object({ current: z.string(), password }), req.body);
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string };
  if (!(await verifyPassword(row.password_hash, body.current))) throw bad('Current password is wrong');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(body.password), req.user!.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user!.id, req.sessionId);
  db.prepare('DELETE FROM ai_grants WHERE user_id = ?').run(req.user!.id);
  db.prepare('DELETE FROM oauth_codes WHERE user_id = ?').run(req.user!.id);
  audit({ actorId: req.user!.id, targetUserId: req.user!.id, entity: 'user', entityId: req.user!.id, action: 'update', after: { password: 'changed' } });
  res.json({ ok: true });
});

account.get('/me/sessions', requireActive, (req, res) => {
  const rows = db.prepare('SELECT id, created_at, last_seen_at, user_agent FROM sessions WHERE user_id = ? ORDER BY last_seen_at DESC').all(req.user!.id) as { id: string }[];
  res.json(rows.map((r) => ({ ...r, id: r.id.slice(0, 12), current: r.id === req.sessionId })));
});

account.delete('/me/sessions/:id', requireActive, (req, res) => {
  const prefix = String(req.params.id);
  if (prefix.length < 12) throw bad('Bad session id');
  db.prepare(`DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 12) = ?`).run(req.user!.id, prefix);
  res.json({ ok: true });
});

/** Remembers which guided tours a user ticked "Don't show again" on (synced across their devices). */
account.patch('/me/ui', requireActive, (req, res) => {
  const body = parse(z.object({ tourDone: z.string().max(40).optional(), resetTours: z.boolean().optional() }), req.body);
  const ui = JSON.parse(req.user!.ui_state_json || '{}') as { toursDone?: string[] };
  const done = new Set(body.resetTours ? [] : ui.toursDone ?? []);
  if (body.tourDone) done.add(body.tourDone);
  ui.toursDone = [...done].slice(0, 50);
  db.prepare('UPDATE users SET ui_state_json = ? WHERE id = ?').run(JSON.stringify(ui), req.user!.id);
  res.json(meJson(getUser(req.user!.id)));
});
