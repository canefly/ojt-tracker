import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireActive } from '../auth.js';
import {
  audit, avatarUrl, bad, forbidden, getUser, groupRole, idParam, notFound, notify, parse, publicUser,
} from '../common.js';
import { removeUpload, saveImage, upload } from '../images.js';
import { recordFor } from '../record.js';
import { getSystem, groupRulesSchema, type UserRow } from '../settings.js';
import { addDays, isDate, todayManila } from '../time.js';

export const groups = Router();
groups.use(requireActive);

export interface GroupRow { id: number; name: string; avatar_path: string | null; target_hours: number; owner_id: number; settings_json: string; created_at: string }

export function getGroup(id: number): GroupRow {
  const g = db.prepare('SELECT * FROM groups WHERE id = ?').get(id) as GroupRow | undefined;
  if (!g) throw notFound('Group not found');
  return g;
}

function requireMember(u: UserRow, g: GroupRow) {
  const role = groupRole(g.id, u.id);
  if (!role && !u.is_super_admin) throw forbidden("You're not in this group");
  return role;
}

export function requireAdmin(u: UserRow, g: GroupRow) {
  if (u.is_super_admin) return;
  if (groupRole(g.id, u.id) !== 'admin') throw forbidden('Group admins only');
}

const groupJson = (g: GroupRow) => ({
  id: g.id, name: g.name, avatarUrl: avatarUrl(g.avatar_path), targetMin: Math.round(g.target_hours * 60),
  ownerId: g.owner_id, settings: JSON.parse(g.settings_json), createdAt: g.created_at,
});

const eventType = z.enum(['holiday', 'special_non_working', 'class_suspension', 'storm_suspension']);
const eventBody = z.object({
  date: z.string().refine(isDate, 'must be a date'),
  endDate: z.string().refine(isDate, 'must be a date').nullable().optional(),
  type: eventType,
  name: z.string().trim().min(1).max(100),
});

function createEvents(actor: UserRow, scope: 'global' | 'group', groupId: number | null, body: z.infer<typeof eventBody>) {
  const end = body.endDate ?? body.date;
  if (end < body.date) throw bad('End date is before start date');
  if (addDays(body.date, 31) < end) throw bad('Max 31 days at once');
  const ids: number[] = [];
  db.transaction(() => {
    for (let d = body.date; d <= end; d = addDays(d, 1)) {
      const r = db.prepare(`INSERT INTO calendar_events (date, type, name, scope, group_id, source, created_by) VALUES (?, ?, ?, ?, ?, 'manual', ?)`)
        .run(d, body.type, body.name, scope, groupId, actor.id);
      ids.push(Number(r.lastInsertRowid));
      audit({ actorId: actor.id, targetUserId: null, entity: 'calendar_event', entityId: Number(r.lastInsertRowid), action: 'create', after: { date: d, type: body.type, name: body.name, scope, groupId } });
    }
  })();
  return ids;
}

// ---- Groups ----

groups.get('/groups', (req, res) => {
  const rows = db.prepare(`SELECT g.*, m.role, (SELECT COUNT(*) FROM group_members WHERE group_id = g.id) AS member_count
    FROM groups g JOIN group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.name`).all(req.user!.id) as (GroupRow & { role: string; member_count: number })[];
  res.json(rows.map((g) => ({ ...groupJson(g), myRole: g.role, memberCount: g.member_count })));
});

groups.post('/groups', (req, res) => {
  const u = req.user!;
  const body = parse(z.object({ name: z.string().trim().min(1).max(60), targetHours: z.number().min(1).max(5000).optional() }), req.body);
  const sys = getSystem();
  const settings = { paper_cap_hours: sys.paper_cap_hours, lunch_minutes: sys.lunch_minutes, lunch_threshold_hours: sys.lunch_threshold_hours, lunch_start: sys.lunch_start };
  const id = db.transaction(() => {
    const r = db.prepare('INSERT INTO groups (name, target_hours, owner_id, settings_json) VALUES (?, ?, ?, ?)')
      .run(body.name, body.targetHours ?? sys.default_target_hours, u.id, JSON.stringify(settings));
    const gid = Number(r.lastInsertRowid);
    db.prepare("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'admin')").run(gid, u.id);
    if (!u.main_group_id) db.prepare('UPDATE users SET main_group_id = ? WHERE id = ?').run(gid, u.id);
    audit({ actorId: u.id, targetUserId: null, entity: 'group', entityId: gid, action: 'create', after: { name: body.name, targetHours: body.targetHours ?? sys.default_target_hours } });
    return gid;
  })();
  res.json(groupJson(getGroup(id)));
});

groups.get('/groups/:id', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  const myRole = requireMember(u, g);
  const isAdmin = myRole === 'admin' || !!u.is_super_admin;
  const today = todayManila();
  const targetMin = Math.round(g.target_hours * 60);
  const members = (db.prepare(`SELECT u.*, m.role, m.joined_at FROM group_members m JOIN users u ON u.id = m.user_id
    WHERE m.group_id = ? AND u.disabled_at IS NULL`).all(g.id) as (UserRow & { role: string; joined_at: string })[]).map((m) => {
    const rec = recordFor(m, today);
    const t = rec.logs.find((l) => l.date === today);
    const todayState = !t ? null : t.status !== 'onsite' ? t.status : t.real_out ? 'done' : t.real_in ? 'in' : null;
    return {
      ...publicUser(m), role: m.role, isOwner: m.id === g.owner_id, joinedAt: m.joined_at,
      completedMin: rec.completedMin, remainingMin: Math.max(0, targetMin - rec.completedMin),
      today: todayState, todayIn: t?.real_in ?? null, todayOut: t?.real_out ?? null,
    };
  }).sort((a, b) => b.completedMin - a.completedMin || a.displayName.localeCompare(b.displayName));

  const invites = isAdmin ? db.prepare(`SELECT i.id, i.created_at, u.id AS uid, u.username, u.display_name, u.avatar_path FROM group_invites i
    JOIN users u ON u.id = i.user_id WHERE i.group_id = ? AND i.status = 'pending'`).all(g.id).map((r) => {
    const x = r as { id: number; created_at: string; uid: number; username: string; display_name: string; avatar_path: string | null };
    return { id: x.id, createdAt: x.created_at, user: publicUser({ id: x.uid, username: x.username, display_name: x.display_name, avatar_path: x.avatar_path }) };
  }) : [];

  const events = db.prepare(`SELECT e.*, COALESCE(o.disabled, 0) AS disabled FROM calendar_events e
    LEFT JOIN group_event_overrides o ON o.event_id = e.id AND o.group_id = ?
    WHERE e.deleted_at IS NULL AND e.date >= ? AND (e.scope = 'global' OR e.group_id = ?) ORDER BY e.date LIMIT 200`)
    .all(g.id, addDays(today, -30), g.id);

  res.json({ ...groupJson(g), myRole, isAdmin, members, invites, events });
});

groups.patch('/groups/:id', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(u, g);
  const body = parse(z.object({
    name: z.string().trim().min(1).max(60).optional(),
    targetHours: z.number().min(1).max(5000).optional(),
    settings: groupRulesSchema.optional(),
  }), req.body);
  const settings = { ...JSON.parse(g.settings_json), ...(body.settings ?? {}) };
  db.prepare('UPDATE groups SET name = ?, target_hours = ?, settings_json = ? WHERE id = ?')
    .run(body.name ?? g.name, body.targetHours ?? g.target_hours, JSON.stringify(settings), g.id);
  audit({ actorId: u.id, targetUserId: null, entity: 'group', entityId: g.id, action: 'update',
    before: { name: g.name, targetHours: g.target_hours, settings: JSON.parse(g.settings_json) },
    after: { name: body.name ?? g.name, targetHours: body.targetHours ?? g.target_hours, settings } });
  res.json(groupJson(getGroup(g.id)));
});

groups.post('/groups/:id/avatar', (req, res, next) => upload(getSystem().max_photo_mb).single('file')(req, res, next), async (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const img = await saveImage(req.file?.buffer, 'avatars', 400, true);
  db.prepare('UPDATE groups SET avatar_path = ? WHERE id = ?').run(img.rel, g.id);
  removeUpload(g.avatar_path);
  res.json(groupJson(getGroup(g.id)));
});

groups.delete('/groups/:id/avatar', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  removeUpload(g.avatar_path);
  db.prepare('UPDATE groups SET avatar_path = NULL WHERE id = ?').run(g.id);
  res.json(groupJson(getGroup(g.id)));
});

groups.delete('/groups/:id', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  if (g.owner_id !== u.id && !u.is_super_admin) throw forbidden('Only the owner can delete the group');
  db.transaction(() => {
    db.prepare('UPDATE users SET main_group_id = NULL WHERE main_group_id = ?').run(g.id);
    db.prepare('DELETE FROM groups WHERE id = ?').run(g.id);
    audit({ actorId: u.id, targetUserId: null, entity: 'group', entityId: g.id, action: 'delete', before: groupJson(g) });
  })();
  res.json({ ok: true });
});

groups.post('/groups/:id/owner', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  if (g.owner_id !== u.id && !u.is_super_admin) throw forbidden('Only the owner can hand over the group');
  const userId = parse(z.object({ userId: z.number().int() }), req.body).userId;
  if (!groupRole(g.id, userId)) throw bad('They need to be a member first');
  db.transaction(() => {
    db.prepare('UPDATE groups SET owner_id = ? WHERE id = ?').run(userId, g.id);
    db.prepare("UPDATE group_members SET role = 'admin' WHERE group_id = ? AND user_id = ?").run(g.id, userId);
    audit({ actorId: u.id, targetUserId: userId, entity: 'group', entityId: g.id, action: 'update', before: { ownerId: g.owner_id }, after: { ownerId: userId } });
  })();
  notify(userId, 'group_owner', { group: { id: g.id, name: g.name }, by: publicUser(u) });
  res.json({ ok: true });
});

// ---- Members ----

groups.patch('/groups/:id/members/:userId', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(u, g);
  const userId = idParam(req.params.userId);
  const role = parse(z.object({ role: z.enum(['member', 'admin']) }), req.body).role;
  const prev = groupRole(g.id, userId);
  if (!prev) throw notFound('Not a member');
  if (userId === g.owner_id && role !== 'admin' && !u.is_super_admin) throw forbidden("The owner can't be demoted");
  db.prepare('UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?').run(role, g.id, userId);
  audit({ actorId: u.id, targetUserId: userId, entity: 'group_member', entityId: `${g.id}:${userId}`, action: 'update', before: { role: prev }, after: { role } });
  if (prev !== role) notify(userId, 'role_changed', { group: { id: g.id, name: g.name }, role, by: publicUser(u) });
  res.json({ ok: true });
});

groups.delete('/groups/:id/members/:userId', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  const userId = idParam(req.params.userId);
  if (userId !== u.id) requireAdmin(u, g);
  if (userId === g.owner_id && !u.is_super_admin) throw forbidden('The owner has to hand the group to someone else first');
  const prev = groupRole(g.id, userId);
  if (!prev) throw notFound('Not a member');
  db.transaction(() => {
    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(g.id, userId);
    db.prepare('UPDATE users SET main_group_id = NULL WHERE id = ? AND main_group_id = ?').run(userId, g.id);
    audit({ actorId: u.id, targetUserId: userId, entity: 'group_member', entityId: `${g.id}:${userId}`, action: 'delete', before: { role: prev } });
  })();
  if (userId !== u.id) notify(userId, 'removed_from_group', { group: { id: g.id, name: g.name }, by: publicUser(u) });
  res.json({ ok: true });
});

// ---- Invites ----

groups.post('/groups/:id/invites', (req, res) => {
  const u = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(u, g);
  const userId = parse(z.object({ userId: z.number().int() }), req.body).userId;
  const target = getUser(userId);
  if (target.disabled_at) throw bad('That account is disabled');
  if (groupRole(g.id, userId)) throw bad(`${target.display_name} is already in the group`);
  if (db.prepare("SELECT 1 FROM group_invites WHERE group_id = ? AND user_id = ? AND status = 'pending'").get(g.id, userId)) throw bad('Already invited');
  const r = db.prepare('INSERT INTO group_invites (group_id, user_id, invited_by) VALUES (?, ?, ?)').run(g.id, userId, u.id);
  audit({ actorId: u.id, targetUserId: userId, entity: 'group_invite', entityId: Number(r.lastInsertRowid), action: 'create', after: { groupId: g.id } });
  notify(userId, 'invite', { inviteId: Number(r.lastInsertRowid), group: { id: g.id, name: g.name }, by: publicUser(u) });
  res.json({ ok: true });
});

groups.delete('/groups/:id/invites/:inviteId', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  db.prepare("UPDATE group_invites SET status = 'cancelled', answered_at = ? WHERE id = ? AND group_id = ? AND status = 'pending'")
    .run(new Date().toISOString(), idParam(req.params.inviteId), g.id);
  res.json({ ok: true });
});

groups.get('/invites', (req, res) => {
  const rows = db.prepare(`SELECT i.id, i.created_at, g.id AS gid, g.name, g.avatar_path AS gav, g.target_hours,
      u.id AS uid, u.username, u.display_name, u.avatar_path FROM group_invites i
    JOIN groups g ON g.id = i.group_id JOIN users u ON u.id = i.invited_by
    WHERE i.user_id = ? AND i.status = 'pending' ORDER BY i.id DESC`).all(req.user!.id) as
    { id: number; created_at: string; gid: number; name: string; gav: string | null; target_hours: number; uid: number; username: string; display_name: string; avatar_path: string | null }[];
  res.json(rows.map((r) => ({
    id: r.id, createdAt: r.created_at,
    group: { id: r.gid, name: r.name, avatarUrl: avatarUrl(r.gav), targetMin: Math.round(r.target_hours * 60) },
    by: publicUser({ id: r.uid, username: r.username, display_name: r.display_name, avatar_path: r.avatar_path }),
  })));
});

groups.post('/invites/:id/:answer', (req, res) => {
  const u = req.user!;
  const answer = req.params.answer;
  if (answer !== 'accept' && answer !== 'decline') throw notFound();
  const inv = db.prepare("SELECT * FROM group_invites WHERE id = ? AND user_id = ? AND status = 'pending'").get(idParam(req.params.id), u.id) as { id: number; group_id: number; invited_by: number } | undefined;
  if (!inv) throw notFound('Invite not found');
  db.transaction(() => {
    db.prepare('UPDATE group_invites SET status = ?, answered_at = ? WHERE id = ?').run(answer === 'accept' ? 'accepted' : 'declined', new Date().toISOString(), inv.id);
    if (answer === 'accept') {
      db.prepare("INSERT OR IGNORE INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')").run(inv.group_id, u.id);
      if (!u.main_group_id) db.prepare('UPDATE users SET main_group_id = ? WHERE id = ?').run(inv.group_id, u.id);
      audit({ actorId: u.id, targetUserId: u.id, entity: 'group_member', entityId: `${inv.group_id}:${u.id}`, action: 'create', after: { role: 'member' } });
    }
  })();
  const g = getGroup(inv.group_id);
  notify(inv.invited_by, answer === 'accept' ? 'invite_accepted' : 'invite_declined', { group: { id: g.id, name: g.name }, by: publicUser(u) });
  res.json({ ok: true });
});

// ---- Calendar events ----

groups.post('/groups/:id/events', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  res.json({ ids: createEvents(req.user!, 'group', g.id, parse(eventBody, req.body)) });
});

groups.post('/groups/:id/events/:eventId/toggle', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const eventId = idParam(req.params.eventId);
  const disabled = parse(z.object({ disabled: z.boolean() }), req.body).disabled;
  const e = db.prepare("SELECT * FROM calendar_events WHERE id = ? AND scope = 'global'").get(eventId);
  if (!e) throw notFound('Only shared holidays can be switched off for a group');
  db.prepare(`INSERT INTO group_event_overrides (group_id, event_id, disabled) VALUES (?, ?, ?)
              ON CONFLICT(group_id, event_id) DO UPDATE SET disabled = excluded.disabled`).run(g.id, eventId, disabled ? 1 : 0);
  audit({ actorId: req.user!.id, targetUserId: null, entity: 'group_event_override', entityId: `${g.id}:${eventId}`, action: 'update', after: { disabled } });
  res.json({ ok: true });
});

groups.post('/events/global', (req, res) => {
  if (!req.user!.is_super_admin) throw forbidden('Super admin only');
  res.json({ ids: createEvents(req.user!, 'global', null, parse(eventBody, req.body)) });
});

groups.delete('/events/:id', (req, res) => {
  const u = req.user!;
  const e = db.prepare('SELECT * FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(idParam(req.params.id)) as { id: number; scope: string; group_id: number | null; date: string; name: string } | undefined;
  if (!e) throw notFound();
  if (e.scope === 'global' ? !u.is_super_admin : !(u.is_super_admin || groupRole(e.group_id!, u.id) === 'admin')) throw forbidden();
  db.prepare('UPDATE calendar_events SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), e.id);
  audit({ actorId: u.id, targetUserId: null, entity: 'calendar_event', entityId: e.id, action: 'delete', before: e });
  res.json({ ok: true });
});

// ---- People ----

groups.get('/users/search', (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 1) return res.json([]);
  const like = `%${q.replace(/[%_]/g, (c) => '\\' + c)}%`;
  const rows = db.prepare(`SELECT id, username, display_name, avatar_path FROM users
    WHERE disabled_at IS NULL AND (display_name LIKE ? ESCAPE '\\' OR username LIKE ? ESCAPE '\\') ORDER BY display_name LIMIT 20`).all(like, like) as UserRow[];
  res.json(rows.map(publicUser));
});

groups.get('/users/:id', (req, res) => {
  const u = req.user!;
  const target = getUser(idParam(req.params.id));
  if (target.disabled_at) throw notFound('User not found');
  const shared = db.prepare(`SELECT g.id, g.name, a.role AS my_role FROM groups g
    JOIN group_members a ON a.group_id = g.id AND a.user_id = ?
    JOIN group_members t ON t.group_id = g.id AND t.user_id = ?`).all(u.id, target.id) as { id: number; name: string; my_role: string }[];
  const adminGroups = db.prepare(`SELECT g.id, g.name FROM groups g JOIN group_members m ON m.group_id = g.id
    WHERE m.user_id = ? AND m.role = 'admin' AND g.id NOT IN (SELECT group_id FROM group_members WHERE user_id = ?)`).all(u.id, target.id);
  const canManage = u.id === target.id || !!u.is_super_admin || shared.some((s) => s.my_role === 'admin');
  res.json({ ...publicUser(target), sharedGroups: shared.map((s) => ({ id: s.id, name: s.name })), canManage, canInviteTo: adminGroups });
});

// ---- Notifications ----

groups.get('/notifications', (req, res) => {
  const rows = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user!.id) as { id: number; type: string; payload_json: string; created_at: string; read_at: string | null }[];
  res.json(rows.map((r) => ({ id: r.id, type: r.type, payload: JSON.parse(r.payload_json), createdAt: r.created_at, read: !!r.read_at })));
});

groups.post('/notifications/read', (req, res) => {
  db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(new Date().toISOString(), req.user!.id);
  res.json({ ok: true });
});
