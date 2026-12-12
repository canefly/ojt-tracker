# Hours engine

The engine is a pure function: `(user settings, day logs, calendar events) → paper record + totals`.
It runs on the server on every read that needs it. Nothing it produces is saved, so it can't go stale.

## Terms

| Term | Meaning |
|---|---|
| **Real IN / OUT** | What the user actually clocked. The source of truth. |
| **Worked** | `OUT − IN − lunch`. Lunch is deducted only when the span is longer than `lunch_threshold` (default 5h). |
| **Paper cap** | Most hours one day may show on paper (default 8h). |
| **Extra** | `worked − cap` when worked is over the cap. This is what spills. |
| **Spill day** | A day the user did not go onsite that receives extra hours on paper. |
| **Eligible day** | A day that can receive spill (rules below). |

## Day statuses

| Status | Counts hours? | Can receive spill? |
|---|---|---|
| `onsite` | yes, the real worked hours | no (onsite days keep their own paper hours) |
| `absent` | no | no |
| `class_suspension` | no | no |
| `storm_suspension` | no | no |
| `holiday` | no | no |
| *(nothing logged, weekday in spill set)* | — | **yes** |
| *(nothing logged, weekend or not in spill set)* | — | no |

Suspensions and holidays can be set by the user on their own day, or come from a calendar event set by a
group admin or the super admin (see [features.md](features.md#calendar-events)). A calendar event wins over an
empty day, but a day the user logged as `onsite` stays onsite: they went in.

## Eligible days

A day is eligible for spill when all of these hold:

1. Its weekday is in the user's `spill_weekdays`. Defaults: **government Mon–Thu**, **private Mon–Fri**.
   Weekends are off by default.
2. The user has no log for that day (so no onsite, absent or suspension).
3. No holiday or suspension calendar event applies to the user that day.
4. It is on or after the user's `ojt_start_date`, and on or before `ojt_end_date` if one is set.
5. It satisfies the spill direction (next section).

## Spill direction (per user setting `spill_mode`)

- **`forward`** (default): extra from day D can only go to eligible days after D.
- **`same_week_first`**: extra from day D first fills eligible days earlier in the same Mon–Sun week, earliest
  first, then continues forward like `forward`.

Either way, spill never goes into an earlier week, and it does carry into later weeks (Thursday's extra moves
to next Monday for government interns when Friday is not in the spill set).

## Algorithm

```
onsite = all onsite logs with IN and OUT, sorted by date
fill = {}                                  # date → hours placed on that eligible day
for each day D in onsite:
    worked = real_out − real_in − (lunch if span > lunch_threshold else 0)
    paper[D] = min(worked, cap)
    extra    = max(worked − cap, 0)
    for each eligible day E in candidate order for D:   # by spill_mode
        room = cap − fill[E]
        if room <= 0: continue
        put = min(room, extra)
        fill[E] += put
        extra   -= put
        if extra == 0: break
    if extra > 0: unplaced += extra         # only possible past ojt_end_date
```

- Days are processed in date order, so earlier extra fills the earliest free room first.
- Candidate days stop at a horizon of 60 days after D, which is far more than ever needed.
- **Projected spill:** a spill day that is today or in the future is shown as *projected*. If the user later
  logs that day as onsite, the extra simply moves to the next eligible day on the next calculation.
- **Short onsite days** (worked under the cap) do not receive spill. Their paper shows the real hours.
- **Unplaced hours** (only possible when an end date blocks them) are shown as a warning on the dashboard.

## Paper times

Each day the paper record shows an IN, an OUT and hours.

- **Onsite day:** paper IN = real IN. Paper OUT = IN + paper hours + lunch (if lunch applied).
  Example: real IN 7:45 → paper OUT **4:45 PM**. This is what the app suggests at clock-in.
- **Spill day:** paper IN = the user's `paper_default_in` (default 8:00). Paper OUT = IN + hours, plus lunch
  if the range runs past `lunch_start` (default 12:00).
  Examples with default 8:00: 1h15 → 8:00–9:15; 5h → 8:00–2:00 PM (lunch added); 8h → 8:00–5:00 PM.

## Totals

- **Completed** = sum of worked hours on all onsite days up to today. Spill only moves hours around on paper,
  so it never changes the total.
- **Remaining** = group target − completed (shown per group, since each group has its own target).
- **Banked** = extra hours sitting on projected (future) spill days.

## Worked example (government, spill days Mon–Thu, `forward`)

| Day | Log | Real | Worked | Paper | Note |
|---|---|---|---|---|---|
| Mon | onsite | 7:45–6:00 | 9h15 | 7:45–4:45 (8h) | +1h15 extra |
| Tue | — | — | — | 8:00–9:15 (1h15) | spill from Mon |
| Wed | onsite | 8:00–6:00 | 9h | 8:00–5:00 (8h) | +1h extra |
| Thu | — | — | — | 8:00–9:00 (1h) | spill from Wed |
| Fri | — | — | — | — | not in government spill set |

If Thursday had been onsite too (7:00–6:00 → 10h, +2h), its extra would land on **next Monday**, unless next
Monday is later logged onsite, in which case it moves to Tuesday.

## Clock-in suggestions

When the user enters a real IN, the form suggests:

- **Paper OUT:** IN + cap + lunch (e.g. 7:45 → 4:45 PM)
- **Real OUT:** their `usual_out` (default 6:00 PM), which they can change before saving

## Tests the engine must pass

The examples above, plus: a holiday blocks spill; an absent day blocks spill; logging a projected spill day as
onsite moves the spill forward; `same_week_first` fills an earlier empty day in the same week; a span under
the lunch threshold gets no lunch deduction; extra past `ojt_end_date` is reported as unplaced.

## Shift windows and banked hours (per user setting `spill_shift`)

- `whole` (default): the block starts at `paper_default_in`, holds up to the paper cap, and leftovers keep moving to
  later free days (the walk above). 2h → 8:00 AM – 10:00 AM.
- `morning`: `paper_default_in` to `lunch_start` (8:00 AM – 12:00 PM, 4h by default).
- `afternoon`: right after lunch to the end of a full paper day (1:00 PM – 5:00 PM, 4h by default).

With `morning` or `afternoon`, extra makes **one hop**: it goes to the first eligible day that still has room in the
window, and whatever doesn't fit there is **banked** (`bank.totalMin`, earliest source day in `bank.since`). If there
is no eligible day at all (OJT end), it's unplaced instead.

Banked hours are placed by hand (`bank_placements` table; `POST /api/bank/:userId/place`, `/spread`,
`DELETE /api/bank/:userId/:date`, by the person or their group admins). The engine applies placements in date order,
only on eligible days after `bank.since`, only up to the window's room and what's left in the bank. Placements it can't
use are listed in `bank.droppedDates` (their hours return to the bank) and are soft-deleted on the next bank write.
Banking never changes `completedMin`.
