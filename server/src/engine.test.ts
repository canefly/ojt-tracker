import { describe, expect, it } from 'vitest';
import { computeRecord, spillTimes, windowCap, type LogInput, type Rules } from './engine.js';
import { weekday } from './time.js';

// Week of Mon 2026-11-02 … Sun 2026-11-08. "Today" is far after so nothing is projected unless stated.
const MON = '2026-11-02', TUE = '2026-11-03', WED = '2026-11-04', THU = '2026-11-05', FRI = '2026-11-06';
const NEXT_MON = '2026-11-09', NEXT_TUE = '2026-11-10';
const LATER = '2027-01-01';

const gov: Rules = {
  paperCapMin: 480, lunchMin: 60, lunchThresholdMin: 300, lunchStartMin: 720, paperDefaultInMin: 480,
  spillWeekdays: [1, 2, 3, 4], spillMode: 'forward',
};
const on = (date: string, realIn: string, realOut: string): LogInput => ({ date, status: 'onsite', realIn, realOut });

describe('hours engine', () => {
  it('uses the right weekdays', () => {
    expect([MON, TUE, WED, THU, FRI].map(weekday)).toEqual([1, 2, 3, 4, 5]);
  });

  it('matches the worked example in the docs', () => {
    const r = computeRecord(gov, [on(MON, '07:45', '18:00'), on(WED, '08:00', '18:00')], new Set(), LATER);
    expect(r.days[MON]).toMatchObject({ workedMin: 555, paperMin: 480, paperIn: '07:45', paperOut: '16:45', extraMin: 75 });
    expect(r.days[TUE]).toMatchObject({ kind: 'spill', paperMin: 75, paperIn: '08:00', paperOut: '09:15' });
    expect(r.days[WED]).toMatchObject({ paperOut: '17:00', extraMin: 60 });
    expect(r.days[THU]).toMatchObject({ kind: 'spill', paperMin: 60, paperOut: '09:00' });
    expect(r.days[FRI]).toBeUndefined();
    expect(r.completedMin).toBe(555 + 540);
  });

  it('carries Thursday extra past Friday to next Monday for government', () => {
    const r = computeRecord(gov, [on(MON, '07:00', '18:00'), on(TUE, '07:00', '18:00'), on(WED, '07:00', '18:00'), on(THU, '07:00', '18:00')], new Set(), LATER);
    expect(r.days[NEXT_MON].paperMin).toBe(480);
    expect(r.days[NEXT_MON].spillFrom.map((s) => s.date)).toEqual([MON, TUE, WED, THU]);
  });

  it('moves spill forward when the spill day is later logged onsite', () => {
    const r = computeRecord(gov, [on(THU, '07:00', '18:00'), on(NEXT_MON, '08:00', '17:00')], new Set(), LATER);
    expect(r.days[NEXT_MON].kind).toBe('onsite');
    expect(r.days[NEXT_TUE]).toMatchObject({ kind: 'spill', paperMin: 120 });
  });

  it('skips holidays and absent days', () => {
    const r = computeRecord(gov, [on(MON, '07:00', '18:00'), { date: WED, status: 'absent' }], new Set([TUE]), LATER);
    expect(r.days[TUE]).toBeUndefined();
    expect(r.days[WED]).toBeUndefined();
    expect(r.days[THU].paperMin).toBe(120);
  });

  it('fills an earlier empty day in the same week with same_week_first', () => {
    const rules: Rules = { ...gov, spillMode: 'same_week_first' };
    const r = computeRecord(rules, [on(TUE, '07:00', '18:00')], new Set(), LATER);
    expect(r.days[MON]).toMatchObject({ kind: 'spill', paperMin: 120 });
    expect(r.days[WED]).toBeUndefined();
  });

  it('does not deduct lunch for a short day', () => {
    const r = computeRecord(gov, [on(MON, '08:00', '12:00')], new Set(), LATER);
    expect(r.days[MON]).toMatchObject({ workedMin: 240, lunchApplied: false, paperOut: '12:00' });
  });

  it('adds lunch to spill days that run past noon', () => {
    // 3 long days put 6h on the next eligible day: 8:00 + 6h + 1h lunch = 15:00
    const r = computeRecord({ ...gov, spillWeekdays: [4] }, [on(MON, '07:00', '18:00'), on(TUE, '07:00', '18:00'), on(WED, '07:00', '18:00')], new Set(), LATER);
    expect(r.days[THU]).toMatchObject({ paperMin: 360, paperIn: '08:00', paperOut: '15:00' });
  });

  it('reports extra past the OJT end date as unplaced', () => {
    const r = computeRecord({ ...gov, ojtEnd: THU }, [on(THU, '07:00', '18:00')], new Set(), LATER);
    expect(r.unplacedMin).toBe(120);
  });

  it('marks future spill as projected and banked', () => {
    const r = computeRecord(gov, [on(MON, '07:00', '18:00')], new Set(), TUE);
    expect(r.days[TUE].projected).toBe(true);
    expect(r.bankedMin).toBe(120);
  });

  it('treats an open day (no OUT yet) as zero for now', () => {
    const r = computeRecord(gov, [{ date: MON, status: 'onsite', realIn: '07:30' }], new Set(), MON);
    expect(r.days[MON]).toMatchObject({ open: true, workedMin: 0 });
    expect(r.completedMin).toBe(0);
  });
  it('places spill hours in the morning or the afternoon', () => {
    expect(spillTimes(gov, 120)).toEqual({ paperIn: '08:00', paperOut: '10:00' });
    expect(spillTimes(gov, 480)).toEqual({ paperIn: '08:00', paperOut: '17:00' });
    const pm: Rules = { ...gov, spillShift: 'afternoon' };
    expect(spillTimes(pm, 120)).toEqual({ paperIn: '13:00', paperOut: '15:00' });
    expect(spillTimes(pm, 130)).toEqual({ paperIn: '13:00', paperOut: '15:10' });
    expect(spillTimes(pm, 240)).toEqual({ paperIn: '13:00', paperOut: '17:00' });
    expect(spillTimes(pm, 300)).toEqual({ paperIn: '11:00', paperOut: '17:00' });
    expect(spillTimes(pm, 480)).toEqual({ paperIn: '08:00', paperOut: '17:00' });
  });

  it('sizes the time window for each shift', () => {
    expect(windowCap(gov)).toBe(480);
    expect(windowCap({ ...gov, spillShift: 'morning' })).toBe(240);
    expect(windowCap({ ...gov, spillShift: 'afternoon' })).toBe(240);
    expect(spillTimes({ ...gov, spillShift: 'morning' }, 240)).toEqual({ paperIn: '08:00', paperOut: '12:00' });
  });

  it('keeps passing leftovers along on a whole-day shift, with no bank', () => {
    const r = computeRecord(gov, [on(MON, '07:00', '21:00')], new Set(), LATER);
    expect(r.days[TUE]).toMatchObject({ paperMin: 300 });
    expect(r.bank).toMatchObject({ totalMin: 0, leftMin: 0 });
  });

  it('banks what does not fit the afternoon window after one hop', () => {
    const pm: Rules = { ...gov, spillShift: 'afternoon' };
    // 07:00–21:00 = 13h worked, 5h extra: 4h fits Tue afternoon, 1h is banked
    const r = computeRecord(pm, [on(MON, '07:00', '21:00')], new Set(), LATER);
    expect(r.days[TUE]).toMatchObject({ paperMin: 240, paperIn: '13:00', paperOut: '17:00' });
    expect(r.days[WED]).toBeUndefined();
    expect(r.bank).toEqual({ totalMin: 60, placedMin: 0, leftMin: 60, since: MON, droppedDates: [] });
    expect(r.unplacedMin).toBe(0);
  });

  it('places banked hours on a picked free day and drops bad picks', () => {
    const pm: Rules = { ...gov, spillShift: 'afternoon' };
    const logs = [on(MON, '07:00', '21:00'), on(WED, '08:00', '17:00')];
    const r = computeRecord(pm, logs, new Set(), LATER, [{ date: THU, min: 60 }, { date: WED, min: 30 }, { date: TUE, min: 30 }]);
    expect(r.days[THU]).toMatchObject({ kind: 'spill', fromBank: 60, paperMin: 60, paperIn: '13:00', paperOut: '14:00' });
    expect(r.bank).toMatchObject({ placedMin: 60, leftMin: 0 });
    // WED has a log, TUE is already full
    expect(r.bank.droppedDates.sort()).toEqual([TUE, WED]);
  });

  it('does not let placements take more than the bank holds', () => {
    const pm: Rules = { ...gov, spillShift: 'afternoon' };
    const r = computeRecord(pm, [on(MON, '07:00', '21:00')], new Set(), LATER, [{ date: THU, min: 200 }]);
    expect(r.days[THU].paperMin).toBe(60);
    expect(r.bank.leftMin).toBe(0);
  });
});
