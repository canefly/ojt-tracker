import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { db, UPLOAD_DIR } from '../db.js';
import { requireActive } from '../auth.js';
import { audit, bad, canManage, forbidden, getUser, idParam, notFound, notify, parse, publicUser } from '../common.js';
import type { Status } from '../engine.js';
import { paperOutFor } from '../engine.js';
import { removeUpload, saveImage, upload } from '../images.js';
import { liveLog, recordFor, type LogRow } from '../record.js';
import { estimateFinish } from '../estimate.js';
import { effectiveSettings, getSystem, mainGroupId, rulesFor, type UserRow } from '../settings.js';
import { fromMin, isDate, isTime, nowTimeManila, toMin, todayManila } from '../time.js';

export const logs = Router();
logs.use(requireActive);

const STATUSES = ['onsite', 'absent', 'class_suspension', 'storm_suspension', 'holiday'] as const;
const timeOrNull = z.string().refine(isTime, 'must be HH:MM').nullable().optional();

const logJson = (l: LogRow) => ({
  date: l.date, status: l.status, realIn: l.real_in, realOut: l.real_out,
  originalIn: l.original_in, originalOut: l.original_out, updatedBy: l.updated_by, updatedAt: l.updated_at,
});
const logSnapshot = (l: LogRow | undefined) => l ? { status: l.status, realIn: l.real_in, realOut: l.real_out } : null;

function targetOf(actor: UserRow, rawId: unknown): UserRow {
  const id = rawId === 'me' ? actor.id : idParam(rawId);
  if (!canManage(actor, id)) throw forbidden('Only you and your group admins can see or edit these logs');
  return id === actor.id ? actor : getUser(id);
}

function groupTarget(user: UserRow) {
  const g = mainGroupId(user);
  if (!g) return null;
  return db.prepare('SELECT id, name, target_hours FROM groups WHERE id = ?').get(g) as { id: number; name: string; target_hours: number };
}

/** True when actor is an admin of a group that has "admins can set any time" on and target is in it (actor counts as their own target). */
export function adminAnyTime(actor: UserRow, targetId: number): boolean {
  const rows = db.prepare(`SELECT g.settings_json FROM groups g
    JOIN group_members a ON a.group_id = g.id AND a.user_id = ? AND a.role = 'admin'
    JOIN group_members t ON t.group_id = g.id AND t.user_id = ?`).all(actor.id, targetId) as { settings_json: string }[];
  return rows.some((r) => JSON.parse(r.settings_json).admin_any_time === true);
}

const laterThanNow = (t: string) => toMin(t) > toMin(nowTimeManila()) + 15;

/**
 * Saves a day log, applying the reason rule, audit trail and notifications.
 * opts.via marks bulk actions in the audit trail; opts.notify = false lets bulk actions send one summary instead.
 */
export function saveLog(actor: UserRow, target: UserRow, date: string, next: { status: Status; realIn: string | null; realOut: string | null },
  reason: string | null, opts: { notify?: boolean; via?: string } = {}) {
  const today = todayManila();
  if (next.status === 'onsite' && date > today) throw bad("You can't log onsite time for a future day");
  if (next.status !== 'onsite') { next.realIn = null; next.realOut = null; }
  if (next.realOut && !next.realIn) throw bad('Add an IN time before the OUT time');
  if (next.realIn && next.realOut && toMin(next.realOut) <= toMin(next.realIn)) throw bad('OUT has to be after IN');
  const ahead = date === today && !!next.realOut && laterThanNow(next.realOut);
  if (ahead && !adminAnyTime(actor, target.id)) throw bad("OUT can't be later than now");

  const prev = liveLog(target.id, date);
  const threshold = getSystem().correction_threshold_minutes;
  const why: string[] = [];
  if (prev) {
    if (prev.status !== next.status && date < today) why.push('changing the status of a past day');
    // Only a time that is actually changing in this save needs a reason; an IN that was already moved (with its reason) stays as is.
    const far = (orig: string | null, cur: string | null, val: string | null) =>
      val !== cur && orig && val && Math.abs(toMin(orig) - toMin(val)) >= threshold;
    if (far(prev.original_in, prev.real_in, next.realIn)) why.push(`moving IN ${threshold}+ minutes from the first saved ${prev.original_in}`);
    if (far(prev.original_out, prev.real_out, next.realOut)) why.push(`moving OUT ${threshold}+ minutes from the first saved ${prev.original_out}`);
    if (prev.original_in && !next.realIn && prev.status === next.status) why.push('removing the IN time');
  }
  if (why.length && !reason?.trim()) throw bad(`A reason is needed for ${why.join(' and ')}`, 'reason_required');
  const isCorrection = !!prev && why.length === 0;

  const entityId = `${target.id}:${date}`;
  const save = db.transaction(() => {
    if (prev) {
      db.prepare(`UPDATE day_logs SET status = ?, real_in = ?, real_out = ?, original_in = COALESCE(original_in, ?),
                  original_out = COALESCE(original_out, ?), updated_by = ?, updated_at = ? WHERE id = ?`)
        .run(next.status, next.realIn, next.realOut, next.realIn, next.realOut, actor.id, new Date().toISOString(), prev.id);
    } else {
      db.prepare(`INSERT INTO day_logs (user_id, date, status, real_in, real_out, original_in, original_out, created_by, updated_by)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(target.id, date, next.status, next.realIn, next.realOut, next.realIn, next.realOut, actor.id, actor.id);
    }
    audit({ actorId: actor.id, targetUserId: target.id, entity: 'day_log', entityId, action: prev ? 'update' : 'create',
      before: logSnapshot(prev), after: { ...next, ...(opts.via ? { via: opts.via } : {}), ...(ahead ? { ahead: true } : {}) }, reason: reason?.trim() || null, isCorrection });
    if (actor.id !== target.id && opts.notify !== false) notify(target.id, 'log_edited', { by: publicUser(actor), date, before: logSnapshot(prev), after: next, reason });
  });
  save();
  return liveLog(target.id, date)!;
}

function dashboard(user: UserRow) {
  const today = todayManila();
  const rec = recordFor(user, today);
  const s = effectiveSettings(user);
  const rules = rulesFor(user);
  const todayLog = rec.logs.find((l) => l.date === today);
  const group = groupTarget(user);
  const targetMin = group ? Math.round(group.target_hours * 60) : null;
  const suggestedPaperOut = todayLog?.real_in
    ? fromMin(paperOutFor(rules, toMin(todayLog.real_in), rules.paperCapMin, rules.paperCapMin + rules.lunchMin > rules.lunchThresholdMin))
    : null;
  return {
    today, now: nowTimeManila(), anyTime: adminAnyTime(user, user.id),
    todayLog: todayLog ? logJson(todayLog) : null,
    todayPaper: rec.days[today] ?? null,
    todayEvents: rec.events.filter((e) => e.date === today),
    suggestions: { realIn: s.usual_in, realOut: s.usual_out, paperOut: suggestedPaperOut },
    completedMin: rec.completedMin, bankedMin: rec.bankedMin, unplacedMin: rec.unplacedMin, bank: rec.bank,
    group: group ? { id: group.id, name: group.name, targetMin } : null,
    remainingMin: targetMin == null ? null : Math.max(0, targetMin - rec.completedMin),
    finish: targetMin == null ? null : estimateFinish(rules, rec.logs, rec.events, targetMin - rec.completedMin, today),
    forgotOut: rec.logs.filter((l) => l.status === 'onsite' && l.real_in && !l.real_out && l.date < today).map((l) => l.date),
    nextSpill: Object.values(rec.days).filter((d) => d.kind === 'spill' && d.projected).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null,
    pendingInvites: (db.prepare("SELECT COUNT(*) AS n FROM group_invites WHERE user_id = ? AND status = 'pending'").get(user.id) as { n: number }).n,
    unreadNotifications: (db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read_at IS NULL').get(user.id) as { n: number }).n,
  };
}

logs.get('/dashboard', (req, res) => {
  res.json(dashboard(req.user!));
});

logs.get('/record/:userId', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const rec = recordFor(target);
  const isSelf = target.id === actor.id;
  const group = groupTarget(target);
  const extras: Record<string, { note: boolean; photos: number }> = {};
  if (isSelf) {
    for (const n of db.prepare("SELECT date FROM notes WHERE user_id = ? AND body != ''").all(target.id) as { date: string }[]) {
      extras[n.date] = { note: true, photos: 0 };
    }
    for (const p of db.prepare('SELECT date, COUNT(*) AS n FROM photos WHERE user_id = ? AND deleted_at IS NULL GROUP BY date').all(target.id) as { date: string; n: number }[]) {
      (extras[p.date] ??= { note: false, photos: 0 }).photos = p.n;
    }
  }
  res.json({
    user: publicUser(target), isSelf, today: todayManila(),
    settings: effectiveSettings(target),
    days: rec.days, logs: Object.fromEntries(rec.logs.map((l) => [l.date, logJson(l)])),
    events: rec.events, extras,
    completedMin: rec.completedMin, bankedMin: rec.bankedMin, unplacedMin: rec.unplacedMin, bank: rec.bank,
    group: group ? { id: group.id, name: group.name, targetMin: Math.round(group.target_hours * 60) } : null,
  });
});

logs.put('/logs/:userId/:date', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const date = String(req.params.date);
  if (!isDate(date)) throw bad('Bad date');
  const body = parse(z.object({ status: z.enum(STATUSES), realIn: timeOrNull, realOut: timeOrNull, reason: z.string().max(500).nullable().optional() }), req.body);
  const l = saveLog(actor, target, date, { status: body.status, realIn: body.realIn ?? null, realOut: body.realOut ?? null }, body.reason ?? null);
  res.json(logJson(l));
});

logs.delete('/logs/:userId/:date', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const date = String(req.params.date);
  const reason = parse(z.object({ reason: z.string().trim().min(1, 'A reason is needed to delete a log').max(500) }), req.body).reason;
  const prev = liveLog(target.id, date);
  if (!prev) throw notFound('Nothing logged that day');
  db.transaction(() => {
    db.prepare('UPDATE day_logs SET deleted_at = ?, updated_by = ? WHERE id = ?').run(new Date().toISOString(), actor.id, prev.id);
    audit({ actorId: actor.id, targetUserId: target.id, entity: 'day_log', entityId: `${target.id}:${date}`, action: 'delete', before: logSnapshot(prev), reason });
    if (actor.id !== target.id) notify(target.id, 'log_edited', { by: publicUser(actor), date, before: logSnapshot(prev), after: null, reason });
  })();
  res.json({ ok: true });
});

logs.get('/logs/:userId/:date/history', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const rows = db.prepare(`SELECT a.*, u.username, u.display_name, u.avatar_path FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.target_user_id = ? AND a.entity = 'day_log' AND a.entity_id = ? ORDER BY a.id DESC`).all(target.id, `${target.id}:${req.params.date}`) as
    { id: number; at: string; actor_id: number; action: string; before_json: string | null; after_json: string | null; reason: string | null; is_correction: number; username: string; display_name: string; avatar_path: string | null }[];
  res.json(rows.map((r) => ({
    id: r.id, at: r.at, action: r.action, reason: r.reason, isCorrection: !!r.is_correction, aiApp: (r as { via?: string | null }).via ?? null,
    before: r.before_json && JSON.parse(r.before_json), after: r.after_json && JSON.parse(r.after_json),
    by: r.username ? publicUser({ id: r.actor_id, username: r.username, display_name: r.display_name, avatar_path: r.avatar_path }) : null,
  })));
});

// ---- Clock IN / OUT (self, today) ----

logs.post('/clock/in', (req, res) => {
  const u = req.user!;
  const time = parse(z.object({ time: timeOrNull }), req.body ?? {}).time ?? nowTimeManila();
  const today = todayManila();
  const prev = liveLog(u.id, today);
  if (prev?.real_in) throw bad(`You already clocked in at ${prev.real_in}`);
  if (prev && prev.status !== 'onsite') throw bad(`Today is marked as ${prev.status.replace('_', ' ')}. Change it on the calendar first.`);
  if (laterThanNow(time) && !adminAnyTime(u, u.id)) throw bad("IN can't be later than now");
  saveLog(u, u, today, { status: 'onsite', realIn: time, realOut: null }, null);
  res.json(dashboard(u));
});

logs.post('/clock/out', (req, res) => {
  const u = req.user!;
  const time = parse(z.object({ time: timeOrNull }), req.body ?? {}).time ?? nowTimeManila();
  const today = todayManila();
  const prev = liveLog(u.id, today);
  if (!prev?.real_in) throw bad("You haven't clocked in today");
  if (prev.real_out) throw bad(`You already clocked out at ${prev.real_out}. Edit it on the calendar if it's wrong.`);
  saveLog(u, u, today, { status: 'onsite', realIn: prev.real_in, realOut: time }, null);
  res.json(dashboard(u));
});

logs.post('/status/today', (req, res) => {
  const u = req.user!;
  const status = parse(z.object({ status: z.enum(STATUSES) }), req.body).status;
  const prev = liveLog(u.id, todayManila());
  if (prev?.real_in && status !== 'onsite') throw bad('You already clocked in today. Change it from the calendar if needed.');
  saveLog(u, u, todayManila(), { status, realIn: prev?.real_in ?? null, realOut: prev?.real_out ?? null }, null);
  res.json(dashboard(u));
});

// ---- Notes and photos (private to the owner) ----

function photoJson(p: { id: number; width: number; height: number }) {
  return { id: p.id, url: `/api/photos/${p.id}`, width: p.width, height: p.height };
}

logs.get('/me/days/:date', (req, res) => {
  const u = req.user!;
  const date = String(req.params.date);
  const note = db.prepare('SELECT body, updated_at FROM notes WHERE user_id = ? AND date = ?').get(u.id, date) as { body: string } | undefined;
  const photos = db.prepare('SELECT id, width, height FROM photos WHERE user_id = ? AND date = ? AND deleted_at IS NULL ORDER BY id').all(u.id, date) as { id: number; width: number; height: number }[];
  res.json({ note: note?.body ?? '', photos: photos.map(photoJson) });
});

logs.put('/me/days/:date/note', (req, res) => {
  const u = req.user!;
  const date = String(req.params.date);
  if (!isDate(date)) throw bad('Bad date');
  const body = parse(z.object({ body: z.string().max(5000) }), req.body).body;
  const prev = db.prepare('SELECT body FROM notes WHERE user_id = ? AND date = ?').get(u.id, date) as { body: string } | undefined;
  if ((prev?.body ?? '') === body) return res.json({ ok: true });
  db.prepare(`INSERT INTO notes (user_id, date, body, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT(user_id, date) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`).run(u.id, date, body, new Date().toISOString());
  audit({ actorId: u.id, targetUserId: u.id, entity: 'note', entityId: `${u.id}:${date}`, action: prev ? 'update' : 'create', before: prev?.body ?? null, after: body });
  res.json({ ok: true });
});

logs.post('/me/days/:date/photos', (req, res, next) => upload(getSystem().max_photo_mb).single('file')(req, res, next), async (req, res) => {
  const u = req.user!;
  const date = String(req.params.date);
  if (!isDate(date)) throw bad('Bad date');
  const max = getSystem().max_photos_per_day;
  const n = (db.prepare('SELECT COUNT(*) AS n FROM photos WHERE user_id = ? AND date = ? AND deleted_at IS NULL').get(u.id, date) as { n: number }).n;
  if (n >= max) throw bad(`Max ${max} photos per day`);
  const img = await saveImage(req.file?.buffer, `photos/${u.id}/${date}`, 1920);
  const r = db.prepare('INSERT INTO photos (user_id, date, path, width, height, bytes) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, date, img.rel, img.width, img.height, img.bytes);
  audit({ actorId: u.id, targetUserId: u.id, entity: 'photo', entityId: Number(r.lastInsertRowid), action: 'create', after: { date } });
  res.json(photoJson({ id: Number(r.lastInsertRowid), width: img.width, height: img.height }));
});

logs.get('/photos/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM photos WHERE id = ? AND deleted_at IS NULL').get(idParam(req.params.id)) as { user_id: number; path: string } | undefined;
  if (!p || p.user_id !== req.user!.id) throw notFound();
  const abs = path.join(UPLOAD_DIR, p.path);
  if (!fs.existsSync(abs)) throw notFound();
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.type('image/webp').sendFile(abs);
});

logs.delete('/photos/:id', (req, res) => {
  const id = idParam(req.params.id);
  const p = db.prepare('SELECT * FROM photos WHERE id = ? AND deleted_at IS NULL').get(id) as { user_id: number; path: string; date: string } | undefined;
  if (!p || p.user_id !== req.user!.id) throw notFound();
  db.prepare('UPDATE photos SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), id);
  audit({ actorId: p.user_id, targetUserId: p.user_id, entity: 'photo', entityId: id, action: 'delete', before: { date: p.date } });
  removeUpload(p.path);
  res.json({ ok: true });
});
