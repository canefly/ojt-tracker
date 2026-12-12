import { describe, expect, it } from 'vitest';
import { estimateFinish } from './estimate.js';
import type { Rules } from './engine.js';
import type { EventRow, LogRow } from './record.js';

const rules: Rules = {
  paperCapMin: 480, lunchMin: 60, lunchThresholdMin: 300, lunchStartMin: 720, paperDefaultInMin: 480,
  spillWeekdays: [1, 2, 3, 4], spillMode: 'forward',
};
let id = 0;
const log = (date: string, realIn: string | null, realOut: string | null): LogRow => ({
  id: ++id, user_id: 1, date, status: 'onsite', real_in: realIn, real_out: realOut, original_in: realIn, original_out: realOut,
  created_by: 1, updated_by: 1, created_at: '', updated_at: '',
});
const ev = (date: string, name: string): EventRow => ({ id: ++id, date, type: 'holiday', name, scope: 'global', group_id: null, source: 'api' });

describe('finish estimate', () => {
  it('guesses Mon–Fri at paper hours with no logs', () => {
    const f = estimateFinish(rules, [], [], 16 * 60, '2026-12-09')!;
    expect(f).toMatchObject({ weekdays: [1, 2, 3, 4, 5], weeksSeen: 0, paceFrom: 'paper', perDayMin: 480, date: '2026-12-10' });
  });

  it('learns Mon + Wed from a single week, with the pace of the finished day', () => {
    // Mon Dec 7 7:00–17:00 (9h after lunch); Wed Dec 9 clocked in, still going; today is Wed.
    const logs = [log('2026-12-07', '07:00', '17:00'), log('2026-12-09', '07:45', null)];
    const f = estimateFinish(rules, logs, [], 27 * 60, '2026-12-09')!;
    expect(f).toMatchObject({ weekdays: [1, 3], weeksSeen: 1, paceFrom: 'recent', perDayMin: 540, paceDays: 1 });
    // 27h at 9h a day = 3 days: Wed Dec 9 (today), Mon Dec 14, Wed Dec 16.
    expect(f.date).toBe('2026-12-16');
    expect(f.workDays).toBe(3);
  });

  it('skips holidays on the days you go in, and ignores ones on your days off', () => {
    const logs = [log('2026-12-07', '07:00', '17:00'), log('2026-12-09', '07:00', '17:00')];
    const f = estimateFinish(rules, logs, [ev('2026-12-14', 'Mon holiday'), ev('2026-12-15', 'Tue holiday')], 18 * 60, '2026-12-09')!;
    // Today is finished, so it starts Thu. Mon 14 is skipped, Tue 15 isn't a work day: Wed 16, Mon 21.
    expect(f.date).toBe('2026-12-21');
    expect(f.skipped.map((s) => s.name)).toEqual(['Mon holiday']);
  });

  it('drops a one-off day once there are a few weeks of logs', () => {
    const logs = [
      log('2026-11-16', '08:00', '17:00'), log('2026-11-18', '08:00', '17:00'),
      log('2026-11-23', '08:00', '17:00'), log('2026-11-25', '08:00', '17:00'), log('2026-11-28', '08:00', '12:00'),
      log('2026-11-30', '08:00', '17:00'), log('2026-12-02', '08:00', '17:00'),
      log('2026-12-07', '08:00', '17:00'),
    ];
    const f = estimateFinish(rules, logs, [], 40 * 60, '2026-12-08')!;
    expect(f.weekdays).toEqual([1, 3]);
  });

  it('skips future days marked off on the calendar, naming the holiday when there is one', () => {
    const logs = [
      log('2026-12-07', '07:00', '17:00'), log('2026-12-09', '07:00', '17:00'),
      { ...log('2026-12-14', null, null), status: 'absent' as const },
      { ...log('2026-12-16', null, null), status: 'class_suspension' as const },
    ];
    const f = estimateFinish(rules, logs, [ev('2026-12-16', 'Founding day')], 18 * 60, '2026-12-09')!;
    // Mon 14 and Wed 16 are off, so it's Mon 21 and Wed 23.
    expect(f.date).toBe('2026-12-23');
    expect(f.skipped.map((s) => [s.date, s.type])).toEqual([['2026-12-14', 'absent'], ['2026-12-16', 'holiday']]);
  });
});
