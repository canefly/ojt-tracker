// Activity log: the audit trail, readable and filterable.
// Super admins see everything; group admins see what touches their group and its members.
// Notes and photos are never included: they're private to their owner, even from admins.
import { Router } from 'express';
import { db } from '../db.js';
import { requireActive, requireSuper } from '../auth.js';
import { idParam } from '../common.js';
import { getGroup, requireAdmin } from './groups.js';

export const activity = Router();

const KINDS: Record<string, string[]> = {
  time: ['day_log', 'bank'],
  members: ['group_member', 'group_invite', 'invite_link'],
  groups: ['group', 'group_event_override'],
  events: ['calendar_event'],
  accounts: ['user', 'password_reset', 'system_settings', 'legal_document'],
};

interface Row {
  id: number; at: string; actor_id: number | null; target_user_id: number | null; entity: string; entity_id: string | null;
  action: string; before_json: string | null; after_json: string | null; reason: string | null; is_correction: number; via: string | null;
  actor_name: string | null; target_name: string | null;
}

const parseJson = (s: string | null) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** Which group an entry is about, if any. */
function groupIdOf(r: Row, before: Record<string, unknown> | null, after: Record<string, unknown> | null): number | null {
  if (r.entity === 'group' && r.entity_id) return Number(r.entity_id);
  if ((r.entity === 'group_member' || r.entity === 'group_event_override') && r.entity_id) return Number(r.entity_id.split(':')[0]);
  const g = after?.groupId ?? before?.group_id ?? before?.groupId;
  if (g != null) return Number(g);
  if (r.entity === 'invite_link' && r.entity_id) {
    const l = db.prepare('SELECT group_id FROM group_invite_links WHERE id = ?').get(Number(r.entity_id)) as { group_id: number } | undefined;
    return l?.group_id ?? null;
  }
  return null;
}

function run(scope: { sql: string; params: unknown[] }, q: Record<string, unknown>) {
  const where: string[] = [`a.entity NOT IN ('note', 'photo')`, scope.sql];
  const params: unknown[] = [...scope.params];
  const kind = String(q.kind ?? '');
  if (KINDS[kind]) { where.push(`a.entity IN (${KINDS[kind].map(() => '?').join(',')})`); params.push(...KINDS[kind]); }
  if (q.user) { const u = Number(q.user); where.push('(a.actor_id = ? OR a.target_user_id = ?)'); params.push(u, u); }
  if (q.date) { where.push(`a.entity = 'day_log' AND a.entity_id LIKE ?`); params.push(`%:${String(q.date).slice(0, 10)}`); }
  // "Changes only": hide people's own routine clock-ins and clock-outs.
  if (q.changesOnly === '1') {
    where.push(`NOT (a.entity = 'day_log' AND a.actor_id = a.target_user_id AND a.reason IS NULL
      AND (a.action = 'create' OR json_extract(a.before_json, '$.realOut') IS NULL))`);
  }
  if (q.before) { where.push('a.id < ?'); params.push(Number(q.before)); }
  const limit = Math.min(Math.max(Number(q.limit ?? 50), 1), 200);
  const rows = db.prepare(`SELECT a.*, u.display_name AS actor_name, t.display_name AS target_name FROM audit_log a
    LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_user_id
    WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT ?`).all(...params, limit + 1) as Row[];

  const groupNames = new Map<number, string | null>();
  const items = rows.slice(0, limit).map((r) => {
    const before = parseJson(r.before_json), after = parseJson(r.after_json);
    const gid = groupIdOf(r, before, after);
    if (gid != null && !groupNames.has(gid)) {
      const g = db.prepare('SELECT name FROM groups WHERE id = ?').get(gid) as { name: string } | undefined;
      groupNames.set(gid, g?.name ?? (before?.name as string | undefined) ?? null);
    }
    return {
      id: r.id, at: r.at, entity: r.entity, entityId: r.entity_id, action: r.action, before, after,
      reason: r.reason, isCorrection: !!r.is_correction, aiApp: r.via,
      actor: r.actor_id ? { id: r.actor_id, name: r.actor_name ?? 'Deleted user' } : null,
      target: r.target_user_id ? { id: r.target_user_id, name: r.target_name ?? 'Deleted user' } : null,
      group: gid != null ? { id: gid, name: groupNames.get(gid) ?? 'Deleted group' } : null,
    };
  });
  return { items, next: rows.length > limit ? items[items.length - 1].id : null };
}

activity.get('/admin/activity', requireActive, requireSuper, (req, res) => {
  res.json(run({ sql: '1 = 1', params: [] }, req.query));
});

activity.get('/groups/:id/activity', requireActive, (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const gid = g.id;
  res.json(run({
    sql: `(
      (a.entity = 'day_log' AND a.target_user_id IN (SELECT user_id FROM group_members WHERE group_id = ?))
      OR (a.entity = 'group' AND a.entity_id = CAST(? AS TEXT))
      OR (a.entity IN ('group_member', 'group_event_override') AND a.entity_id LIKE ? || ':%')
      OR (a.entity IN ('group_invite', 'invite_link', 'calendar_event') AND json_extract(a.after_json, '$.groupId') = ?)
      OR (a.entity = 'calendar_event' AND json_extract(a.before_json, '$.group_id') = ?)
      OR (a.entity = 'invite_link' AND a.entity_id IN (SELECT CAST(id AS TEXT) FROM group_invite_links WHERE group_id = ?))
    )`,
    params: [gid, gid, String(gid), gid, gid, gid],
  }, req.query));
});
