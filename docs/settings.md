# Settings

Every rule is data, not code. Settings resolve in layers: **system default → group → user**. The super admin
edits system defaults from the admin page; a new group starts with a copy of them.

Workplace rules (paper cap and lunch) are **group settings**. A person in several groups uses their **main
group**'s rules; someone in no group uses the system defaults.

## System defaults (super admin)

| Key | Default | Meaning |
|---|---|---|
| `paper_cap_hours` | 8 | Most hours one day can show on paper |
| `lunch_minutes` | 60 | Lunch deducted from a day |
| `lunch_threshold_hours` | 5 | Lunch is deducted only if the real span is longer than this |
| `lunch_start` | 12:00 | Used to place lunch in paper times |
| `paper_default_in` | 08:00 | Paper IN for spill days (8:00 → 5:00 for a full 8h day) |
| `usual_in` | 07:00 | Suggested real IN |
| `usual_out` | 18:00 | Suggested real OUT |
| `spill_weekdays_government` | Mon, Tue, Wed, Thu | Days that can receive spill for government interns |
| `spill_weekdays_private` | Mon, Tue, Wed, Thu, Fri | Same, for private |
| `spill_mode` | `forward` | `forward` or `same_week_first` |
| `spill_shift` | `whole` | Time window for extra hours on a spill day: `whole` (from `paper_default_in`, up to the cap, leftovers move on), `morning` (until lunch), `afternoon` (after lunch until 5:00 PM). Morning/afternoon bank what doesn't fit; see hours-engine.md. Migration 3 turned old stored `morning` into the `whole` default |
| `correction_threshold_minutes` | 60 | Time edits under this need no reason |
| `session_days` | 90 | How long a login lasts |
| `max_photos_per_day` | 6 | |
| `max_photo_mb` | 10 | |
| `holiday_country` | PH | Country code for the holiday API |

## User settings (each person, overrides the system default)

- Workplace type (government / private)
- `paper_default_in` ("set as my default"), `usual_in`, `usual_out`
- `spill_weekdays` (starts from their workplace type's default)
- `spill_mode`
- `spill_shift` (also switchable from the On paper box of any extra-hours day in the calendar)
- OJT start date and end date
- Main group
- Display name, profile picture, password

## Group settings (group admins)

- Name, picture
- `target_hours`
- `paper_cap_hours` (default 8)
- Lunch: `lunch_start` (default 12:00), `lunch_minutes` (default 60, so 12–1 PM),
  `lunch_threshold_hours` (default 5)
- Group calendar events, and switching global events off for the group
