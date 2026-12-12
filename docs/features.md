# Features

## Accounts

**Sign up** (open, no invite needed):

- Display name, username, password (min 8 chars)
- Profile picture (optional, can be added later)
- Workplace type: **government** or **private** (sets the default spill weekdays)
- OJT start date (optional end date)
- Must accept the **disclaimer** and **privacy notice**. Both are versioned; when either changes, users accept
  again on their next visit.

**Login:** username + password. The session is an httpOnly cookie that lasts 90 days and renews whenever the
user visits, so people stay signed in like on Facebook or Discord. Users can see and sign out their other
sessions.

**Forgot password:** there is no email. The super admin generates a one-time reset code from the admin page
and gives it to the person, who sets a new password with it.

**Super admin:** the first account created on a fresh install becomes super admin. More can be set from the
command line (see [deployment.md](deployment.md)).

## People search

Anyone signed in can search users by name or username. Results show **display name, username and profile
picture only**.

## Groups

- Anyone can create a group. The creator is its **owner** and first **admin**.
- A person can be in **any number of groups**. Their hours are personal, so they count in every group; each
  group shows progress against its own target.
- On their personal dashboard, a user's progress uses their **main group**'s target (the first group they join,
  changeable in settings).

### Group settings (admins)

- Name, picture, **target hours** (e.g. 300)
- Invite members, remove members
- Make a member an admin, or remove admin from someone (the owner can't be demoted except by the super admin)
- Add calendar events for the group (holidays, suspensions)

### Invites

An admin searches for a user and invites them. The user sees **"You were invited to *Group name* by *Name*"**
on their next visit and can accept or decline. Members can leave a group at any time.

### Roles

| Role | Can do |
|---|---|
| **Member** | Their own logs, notes and photos; see the group view |
| **Group admin** | Everything a member can, plus: create, edit and delete **other members' logs** (IN/OUT and status) in that group; invite and remove members; make or remove admins; manage group calendar events and target |
| **Super admin** | Everything, in every group: set or remove admins anywhere, add global calendar events, reset passwords, change system defaults, download full backups |

Admins see members' times and statuses. **Notes and photos stay private to their owner**, even from admins.

When someone else edits your log, you get a notification saying who changed what, and the change is in the
edit history.

### Group admin tools

Shown at the top of the group page for group admins and super admins.

- **Clock in together:** pick members (checkboxes with "Everyone"), pick one time, then clock them all in or
  out for today. Clocking in offers only people who haven't logged today; clocking out offers only people who
  are in. Anyone who can't be clocked (already in, marked absent, OUT before IN) is skipped and listed. Each
  person gets one notification.
- **Add past days:** for days before the group started using the app. Pick members, a date range (up to 93
  days, ending today at the latest), which weekdays (e.g. only Mon and Wed), a status, and IN/OUT for onsite.
  Holidays and suspensions are skipped unless unticked. Days already logged are left alone by default;
  "replace them" needs a reason. A live preview shows how many days will be added or replaced before saving.
  Each person gets one summary notification, and every day written appears in their edit history marked as a
  group action.

### Super admin management

The Admin page lists current super admins and adds new ones through a type-to-search picker (so a long user
list doesn't get in the way), with a confirmation. The people list below it can be filtered by name for reset
codes and disabling accounts. A super admin can't remove their own super admin or disable themselves.

### Group view

- A progress ring for each member with **hours completed / target** and **hours remaining**
- **Leaderboard** sorted by hours completed (or by % for anyone whose main group differs)
- **In today:** who is clocked in right now, and who already clocked out
- Group calendar events

## Daily log

### Today screen

- Big **Clock IN** button, which fills the current time. The time can be adjusted before saving, since people
  arrive at 7:45 or 8:20, not on the dot.
- After clock-in it shows the suggested **paper OUT** and **usual real OUT** (see
  [hours-engine.md](hours-engine.md#clock-in-suggestions)).
- **Clock OUT** button, also adjustable.
- Quick status buttons: absent, class suspension, storm suspension, holiday.
- Note box and photo upload for the day.

### Calendar

Month view. Each day shows a colour for its status and both records:

- **Real:** IN–OUT and worked hours (onsite days)
- **Paper:** IN–OUT and hours (onsite and spill days), with *projected* spill shown faded
- Holiday and suspension names

Tapping a day opens its detail: real times, paper times, where its extra went (or which day it came from),
notes, photos and edit history. Past days can be logged or edited from here.

### Notes and photos

- One rough note per day (plain text)
- Up to 6 photos per day, max 10 MB each. They are resized to 1920px and stored as WebP.

## Edit history (audit trail)

Every create, update and delete of a log, status, note, photo, group membership, role or calendar event is
written to the audit trail: who did it, to whose data, before, after, reason, when.

**Reason rule for time edits:**

- If the edited IN or OUT is less than **1 hour** away from the **originally saved** value, it is a
  **correction** and needs no reason.
- If it is **1 hour or more** away, a **reason is required**.
- Comparing against the original value (not the last one) stops a big change being made in small steps.
- The threshold is a setting (`correction_threshold_minutes`, default 60).

Deleting a log or changing the status of a past day also requires a reason. Users can see the full history of
their own days; admins can see it for their group members' logs.

## Calendar events

- **Philippine holidays** load automatically from the Nager.Date public holiday API
  (`/api/v3/PublicHolidays/{year}/PH`) for this year and next. They refresh weekly and are cached in the
  database, so if the API is down the cached list is used.
- Special non-working days and suspensions announced at short notice are added by hand:
  - **Group admins** add events for their group
  - The **super admin** adds global events for everyone
- Event types: `holiday`, `special_non_working`, `class_suspension`, `storm_suspension`
- Any event can be switched off per group if it doesn't apply (e.g. a regional holiday).

## Notifications (in-app only)

A bell icon with:

- Group invites
- Someone edited your log
- **Still clocked in:** you have an IN with no OUT from a previous day. The banner stays until it's fixed.
- New disclaimer or privacy version to accept

## Export

Each user can download their own data from settings:

- **Excel:** one sheet per month with both the real and paper records, plus a summary sheet
- **Printable monthly record:** a print-friendly page of the paper record (browser print → PDF)
- **Photos:** a zip of all their photos, organised by date
- **Full data (JSON):** everything about them, for keeping

The super admin can also download the latest full server backup.

## Invite links

- Group admins open **Invite people** and tap **Create and copy link**. Options: expires after 1, 7 or 30 days or never; max uses 1, 5, 10, 25 or no limit.
- Anyone opening `/join/<code>` sees the group name, member count, target and who invited them, even when logged out.
- No account: **Create an account to join** goes to signup and returns to the invite afterwards. Has an account: log in, same thing.
- Joining sets the group as the main group if the person has none, notifies the link's creator, and is written to the audit trail (`via: invite_link`).
- Admins see each active link's use count and expiry and can turn it off. People who already joined stay.

## Guided tips and guide

- Tips with a spotlight and arrow open by themselves on Today, Calendar and a group page, once per browser session.
- Each tip has **Don't show this again**. Ticked, it's saved to the account (`users.ui_state_json.toursDone`) so it stays off on every device.
- Steps pointing at things the person can't see (admin buttons for members) are skipped.
- The **?** in the header opens `/help`: step-by-step fixes for wrong IN/OUT, forgotten OUT, missing or wrong days, how real and paper hours work, joining, admin tools and password reset. It can replay the tips and turn them all back on.

## Activity log

- Super admins: **Admin → Activity log** (`/admin/activity`) shows every audit entry in the app.
- Group admins: **Activity log** on the group page (`/groups/:id/activity`) shows changes to the group (settings, members, roles, invites, links, holidays) and to its members' days. Each member's menu has **See changes to their days**.
- Entries read as sentences with before → after, the reason, and whether it was a quick correction. Filters: person, type of change, and whether to include everyday clock-ins and clock-outs (off by default).
- Notes and photos are never shown, not even to super admins.
- API: `GET /api/admin/activity` and `GET /api/groups/:id/activity`, both with `user`, `kind` (time, members, groups, events, accounts), `changesOnly=1`, `before` (paging) and `limit`.

## Admins can set any time (group setting)

- A group admin can turn on **Admins can set any time** in Group settings → Admin time control. It's stored as `admin_any_time` in the group's `settings_json`.
- While it's on, admins of that group can save today's IN/OUT later than now for themselves and for the group's members: on the time card, in the calendar editor, with Clock in together and with Add past days. Example: clocking everyone out at 6:00 PM while it's still 5:30.
- Members, and super admins who aren't admins of the group, keep the usual "can't be later than now" check. Future days stay blocked for everyone.
- Every member sees a banner on the group page while it's on. Saves made ahead of time get `ahead: true` in the audit entry, and the activity log shows "Set ahead of time". Turning the setting on or off shows up in the activity log too.

## Estimated last day (Today)

- A card under the progress ring guesses the day you'll reach your group's target hours (`finish` in `/api/dashboard`, from `server/src/estimate.ts`).
- **Pace:** your average real hours over your last 10 finished onsite days, starting from the first one. Before any day is finished, it uses your paper hours per day (8h).
- **Work days:** the weekdays you really clocked in during the last 4 weeks. A weekday counts if it shows up in at least half of the weeks you logged, so one week of Mon + Wed already reads as "Mon and Wed", while a one-off Saturday drops out once there are a few weeks of logs. It's Mon–Fri only with no logs at all.
- **Today:** it counts unless it's already finished or marked as a day off.
- **Days off:** holidays, and suspensions an admin adds for your groups, are skipped and listed under "days off on the way", and so are future days already marked absent, suspended or holiday on the calendar. Holiday dates are loaded for this year and next.
- **Extras:** it also shows the date you'd finish with one more hour a day, and a warning if the estimate lands after your OJT end date.

## Banked hours

For people on a Morning or Afternoon shift (4h windows). Extra goes to the next free day only; what doesn't fit is
banked. Today and the Calendar show a note ("Xh of extra hours didn't fit your shift") with **Pick a day** and
**Spread them for me**. Spreading first asks the person to check with their HR or OJT coordinator. A free day's sheet
has **Put banked hours here**; a day holding banked hours has **Move them back to the bank**. Group admins can do the
same for their members (notification `bank_placed`, activity entity `bank`). The Guide explains it under "What are
banked hours?" and the labor-law caveats under "Is moving hours to another day allowed where I work?".

