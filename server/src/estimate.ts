// Rough OJT finish date: walk forward over the days the person usually goes in, skipping holidays, suspensions
// and days already marked off on their calendar.
import type { EventRow, LogRow } from './record.js';
import { addDays, weekday } from './time.js';
import { workedMinutes, type Rules } from './engine.js';

export interface FinishEstimate {
  date: string;               // the day the target is reached
  workDays: number;           // onsite days still needed, today included if it counts
  perDayMin: number;          // pace used
  paceFrom: 'recent' | 'paper'; // average of recent days, or the paper hours per day before any day is finished
  paceDays: number;           // how many finished days the pace comes from
  weekdays: number[];         // days of the week counted as work days
  weeksSeen: number;          // weeks of logs the weekdays come from (0 = guessed Mon–Fri)
  skipped: DayOff[];          // holidays, suspensions and marked days on work days along the way
  fasterDate: string | null;  // same walk with one more hour a day
  afterEnd: boolean;          // lands after the OJT end date
}

type DayOff = { date: string; name: string; type: string };

const MAX_DAYS = 730;

const LOOKBACK_DAYS = 28;

/**
 * The days of the week the person really goes in, from their onsite logs of the last 4 weeks.
 * A weekday counts when it shows up in at least half of the weeks they logged, so one odd Saturday doesn't stick,
 * but a single week of Mon + Wed is already read as "Mon and Wed". No logs yet: Mon–Fri.
 */
export function usualWeekdays(logs: LogRow[], today: string): { days: number[]; weeks: number } {
  const since = addDays(today, -LOOKBACK_DAYS + 1);
  const recent = logs.filter((l) => l.status === 'onsite' && l.real_in && l.date >= since && l.date <= today);
  const weekOf = (d: string) => addDays(d, -((weekday(d) + 6) % 7));
  const weeks = new Set(recent.map((l) => weekOf(l.date))).size;
  if (!weeks) return { days: [1, 2, 3, 4, 5], weeks: 0 };
  const seen = new Map<number, Set<string>>();
  for (const l of recent) {
    const wd = weekday(l.date);
    if (!seen.has(wd)) seen.set(wd, new Set());
    seen.get(wd)!.add(weekOf(l.date));
  }
  const need = Math.ceil(weeks / 2);
  const days = [...seen].filter(([, w]) => w.size >= need).map(([d]) => d).sort();
  return { days: days.length ? days : [1, 2, 3, 4, 5], weeks };
}

/** Average real minutes over the last 10 finished onsite days; null with none yet. */
function recentPace(rules: Rules, logs: LogRow[], today: string): { min: number; days: number } | null {
  const done = logs.filter((l) => l.status === 'onsite' && l.real_in && l.real_out && l.date <= today).slice(-10);
  if (!done.length) return null;
  const total = done.reduce((s, l) => s + workedMinutes(rules, l.real_in!, l.real_out!).workedMin, 0);
  return { min: Math.round(total / done.length), days: done.length };
}

function walk(start: string, remaining: number, perDay: number, weekdays: number[], blocked: Map<string, DayOff>) {
  const skipped: DayOff[] = [];
  let left = remaining, days = 0, d = start;
  for (let i = 0; i < MAX_DAYS; i++, d = addDays(d, 1)) {
    if (!weekdays.includes(weekday(d))) continue;
    const ev = blocked.get(d);
    if (ev) { skipped.push(ev); continue; }
    days++; left -= perDay;
    if (left <= 0) return { date: d, days, skipped };
  }
  return null;
}

export function estimateFinish(rules: Rules, logs: LogRow[], events: EventRow[], remainingMin: number, today: string): FinishEstimate | null {
  if (remainingMin <= 0) return null;
  const recent = recentPace(rules, logs, today);
  const perDayMin = Math.max(60, recent?.min ?? rules.paperCapMin);
  const { days: weekdays, weeks: weeksSeen } = usualWeekdays(logs, today);
  // Calendar events go in last so their name wins over a plain status on the same date.
  const marked = logs.filter((l) => l.status !== 'onsite').map((l) => ({ date: l.date, name: 'Marked on the calendar', type: l.status }));
  const blocked = new Map<string, DayOff>([...marked, ...events].map((d) => [d.date, d]));
  // Today still counts if nothing is finished for it yet.
  const t = logs.find((l) => l.date === today);
  const start = t && (t.status !== 'onsite' || t.real_out) ? addDays(today, 1) : today;
  const main = walk(start, remainingMin, perDayMin, weekdays, blocked);
  if (!main) return null;
  const faster = walk(start, remainingMin, perDayMin + 60, weekdays, blocked);
  return {
    date: main.date, workDays: main.days, perDayMin, paceFrom: recent ? 'recent' : 'paper', paceDays: recent?.days ?? 0, weekdays, weeksSeen,
    skipped: main.skipped.map((e) => ({ date: e.date, name: e.name, type: e.type })),
    fasterDate: faster && faster.date < main.date ? faster.date : null,
    afterEnd: !!rules.ojtEnd && main.date > rules.ojtEnd,
  };
}
