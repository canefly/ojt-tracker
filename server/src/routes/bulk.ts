// Group admin bulk actions: clock several members in/out together, and log past days for several members at once.
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireActive } from '../auth.js';
import { bad, groupRole, idParam, notify, parse, publicUser } from '../common.js';
import type { Status } from '../engine.js';
import { eventsForUser, liveLog } from '../record.js';
import type { UserRow } from '../settings.js';
import { addDays, isDate, isTime, nowTimeManila, toMin, todayManila, weekday } from '../time.js';
import { getGroup, requireAdmin, type GroupRow } from './groups.js';
import { saveLog } from './logs.js';

export const bulk = Router();
bulk.use('/groups/:id/bulk', requireActive);

const STATUSES = ['onsite', 'absent', 'class_suspension', 'storm_suspension', 'holiday'] as const;
const time = z.string().refine(isTime, 'must be HH:MM');

/** Members of the group among the given ids. Anyone not in the group is rejected. */
function membersOf(groupId: number, ids: number[]): UserRow[] {
  const unique = [...new Set(ids)];
  if (!unique.length) throw bad('Pick at least one person');
  const rows = db.prepare(`SELECT u.* FROM users u JOIN group_members m ON m.user_id = u.id
    WHERE m.group_id = ? AND u.disabled_at IS NULL AND u.id IN (${unique.map(() => '?').join(',')})`).all(groupId, ...unique) as UserRow[];
  if (rows.length !== unique.length) throw bad('Some of those people are not in this group');
  return rows;
}

/** The group has "admins can set any time" on and the actor is one of its admins (super admins who aren't group admins don't get it). */
function groupAnyTime(actor: UserRow, g: GroupRow) {
  return JSON.parse(g.settings_json).admin_any_time === true && groupRole(g.id, actor.id) === 'admin';
}

const errMsg = (e: unknown) => (e as Error).message;

bulk.post('/groups/:id/bulk/clock', (req, res) => {
  const actor = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(actor, g);
  const body = parse(z.object({ userIds: z.array(z.number().int()).max(200), action: z.enum(['in', 'out']), time: time.optional() }), req.body);
  const at = body.time ?? nowTimeManila();
  const anyTime = groupAnyTime(actor, g);
  if (!anyTime && toMin(at) > toMin(nowTimeManila()) + 15) throw bad("The time can't be later than now. Turn on \"Admins can set any time\" in group settings to allow it.");
  const today = todayManila();
  const done: { id: number; name: string }[] = [];
  const skipped: { id: number; name: string; why: string }[] = [];

  for (const u of membersOf(g.id, body.userIds)) {
    const prev = liveLog(u.id, today);
    try {
      if (body.action === 'in') {
        if (prev?.real_in) { skipped.push({ id: u.id, name: u.display_name, why: `already in since ${prev.real_in}` }); continue; }
        if (prev && prev.status !== 'onsite') { skipped.push({ id: u.id, name: u.display_name, why: `marked ${prev.status.replace('_', ' ')} today` }); continue; }
        saveLog(actor, u, today, { status: 'onsite', realIn: at, realOut: null }, null, { notify: false, via: 'group_clock' });
      } else {
        if (!prev?.real_in) { skipped.push({ id: u.id, name: u.display_name, why: 'not clocked in today' }); continue; }
        if (prev.real_out) { skipped.push({ id: u.id, name: u.display_name, why: `already out at ${prev.real_out}` }); continue; }
        saveLog(actor, u, today, { status: 'onsite', realIn: prev.real_in, realOut: at }, null, { notify: false, via: 'group_clock' });
      }
      done.push({ id: u.id, name: u.display_name });
      if (u.id !== actor.id) notify(u.id, 'group_clock', { by: publicUser(actor), group: { id: g.id, name: g.name }, action: body.action, time: at, date: today });
    } catch (e) {
      skipped.push({ id: u.id, name: u.display_name, why: errMsg(e) });
    }
  }
  res.json({ done, skipped });
});

const bulkLogBody = z.object({
  userIds: z.array(z.number().int()).max(200),
  from: z.string().refine(isDate, 'must be a date'),
  to: z.string().refine(isDate, 'must be a date'),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one weekday'),
  status: z.enum(STATUSES),
  realIn: time.nullable().optional(),
  realOut: time.nullable().optional(),
  skipHolidays: z.boolean().default(true),
  mode: z.enum(['skip', 'replace']).default('skip'),
  reason: z.string().max(500).nullable().optional(),
  preview: z.boolean().default(false),
});

bulk.post('/groups/:id/bulk/logs', (req, res) => {
  const actor = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(actor, g);
  const b = parse(bulkLogBody, req.body);
  const today = todayManila();
  if (b.from > b.to) throw bad('The start date is after the end date');
  if (b.to > today) throw bad("Bulk logging is for past days. Pick dates up to today.");
  if (addDays(b.from, 92) < b.to) throw bad('Max 93 days at once');
  if (b.status === 'onsite' && (!b.realIn || !b.realOut)) throw bad('Add both IN and OUT times');
  if (b.status === 'onsite' && toMin(b.realOut!) <= toMin(b.realIn!)) throw bad('OUT has to be after IN');
  if (b.mode === 'replace' && !b.reason?.trim()) throw bad('A reason is needed to replace days that are already logged', 'reason_required');

  const members = membersOf(g.id, b.userIds);
  const anyTime = groupAnyTime(actor, g);
  const next = { status: b.status as Status, realIn: b.status === 'onsite' ? b.realIn! : null, realOut: b.status === 'onsite' ? b.realOut! : null };
  const people: { id: number; name: string; created: number; replaced: number; skipped: number }[] = [];
  const problems: { name: string; date: string; why: string }[] = [];

  for (const u of members) {
    const blocked = b.skipHolidays ? new Set(eventsForUser(u, b.from, b.to).map((e) => e.date)) : new Set<string>();
    const row = { id: u.id, name: u.display_name, created: 0, replaced: 0, skipped: 0 };
    for (let d = b.from; d <= b.to; d = addDays(d, 1)) {
      if (!b.weekdays.includes(weekday(d))) continue;
      if (blocked.has(d)) { row.skipped++; continue; }
      const prev = liveLog(u.id, d);
      if (prev && b.mode === 'skip') { row.skipped++; continue; }
      // Today's OUT can't be in the future; skip rather than fail the whole batch.
      if (d === today && next.realOut && !anyTime && toMin(next.realOut) > toMin(nowTimeManila()) + 15) {
        row.skipped++; problems.push({ name: u.display_name, date: d, why: 'OUT is later than now' }); continue;
      }
      if (b.preview) { prev ? row.replaced++ : row.created++; continue; }
      try {
        saveLog(actor, u, d, { ...next }, b.reason?.trim() || null, { notify: false, via: 'group_bulk' });
        prev ? row.replaced++ : row.created++;
      } catch (e) {
        row.skipped++;
        problems.push({ name: u.display_name, date: d, why: errMsg(e) });
      }
    }
    people.push(row);
    if (!b.preview && u.id !== actor.id && row.created + row.replaced > 0) {
      notify(u.id, 'bulk_logged', { by: publicUser(actor), group: { id: g.id, name: g.name }, from: b.from, to: b.to, created: row.created, replaced: row.replaced, status: b.status, reason: b.reason ?? null });
    }
  }
  const total = (k: 'created' | 'replaced' | 'skipped') => people.reduce((s, p) => s + p[k], 0);
  res.json({ preview: b.preview, created: total('created'), replaced: total('replaced'), skipped: total('skipped'), people, problems: problems.slice(0, 50) });
});
