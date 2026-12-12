# Data model (SQLite)

SQLite in WAL mode via `better-sqlite3`. Migrations are numbered SQL files run at startup.
Dates are `TEXT 'YYYY-MM-DD'`, times `TEXT 'HH:MM'` (Asia/Manila), timestamps `TEXT` ISO-8601 UTC.

```sql
users (
  id INTEGER PK, username TEXT UNIQUE, display_name TEXT, password_hash TEXT,   -- argon2id
  avatar_path TEXT, workplace TEXT CHECK (workplace IN ('government','private')),
  ojt_start_date TEXT, ojt_end_date TEXT, main_group_id INTEGER,
  is_super_admin INTEGER DEFAULT 0, settings_json TEXT DEFAULT '{}',            -- user overrides
  accepted_terms_version INTEGER, accepted_privacy_version INTEGER,
  created_at TEXT, disabled_at TEXT
)

sessions (id TEXT PK /* random token hash */, user_id, created_at, last_seen_at, expires_at, user_agent)

password_resets (code_hash TEXT PK, user_id, created_by, expires_at, used_at)

groups (id INTEGER PK, name TEXT, avatar_path TEXT, target_hours REAL, owner_id INTEGER, created_at,
        settings_json TEXT DEFAULT '{}')   -- paper cap and lunch rules

group_members (group_id, user_id, role TEXT CHECK (role IN ('member','admin')), joined_at,
               PRIMARY KEY (group_id, user_id))

group_invites (id PK, group_id, user_id, invited_by, status TEXT /* pending|accepted|declined|cancelled */,
               created_at, answered_at)

day_logs (
  id INTEGER PK, user_id, date TEXT,
  status TEXT CHECK (status IN ('onsite','absent','class_suspension','storm_suspension','holiday')),
  real_in TEXT, real_out TEXT,
  original_in TEXT, original_out TEXT,      -- first saved values, for the correction rule
  created_by, updated_by, created_at, updated_at, deleted_at   -- one live row per (user_id, date)
)

notes (user_id, date, body TEXT, updated_at, PRIMARY KEY (user_id, date))   -- private, separate from the log

photos (id PK, user_id, date, path TEXT, width, height, bytes, created_at, deleted_at)

calendar_events (
  id PK, date TEXT, type TEXT /* holiday|special_non_working|class_suspension|storm_suspension */,
  name TEXT, scope TEXT /* global|group */, group_id INTEGER NULL,
  source TEXT /* api|manual */, created_by, created_at, deleted_at
)
group_event_overrides (group_id, event_id, disabled INTEGER, PRIMARY KEY (group_id, event_id))

audit_log (
  id PK, at TEXT, actor_id, target_user_id, entity TEXT, entity_id, action TEXT /* create|update|delete */,
  before_json TEXT, after_json TEXT, reason TEXT, is_correction INTEGER
)

meta (key TEXT PK, value TEXT)   -- last holiday refresh, last backup date

notifications (id PK, user_id, type TEXT, payload_json TEXT, created_at, read_at)

system_settings (key TEXT PK, value_json TEXT)

legal_documents (kind TEXT /* terms|privacy */, version INTEGER, body_md TEXT, published_at,
                 PRIMARY KEY (kind, version))
```

The paper record and spill are **not** stored; they come from the hours engine at read time.
Deletes are soft (`deleted_at`) so the audit trail always resolves.

## group_invite_links (migration 2)

| column | notes |
|---|---|
| id | |
| group_id | cascades with the group |
| code | 8 unambiguous characters, unique |
| created_by | user id |
| created_at, expires_at | ISO; `expires_at` null means never |
| max_uses, uses | `max_uses` null means no limit |
| revoked_at | set when an admin turns the link off |

`users.ui_state_json` (migration 2): small JSON for UI state, currently `{ toursDone: string[] }`.

## bank_placements (migration 3)

Where someone put banked hours (extra that didn't fit a morning/afternoon shift). Soft-deleted with `deleted_at`.

| column | notes |
|---|---|
| user_id | whose hours |
| date | the day they go on, `YYYY-MM-DD` |
| minutes | how many were placed (what actually fit at the time) |
| created_by | the person or a group admin |

## AI apps

- `oauth_clients`: apps that registered themselves (name, redirect addresses)
- `oauth_codes`: one-time sign-in codes, valid 5 minutes
- `ai_grants`: one row per connected app or personal token (user, can it write, token hashes, expiry, last used)
- `audit_log.via`: the AI app's name when a change came through one
