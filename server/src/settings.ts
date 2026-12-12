// Layered settings: system defaults → group (main group) → user. See docs/settings.md.
import { z } from 'zod';
import { db } from './db.js';
import type { Rules, SpillMode, SpillShift } from './engine.js';
import { toMin } from './time.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const weekdays = z.array(z.number().int().min(0).max(6)).max(7);

export const systemSchema = z.object({
  paper_cap_hours: z.number().min(1).max(24),
  lunch_minutes: z.number().int().min(0).max(240),
  lunch_threshold_hours: z.number().min(0).max(24),
  lunch_start: time,
  paper_default_in: time,
  usual_in: time,
  usual_out: time,
  spill_weekdays_government: weekdays,
  spill_weekdays_private: weekdays,
  spill_mode: z.enum(['forward', 'same_week_first']),
  correction_threshold_minutes: z.number().int().min(0).max(1440),
  session_days: z.number().int().min(1).max(365),
  max_photos_per_day: z.number().int().min(0).max(50),
  max_photo_mb: z.number().min(1).max(50),
  holiday_country: z.string().length(2),
  default_target_hours: z.number().min(1).max(5000),
});
export type SystemSettings = z.infer<typeof systemSchema>;

export const SYSTEM_DEFAULTS: SystemSettings = {
  paper_cap_hours: 8,
  lunch_minutes: 60,
  lunch_threshold_hours: 5,
  lunch_start: '12:00',
  paper_default_in: '08:00',
  usual_in: '07:00',
  usual_out: '18:00',
  spill_weekdays_government: [1, 2, 3, 4],
  spill_weekdays_private: [1, 2, 3, 4, 5],
  spill_mode: 'forward',
  correction_threshold_minutes: 60,
  session_days: 90,
  max_photos_per_day: 6,
  max_photo_mb: 10,
  holiday_country: 'PH',
  default_target_hours: 300,
};

/** Workplace rules a group admin can set. */
export const groupRulesSchema = systemSchema.pick({
  paper_cap_hours: true, lunch_minutes: true, lunch_threshold_hours: true, lunch_start: true,
}).extend({
  /** Group admins may log today's times later than now for this group's members (and themselves). */
  admin_any_time: z.boolean(),
}).partial();

/** What each user can set for themselves. */
export const userSettingsSchema = z.object({
  paper_default_in: time,
  usual_in: time,
  usual_out: time,
  spill_weekdays: weekdays,
  spill_mode: z.enum(['forward', 'same_week_first']),
  spill_shift: z.enum(['whole', 'morning', 'afternoon']),
}).partial();

export function getSystem(): SystemSettings {
  const rows = db.prepare('SELECT key, value_json FROM system_settings').all() as { key: string; value_json: string }[];
  const merged: Record<string, unknown> = { ...SYSTEM_DEFAULTS };
  for (const r of rows) if (r.key in SYSTEM_DEFAULTS) merged[r.key] = JSON.parse(r.value_json);
  return merged as SystemSettings;
}

export function setSystem(patch: Partial<SystemSettings>) {
  const up = db.prepare('INSERT INTO system_settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json');
  for (const [k, v] of Object.entries(patch)) up.run(k, JSON.stringify(v));
}

export interface UserRow {
  id: number; username: string; display_name: string; avatar_path: string | null;
  workplace: 'government' | 'private'; ojt_start_date: string | null; ojt_end_date: string | null;
  main_group_id: number | null; is_super_admin: number; settings_json: string;
  accepted_terms_version: number; accepted_privacy_version: number; created_at: string; disabled_at: string | null;
  ui_state_json: string;
}

export function groupRules(groupId: number | null | undefined) {
  if (!groupId) return {};
  const g = db.prepare('SELECT settings_json FROM groups WHERE id = ?').get(groupId) as { settings_json: string } | undefined;
  return g ? groupRulesSchema.parse(JSON.parse(g.settings_json)) : {};
}

/** The user's main group, if they're still a member; else their first group. */
export function mainGroupId(user: UserRow): number | null {
  if (user.main_group_id) {
    const ok = db.prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?').get(user.main_group_id, user.id);
    if (ok) return user.main_group_id;
  }
  const first = db.prepare('SELECT group_id FROM group_members WHERE user_id = ? ORDER BY joined_at LIMIT 1').get(user.id) as { group_id: number } | undefined;
  return first?.group_id ?? null;
}

/** Fully resolved preferences for a user (what the UI shows and the engine uses). */
export function effectiveSettings(user: UserRow) {
  const sys = getSystem();
  const g = groupRules(mainGroupId(user));
  const u = userSettingsSchema.parse(JSON.parse(user.settings_json || '{}'));
  return {
    paper_cap_hours: g.paper_cap_hours ?? sys.paper_cap_hours,
    lunch_minutes: g.lunch_minutes ?? sys.lunch_minutes,
    lunch_threshold_hours: g.lunch_threshold_hours ?? sys.lunch_threshold_hours,
    lunch_start: g.lunch_start ?? sys.lunch_start,
    paper_default_in: u.paper_default_in ?? sys.paper_default_in,
    usual_in: u.usual_in ?? sys.usual_in,
    usual_out: u.usual_out ?? sys.usual_out,
    spill_weekdays: u.spill_weekdays ?? (user.workplace === 'government' ? sys.spill_weekdays_government : sys.spill_weekdays_private),
    spill_mode: (u.spill_mode ?? sys.spill_mode) as SpillMode,
    spill_shift: (u.spill_shift ?? 'whole') as SpillShift,
    correction_threshold_minutes: sys.correction_threshold_minutes,
  };
}

export function rulesFor(user: UserRow): Rules {
  const s = effectiveSettings(user);
  return {
    paperCapMin: Math.round(s.paper_cap_hours * 60),
    lunchMin: s.lunch_minutes,
    lunchThresholdMin: Math.round(s.lunch_threshold_hours * 60),
    lunchStartMin: toMin(s.lunch_start),
    paperDefaultInMin: toMin(s.paper_default_in),
    spillWeekdays: s.spill_weekdays,
    spillMode: s.spill_mode,
    spillShift: s.spill_shift,
    ojtStart: user.ojt_start_date,
    ojtEnd: user.ojt_end_date,
  };
}
