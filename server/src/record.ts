// Glue between the database and the hours engine.
import { db } from './db.js';
import { computeRecord, type LogInput, type Placement, type Status } from './engine.js';
import { mainGroupId, rulesFor, type UserRow } from './settings.js';
import { todayManila } from './time.js';

export interface EventRow {
  id: number; date: string; type: string; name: string; scope: 'global' | 'group'; group_id: number | null; source: string;
}

/** Calendar events that apply to a user: global ones (unless their main group switched them off) and their groups' own. */
export function eventsForUser(user: UserRow, from = '0000-00-00', to = '9999-99-99'): EventRow[] {
  const main = mainGroupId(user);
  return db.prepare(`
    SELECT e.id, e.date, e.type, e.name, e.scope, e.group_id, e.source FROM calendar_events e
    WHERE e.deleted_at IS NULL AND e.date BETWEEN ? AND ? AND (
      (e.scope = 'global' AND NOT EXISTS (
         SELECT 1 FROM group_event_overrides o WHERE o.event_id = e.id AND o.group_id = ? AND o.disabled = 1))
      OR (e.scope = 'group' AND e.group_id IN (SELECT group_id FROM group_members WHERE user_id = ?))
    ) ORDER BY e.date`).all(from, to, main ?? -1, user.id) as EventRow[];
}

export interface LogRow {
  id: number; user_id: number; date: string; status: Status; real_in: string | null; real_out: string | null;
  original_in: string | null; original_out: string | null; created_by: number; updated_by: number;
  created_at: string; updated_at: string;
}

export function logsForUser(userId: number): LogRow[] {
  return db.prepare('SELECT * FROM day_logs WHERE user_id = ? AND deleted_at IS NULL ORDER BY date').all(userId) as LogRow[];
}

export function liveLog(userId: number, date: string): LogRow | undefined {
  return db.prepare('SELECT * FROM day_logs WHERE user_id = ? AND date = ? AND deleted_at IS NULL').get(userId, date) as LogRow | undefined;
}

export function placementsFor(userId: number): Placement[] {
  return (db.prepare('SELECT date, minutes FROM bank_placements WHERE user_id = ? AND deleted_at IS NULL ORDER BY date')
    .all(userId) as { date: string; minutes: number }[]).map((p) => ({ date: p.date, min: p.minutes }));
}

export function recordFor(user: UserRow, today = todayManila(), extraPlacements: Placement[] = []) {
  const logs = logsForUser(user.id);
  const events = eventsForUser(user);
  const input: LogInput[] = logs.map((l) => ({ date: l.date, status: l.status, realIn: l.real_in, realOut: l.real_out }));
  const result = computeRecord(rulesFor(user), input, new Set(events.map((e) => e.date)), today, [...placementsFor(user.id), ...extraPlacements]);
  return { ...result, logs, events };
}
