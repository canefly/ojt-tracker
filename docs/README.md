# OJT Tracker — Spec

A small web app for a group of OJT interns to log real attendance and see how those hours land on the
official 8-hour-per-day time record (the "paper" record). Users enter only their real IN and OUT. The app
works out paper hours, where the extra hours spill, and progress toward the target.

- Stack: React (Vite, TypeScript) + Node API + SQLite, one Docker container
- Timezone: `Asia/Manila` everywhere. Dates are stored as local `YYYY-MM-DD`, times as `HH:MM`.

The banked-hours arrangement (extra real hours placed on non-onsite weekdays on paper) has been agreed with
the company's representatives and head HR.

## Documents

| File | What's in it |
|---|---|
| [hours-engine.md](hours-engine.md) | How real hours become paper hours, spill rules, worked examples |
| [features.md](features.md) | Accounts, groups, roles, daily logs, edit history, notifications, export |
| [settings.md](settings.md) | Every rule as a setting, with its default and who can change it |
| [ai-apps.md](ai-apps.md) | MCP server: connecting AI apps, tools, security |
| [data-model.md](data-model.md) | SQLite tables |
| [deployment.md](deployment.md) | Server, Docker, HTTPS, backups |

## Principles

1. **Nothing hardcoded.** Every rule (8h cap, 1h lunch, 8–5 paper default, spill weekdays, target hours) is a
   setting with a sensible default. See [settings.md](settings.md).
2. **Spill is derived, never stored.** The paper record is recalculated from the real logs whenever anything
   changes, so a later edit can never leave the paper record inconsistent.
3. **Everything is traceable.** Every create, edit and delete is written to the audit trail, including edits
   one person makes to another person's log.
4. **Only onsite time counts.** Absent days, suspensions and holidays count as 0 hours and never get spill.
5. **Fun, not heavy.** No chat and no installable app. Live tracking, progress rings and a leaderboard.
