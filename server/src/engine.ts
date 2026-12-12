// Hours engine: real logs → paper record. Pure, no I/O. See docs/hours-engine.md.
import { addDays, fromMin, toMin, weekStart, weekday } from './time.js';

export type Status = 'onsite' | 'absent' | 'class_suspension' | 'storm_suspension' | 'holiday';
export type SpillMode = 'forward' | 'same_week_first';
export type SpillShift = 'whole' | 'morning' | 'afternoon';

export interface Rules {
  paperCapMin: number;
  lunchMin: number;
  lunchThresholdMin: number;
  lunchStartMin: number;
  paperDefaultInMin: number;
  spillWeekdays: number[]; // 0 = Sun … 6 = Sat
  spillMode: SpillMode;
  /**
   * Time window for carried-over hours on a spill day. whole (default): from paper IN, up to the cap, and leftovers
   * keep moving to later free days. morning: paper IN to lunch. afternoon: after lunch to the usual paper OUT.
   * With morning/afternoon, extra goes to one free day only; what doesn't fit there is banked for the person to place.
   */
  spillShift?: SpillShift;
  ojtStart?: string | null;
  ojtEnd?: string | null;
}

export interface LogInput {
  date: string;
  status: Status;
  realIn?: string | null;
  realOut?: string | null;
}

export interface Transfer { date: string; min: number }

export interface PaperDay {
  date: string;
  kind: 'onsite' | 'spill';
  open: boolean;          // onsite with IN but no OUT yet
  realIn: string | null;
  realOut: string | null;
  workedMin: number;
  lunchApplied: boolean;
  paperMin: number;
  paperIn: string | null;
  paperOut: string | null;
  extraMin: number;
  spillTo: Transfer[];
  spillFrom: Transfer[];
  fromBank: number;       // banked minutes placed on this day by hand
  projected: boolean;     // spill day that is today or later
}

export interface Placement { date: string; min: number }

export interface Bank {
  /** Extra that didn't fit the person's time window. */
  totalMin: number;
  placedMin: number;
  leftMin: number;
  /** Earliest worked day that added to the bank; hours can't be placed before it. */
  since: string | null;
  /** Saved placements the engine couldn't use (day got a log, a holiday, or no room), so their hours are back in the bank. */
  droppedDates: string[];
}

export interface RecordResult {
  days: Record<string, PaperDay>;
  completedMin: number;
  /** Spill minutes on days that are today or later (still to land on paper). */
  bankedMin: number;
  unplacedMin: number;
  bank: Bank;
}

const HORIZON_DAYS = 60;

export function workedMinutes(rules: Rules, realIn: string, realOut: string) {
  const span = toMin(realOut) - toMin(realIn);
  if (span <= 0) return { workedMin: 0, lunchApplied: false };
  const lunchApplied = span > rules.lunchThresholdMin;
  return { workedMin: Math.max(0, span - (lunchApplied ? rules.lunchMin : 0)), lunchApplied };
}

/** Paper OUT for a day that starts at inMin and holds paperMin of work. */
export function paperOutFor(rules: Rules, inMin: number, paperMin: number, lunchApplied: boolean): number {
  return inMin + paperMin + (lunchApplied ? rules.lunchMin : 0);
}

/** Most minutes a spill day can hold in the person's time window. */
export function windowCap(rules: Rules): number {
  const shift = rules.spillShift ?? 'whole';
  if (shift === 'morning') return Math.max(0, Math.min(rules.paperCapMin, rules.lunchStartMin - rules.paperDefaultInMin));
  if (shift === 'afternoon') {
    const full = rules.paperCapMin + rules.lunchMin > rules.lunchThresholdMin;
    const endMin = Math.min(rules.paperDefaultInMin + rules.paperCapMin + (full ? rules.lunchMin : 0), 23 * 60 + 59);
    return Math.max(0, Math.min(rules.paperCapMin, endMin - (rules.lunchStartMin + rules.lunchMin)));
  }
  return rules.paperCapMin;
}

/**
 * Spill days: lunch is added when the range runs past lunch start.
 * Morning starts at paper IN. Afternoon starts right after lunch (1:00 PM); if that would run past the end of a
 * full paper day (8:00 AM + 8h + lunch = 5:00 PM), it ends there instead and starts earlier, lunch inside.
 */
export function spillTimes(rules: Rules, min: number) {
  if (rules.spillShift === 'afternoon') {
    const full = rules.paperCapMin + rules.lunchMin > rules.lunchThresholdMin;
    const endMin = Math.min(rules.paperDefaultInMin + rules.paperCapMin + (full ? rules.lunchMin : 0), 23 * 60 + 59);
    const afterLunch = rules.lunchStartMin + rules.lunchMin;
    if (afterLunch + min <= endMin) return { paperIn: fromMin(afterLunch), paperOut: fromMin(afterLunch + min) };
    let inMin = endMin - min;
    if (inMin < rules.lunchStartMin + rules.lunchMin && endMin > rules.lunchStartMin) inMin -= rules.lunchMin;
    return { paperIn: fromMin(Math.max(0, inMin)), paperOut: fromMin(endMin) };
  }
  const inMin = rules.paperDefaultInMin;
  const crossesLunch = inMin < rules.lunchStartMin && inMin + min > rules.lunchStartMin;
  return { paperIn: fromMin(inMin), paperOut: fromMin(Math.min(inMin + min + (crossesLunch ? rules.lunchMin : 0), 23 * 60 + 59)) };
}

/**
 * @param blocked dates with a holiday or suspension calendar event that applies to this user
 * @param today   'YYYY-MM-DD' in Manila
 */
export function computeRecord(rules: Rules, logs: LogInput[], blocked: Set<string>, today: string, placements: Placement[] = []): RecordResult {
  const byDate = new Map(logs.map((l) => [l.date, l]));
  const days: Record<string, PaperDay> = {};
  const fill = new Map<string, number>();
  let completedMin = 0;
  let unplacedMin = 0;
  const cap = windowCap(rules);
  const oneHop = (rules.spillShift ?? 'whole') !== 'whole';
  let bankTotal = 0;
  let bankSince: string | null = null;

  const isEligible = (date: string) => {
    if (!rules.spillWeekdays.includes(weekday(date))) return false;
    if (byDate.has(date)) return false;
    if (blocked.has(date)) return false;
    if (rules.ojtStart && date < rules.ojtStart) return false;
    if (rules.ojtEnd && date > rules.ojtEnd) return false;
    return true;
  };

  const candidates = function* (d: string) {
    if (rules.spillMode === 'same_week_first') {
      for (let c = weekStart(d); c < d; c = addDays(c, 1)) yield c;
    }
    for (let i = 1; i <= HORIZON_DAYS; i++) yield addDays(d, i);
  };

  const spillDay = (c: string): PaperDay => (days[c] ??= {
    date: c, kind: 'spill', open: false, realIn: null, realOut: null, workedMin: 0, lunchApplied: false,
    paperMin: 0, paperIn: null, paperOut: null, extraMin: 0, spillTo: [], spillFrom: [], fromBank: 0, projected: c >= today,
  });

  const onsite = logs.filter((l) => l.status === 'onsite').sort((a, b) => a.date.localeCompare(b.date));

  for (const l of onsite) {
    const base: PaperDay = {
      date: l.date, kind: 'onsite', open: false, realIn: l.realIn ?? null, realOut: l.realOut ?? null,
      workedMin: 0, lunchApplied: false, paperMin: 0, paperIn: null, paperOut: null, extraMin: 0,
      spillTo: [], spillFrom: [], fromBank: 0, projected: false,
    };
    days[l.date] = base;
    if (!l.realIn) continue;
    if (!l.realOut) { base.open = true; base.paperIn = l.realIn; continue; }

    const { workedMin, lunchApplied } = workedMinutes(rules, l.realIn, l.realOut);
    const paperMin = Math.min(workedMin, rules.paperCapMin);
    base.workedMin = workedMin;
    base.lunchApplied = lunchApplied;
    base.paperMin = paperMin;
    base.paperIn = l.realIn;
    base.paperOut = fromMin(paperOutFor(rules, toMin(l.realIn), paperMin, lunchApplied));
    base.extraMin = workedMin - paperMin;
    completedMin += workedMin;

    let extra = base.extraMin;
    if (extra <= 0) continue;
    let anyFree = false;
    for (const c of candidates(l.date)) {
      if (!isEligible(c)) continue;
      anyFree = true;
      const room = cap - (fill.get(c) ?? 0);
      if (room <= 0) continue;
      const put = Math.min(room, extra);
      fill.set(c, (fill.get(c) ?? 0) + put);
      base.spillTo.push({ date: c, min: put });
      spillDay(c).spillFrom.push({ date: l.date, min: put });
      extra -= put;
      if (extra === 0 || oneHop) break;
    }
    if (extra > 0 && oneHop && anyFree) {
      bankTotal += extra;
      bankSince ??= l.date;
    } else {
      unplacedMin += extra;
    }
  }

  // Banked hours the person (or a group admin) placed by hand: only on free days, inside the window, after they were earned.
  let bankLeft = bankTotal;
  const droppedDates: string[] = [];
  const byPlaceDate = new Map<string, number>();
  for (const p of placements) byPlaceDate.set(p.date, (byPlaceDate.get(p.date) ?? 0) + p.min);
  for (const [date, want] of [...byPlaceDate].sort((a, b) => a[0].localeCompare(b[0]))) {
    const room = cap - (fill.get(date) ?? 0);
    if (!bankSince || date <= bankSince || !isEligible(date) || room <= 0 || bankLeft <= 0) { droppedDates.push(date); continue; }
    const put = Math.min(want, room, bankLeft);
    fill.set(date, (fill.get(date) ?? 0) + put);
    spillDay(date).fromBank += put;
    bankLeft -= put;
  }

  let bankedMin = 0;
  for (const [date, min] of fill) {
    const d = days[date];
    d.paperMin = min;
    Object.assign(d, spillTimes(rules, min));
    if (d.projected) bankedMin += min;
  }

  return {
    days, completedMin, bankedMin, unplacedMin,
    bank: { totalMin: bankTotal, placedMin: bankTotal - bankLeft, leftMin: bankLeft, since: bankSince, droppedDates },
  };
}
