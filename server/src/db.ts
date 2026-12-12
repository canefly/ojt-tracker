import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.DATA_DIR ?? './data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR ?? './backups');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, 'ojt.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

const TERMS_V1 = `**Disclaimer**

This is a personal, non-commercial tool made by friends for friends to track OJT attendance. It is not an
official record of the company or the school. The "paper" record it shows is a helper based on the
arrangement agreed with the company; always follow what your supervisor and HR tell you.

The app is provided as is. Keep your own copy of anything important (Settings → Export).`;

const PRIVACY_V1 = `**Privacy notice**

- **What we store:** your name, username, password (hashed, never readable), profile picture, OJT logs
  (times and statuses), notes and photos you upload, and an edit history of changes.
- **Who can see it:** anyone signed in can find your name, username and picture. Members of your groups see
  your hours, progress and whether you're in today. Group admins see and can edit your times and statuses.
  **Your notes and photos are only visible to you.**
- **Where it lives:** on a private server run by the app owner, with nightly backups kept for 14 days.
- **Your control:** you can export all your data any time from Settings. Ask the app owner to delete your
  account and data.`;

const migrations: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    avatar_path TEXT,
    workplace TEXT NOT NULL CHECK (workplace IN ('government','private')),
    ojt_start_date TEXT,
    ojt_end_date TEXT,
    main_group_id INTEGER,
    is_super_admin INTEGER NOT NULL DEFAULT 0,
    settings_json TEXT NOT NULL DEFAULT '{}',
    accepted_terms_version INTEGER NOT NULL DEFAULT 0,
    accepted_privacy_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    disabled_at TEXT
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT NOT NULL,
    user_agent TEXT
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE password_resets (
    code_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_by INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE groups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    avatar_path TEXT,
    target_hours REAL NOT NULL DEFAULT 300,
    owner_id INTEGER NOT NULL REFERENCES users(id),
    settings_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE group_members (
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('member','admin')),
    joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (group_id, user_id)
  );
  CREATE TABLE group_invites (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invited_by INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    answered_at TEXT
  );
  CREATE TABLE day_logs (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('onsite','absent','class_suspension','storm_suspension','holiday')),
    real_in TEXT, real_out TEXT, original_in TEXT, original_out TEXT,
    note TEXT,
    created_by INTEGER NOT NULL, updated_by INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    deleted_at TEXT
  );
  CREATE UNIQUE INDEX day_logs_live ON day_logs(user_id, date) WHERE deleted_at IS NULL;
  CREATE TABLE notes (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (user_id, date)
  );
  CREATE TABLE photos (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    path TEXT NOT NULL,
    width INTEGER, height INTEGER, bytes INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    deleted_at TEXT
  );
  CREATE INDEX photos_user_date ON photos(user_id, date);
  CREATE TABLE calendar_events (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('holiday','special_non_working','class_suspension','storm_suspension')),
    name TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('global','group')),
    group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source IN ('api','manual')),
    external_key TEXT UNIQUE,
    created_by INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    deleted_at TEXT
  );
  CREATE INDEX calendar_events_date ON calendar_events(date);
  CREATE TABLE group_event_overrides (
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    event_id INTEGER NOT NULL REFERENCES calendar_events(id) ON DELETE CASCADE,
    disabled INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (group_id, event_id)
  );
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    actor_id INTEGER,
    target_user_id INTEGER,
    entity TEXT NOT NULL,
    entity_id TEXT,
    action TEXT NOT NULL,
    before_json TEXT, after_json TEXT,
    reason TEXT,
    is_correction INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX audit_target ON audit_log(target_user_id, entity, entity_id);
  CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    read_at TEXT
  );
  CREATE TABLE system_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  CREATE TABLE legal_documents (
    kind TEXT NOT NULL CHECK (kind IN ('terms','privacy')),
    version INTEGER NOT NULL,
    body_md TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY (kind, version)
  );
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
  `,
  `
  CREATE TABLE group_invite_links (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    code TEXT NOT NULL UNIQUE,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    expires_at TEXT,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    revoked_at TEXT
  );
  ALTER TABLE users ADD COLUMN ui_state_json TEXT NOT NULL DEFAULT '{}';
  `,
  `
  CREATE TABLE bank_placements (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    minutes INTEGER NOT NULL,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    deleted_at TEXT
  );
  CREATE INDEX bank_placements_user ON bank_placements(user_id, date);
  -- 'morning' used to mean a whole day starting at paper IN; that is now 'whole', the default.
  UPDATE users SET settings_json = json_remove(settings_json, '$.spill_shift')
    WHERE json_extract(settings_json, '$.spill_shift') = 'morning';
  `,
  `
  -- AI apps connected over MCP. Only hashes of codes and tokens are stored.
  CREATE TABLE oauth_clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    redirect_uris_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES oauth_clients(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    redirect_uri TEXT NOT NULL,
    challenge TEXT NOT NULL,
    can_write INTEGER NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE TABLE ai_grants (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT REFERENCES oauth_clients(id) ON DELETE CASCADE, -- NULL for a personal token
    name TEXT NOT NULL,
    can_write INTEGER NOT NULL,
    access_hash TEXT NOT NULL UNIQUE,
    access_expires TEXT NOT NULL,
    refresh_hash TEXT UNIQUE,
    refresh_expires TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    last_used_at TEXT
  );
  CREATE INDEX ai_grants_user ON ai_grants(user_id);
  ALTER TABLE audit_log ADD COLUMN via TEXT; -- name of the AI app, when a change came through one
  `,
];

export function migrate(beforeMigrate?: () => void) {
  const current = db.pragma('user_version', { simple: true }) as number;
  if (current >= migrations.length) return;
  if (current > 0) beforeMigrate?.();
  for (let v = current; v < migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v]);
      if (v === 0) {
        const ins = db.prepare('INSERT INTO legal_documents (kind, version, body_md) VALUES (?, 1, ?)');
        ins.run('terms', TERMS_V1);
        ins.run('privacy', PRIVACY_V1);
      }
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function nowIso() {
  return new Date().toISOString();
}
