// Group admin checks: who hasn't logged, when members are likely to finish, and reminders.
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireActive } from '../auth.js';
import { bad, idParam, notify, parse, publicUser } from '../common.js';
import { estimateFinish, usualWeekdays } from '../estimate.js';
import { eventsForUser, recordFor } from '../record.js';
import { rulesFor, type UserRow } from '../settings.js';
import { addDays, isDate, todayManila, weekday } from '../time.js';
import { getGroup, requireAdmin } from './groups.js';

export const checks = Router();
checks.use(['/groups/:id/missing', '/groups/:id/estimates', '/groups/:id/reminders'], requireActive);

const membersOf = (groupId: number) => db.prepare(`SELECT u.* FROM users u JOIN group_members m ON m.user_id = u.id
  WHERE m.group_id = ? AND u.disabled_at IS NULL ORDER BY u.display_name`).all(groupId) as UserRow[];

/**
 * Days with nothing logged, and past days with no OUT. Only the weekdays a person usually goes in are expected
 * (their last 4 weeks, or Mon-Fri with no logs), because their other weekdays receive spilled hours.
 */
checks.get('/groups/:id/missing', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const today = todayManila();
  const q = parse(z.object({
    from: z.string().refine(isDate, 'must be a date').default(addDays(today, -6)),
    to: z.string().refine(isDate, 'must be a date').default(today),
  }), req.query);
  if (q.from > q.to) throw bad('The start date is after the end date');
  if (addDays(q.from, 30) < q.to) throw bad('Max 31 days at once');
  const to = q.to > today ? today : q.to;

  const people = membersOf(g.id).map((u) => {
    const { logs } = recordFor(u, today);
    const byDate = new Map(logs.map((l) => [l.date, l]));
    const off = new Set(eventsForUser(u, q.from, to).map((e) => e.date));
    const expected = usualWeekdays(logs, today).days;
    const notLogged: string[] = [], noOut: string[] = [];
    for (let d = q.from; d <= to; d = addDays(d, 1)) {
      const l = byDate.get(d);
      if (l?.status === 'onsite' && l.real_in && !l.real_out && d < today) noOut.push(d);
      if (l || off.has(d) || !expected.includes(weekday(d)) || (u.ojt_start_date && d < u.ojt_start_date)) continue;
      notLogged.push(d);
    }
    return { ...publicUser(u), expectedWeekdays: expected, notLogged, noOut };
  });
  res.json({ from: q.from, to, people: people.filter((p) => p.notLogged.length || p.noOut.length) });
});

checks.get('/groups/:id/estimates', (req, res) => {
  const g = getGroup(idParam(req.params.id));
  requireAdmin(req.user!, g);
  const today = todayManila();
  const targetMin = Math.round(g.target_hours * 60);
  res.json(membersOf(g.id).map((u) => {
    const rec = recordFor(u, today);
    const finish = estimateFinish(rulesFor(u), rec.logs, rec.events, targetMin - rec.completedMin, today);
    return {
      ...publicUser(u), completedHours: rec.completedMin / 60, targetHours: g.target_hours, done: rec.completedMin >= targetMin,
      estimatedFinish: finish?.date ?? null, workDaysLeft: finish?.workDays ?? null, afterOjtEnd: finish?.afterEnd ?? false,
    };
  }));
});

checks.post('/groups/:id/reminders', (req, res) => {
  const actor = req.user!;
  const g = getGroup(idParam(req.params.id));
  requireAdmin(actor, g);
  const b = parse(z.object({ userIds: z.array(z.number().int()).min(1).max(200), message: z.string().trim().min(1).max(300) }), req.body);
  const members = membersOf(g.id).filter((u) => b.userIds.includes(u.id));
  if (members.length !== new Set(b.userIds).size) throw bad('Some of those people are not in this group');
  // One reminder per person per group every hour, so a looping assistant can't flood anyone.
  const recent = db.prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'reminder' AND json_extract(payload_json, '$.group.id') = ?
    AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')`);
  const sent: string[] = [], skipped: string[] = [];
  for (const u of members) {
    if (recent.get(u.id, g.id)) { skipped.push(u.display_name); continue; }
    notify(u.id, 'reminder', { by: publicUser(actor), group: { id: g.id, name: g.name }, message: b.message });
    sent.push(u.display_name);
  }
  res.json({ sent, skippedRemindedInTheLastHour: skipped });
});
