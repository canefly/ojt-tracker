// Banked hours: extra that didn't fit the person's morning or afternoon window. They (or a group admin) pick where it goes.
import { Router } from 'express';
import { z } from 'zod';
import { db, nowIso } from '../db.js';
import { requireActive } from '../auth.js';
import { audit, bad, canManage, forbidden, getUser, idParam, notify, parse, publicUser } from '../common.js';
import { placementsFor, recordFor } from '../record.js';
import { rulesFor, type UserRow } from '../settings.js';
import { addDays, isDate, todayManila, weekday } from '../time.js';

export const bank = Router();
bank.use(requireActive);

function targetOf(actor: UserRow, rawId: unknown): UserRow {
  const id = rawId === 'me' ? actor.id : idParam(rawId);
  if (!canManage(actor, id)) throw forbidden('Only you and your group admins can place these hours');
  return id === actor.id ? actor : getUser(id);
}

/** Forget saved picks the engine can no longer use, so their hours don't come back on their own later. */
function dropStale(userId: number, dates: string[]) {
  if (!dates.length) return;
  const del = db.prepare('UPDATE bank_placements SET deleted_at = ? WHERE user_id = ? AND date = ? AND deleted_at IS NULL');
  for (const d of dates) del.run(nowIso(), userId, d);
}

/** Try one placement; returns how many minutes actually fit. */
function tryPlace(target: UserRow, date: string, min: number) {
  const before = recordFor(target);
  const after = recordFor(target, undefined, [{ date, min }]);
  const put = after.bank.placedMin - before.bank.placedMin;
  return { put, before };
}

function whyNot(target: UserRow, date: string): string {
  const rec = recordFor(target);
  const rules = rulesFor(target);
  if (rec.bank.leftMin <= 0) return 'Nothing is banked right now';
  if (rec.bank.since && date <= rec.bank.since) return `Pick a day after ${rec.bank.since}, when these hours were worked`;
  if (rec.logs.some((l) => l.date === date)) return 'That day already has a log';
  if (rec.events.some((e) => e.date === date)) return 'That day is a holiday or suspension';
  if (!rules.spillWeekdays.includes(weekday(date))) return "That weekday isn't one of your extra-hours days (Settings → Hours)";
  if ((rules.ojtStart && date < rules.ojtStart) || (rules.ojtEnd && date > rules.ojtEnd)) return "That day is outside your OJT dates";
  return 'That day is already full for your shift';
}

function tellTarget(actor: UserRow, target: UserRow, payload: Record<string, unknown>) {
  if (actor.id !== target.id) notify(target.id, 'bank_placed', { by: publicUser(actor), ...payload });
}

bank.post('/bank/:userId/place', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const body = parse(z.object({ date: z.string().refine(isDate, 'must be YYYY-MM-DD'), minutes: z.number().int().min(1).max(24 * 60) }), req.body);
  const { put, before } = tryPlace(target, body.date, body.minutes);
  if (put <= 0) throw bad(whyNot(target, body.date));
  db.transaction(() => {
    dropStale(target.id, before.bank.droppedDates);
    db.prepare('INSERT INTO bank_placements (user_id, date, minutes, created_by) VALUES (?, ?, ?, ?)').run(target.id, body.date, put, actor.id);
    audit({ actorId: actor.id, targetUserId: target.id, entity: 'bank', entityId: body.date, action: 'create', after: { date: body.date, min: put, via: 'pick' } });
  })();
  tellTarget(actor, target, { dates: [body.date], min: put });
  res.json({ placedMin: put, bank: recordFor(target).bank });
});

bank.post('/bank/:userId/spread', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const rec = recordFor(target);
  if (rec.bank.leftMin <= 0) throw bad('Nothing is banked right now');
  const rules = rulesFor(target);
  const taken = new Set([...rec.logs.map((l) => l.date), ...rec.events.map((e) => e.date)]);
  const today = todayManila();
  let d = rec.bank.since && addDays(rec.bank.since, 1) > today ? addDays(rec.bank.since, 1) : today;
  const placed: { date: string; min: number }[] = [];
  let left = rec.bank.leftMin;
  for (let i = 0; i < 730 && left > 0; i++, d = addDays(d, 1)) {
    if (rules.ojtEnd && d > rules.ojtEnd) break;
    if (taken.has(d) || !rules.spillWeekdays.includes(weekday(d))) continue;
    const after = recordFor(target, undefined, [...placed, { date: d, min: left }]);
    const put = after.bank.placedMin - rec.bank.placedMin - placed.reduce((a, p) => a + p.min, 0);
    if (put > 0) { placed.push({ date: d, min: put }); left -= put; }
  }
  if (!placed.length) throw bad('No free days left before your OJT end date to put these hours on');
  db.transaction(() => {
    dropStale(target.id, rec.bank.droppedDates);
    const ins = db.prepare('INSERT INTO bank_placements (user_id, date, minutes, created_by) VALUES (?, ?, ?, ?)');
    for (const p of placed) ins.run(target.id, p.date, p.min, actor.id);
    audit({ actorId: actor.id, targetUserId: target.id, entity: 'bank', entityId: placed[0].date, action: 'create', after: { placed, via: 'spread' } });
  })();
  tellTarget(actor, target, { dates: placed.map((p) => p.date), min: rec.bank.leftMin - left });
  res.json({ placed, bank: recordFor(target).bank });
});

bank.delete('/bank/:userId/:date', (req, res) => {
  const actor = req.user!;
  const target = targetOf(actor, req.params.userId);
  const date = String(req.params.date);
  if (!isDate(date)) throw bad('Bad date');
  const had = placementsFor(target.id).filter((p) => p.date === date).reduce((a, p) => a + p.min, 0);
  if (!had) throw bad('No banked hours were placed on that day');
  db.transaction(() => {
    db.prepare('UPDATE bank_placements SET deleted_at = ? WHERE user_id = ? AND date = ? AND deleted_at IS NULL').run(nowIso(), target.id, date);
    audit({ actorId: actor.id, targetUserId: target.id, entity: 'bank', entityId: date, action: 'delete', before: { date, min: had } });
  })();
  res.json({ bank: recordFor(target).bank });
});
