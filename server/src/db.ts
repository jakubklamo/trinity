import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';
import { applyRestore, schema } from './backup/self-restore.ts';

mkdirSync(config.dataDir, { recursive: true });
if (applyRestore(config.dataDir)) console.log('Switched to the restored database; the previous one is trinity.db.before-restore');
export const db = new DatabaseSync(join(config.dataDir, 'trinity.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const migrations: string[] = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     username TEXT NOT NULL UNIQUE COLLATE NOCASE,
     password_hash TEXT NOT NULL,
     role TEXT NOT NULL CHECK (role IN ('admin','operator','viewer')),
     env_access INTEGER NOT NULL DEFAULT 0,
     must_change_password INTEGER NOT NULL DEFAULT 1,
     totp_secret TEXT,
     totp_pending TEXT,
     disabled INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     last_login_at INTEGER
   );
   CREATE TABLE passkeys (
     id TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     public_key BLOB NOT NULL,
     counter INTEGER NOT NULL DEFAULT 0,
     transports TEXT,
     name TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     last_used_at INTEGER
   );
   CREATE TABLE recovery_codes (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     code_hash TEXT NOT NULL,
     used_at INTEGER
   );
   CREATE TABLE sessions (
     id TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     mfa_ok INTEGER NOT NULL DEFAULT 0,
     elevated_until INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     expires_at INTEGER NOT NULL,
     ip TEXT,
     user_agent TEXT
   );
   CREATE TABLE boards (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     icon TEXT,
     position INTEGER NOT NULL DEFAULT 0,
     data TEXT NOT NULL,
     updated_at INTEGER NOT NULL
   );
   CREATE TABLE snapshots (
     id TEXT PRIMARY KEY,
     stack TEXT NOT NULL,
     kind TEXT NOT NULL,
     note TEXT,
     created_at INTEGER NOT NULL,
     created_by TEXT,
     files TEXT NOT NULL,
     images TEXT NOT NULL,
     size INTEGER NOT NULL
   );
   CREATE INDEX snapshots_stack ON snapshots(stack, created_at);
   CREATE TABLE audit (
     id INTEGER PRIMARY KEY,
     ts INTEGER NOT NULL,
     user_id INTEGER,
     username TEXT,
     action TEXT NOT NULL,
     target TEXT,
     detail TEXT,
     ip TEXT
   );
   CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  `CREATE TABLE image_updates (
     ref TEXT PRIMARY KEY,
     local_digests TEXT,
     remote_digest TEXT,
     available INTEGER NOT NULL DEFAULT 0,
     checked_at INTEGER NOT NULL,
     error TEXT,
     notified_digest TEXT
   );
   CREATE TABLE notification_channels (
     id INTEGER PRIMARY KEY,
     type TEXT NOT NULL,
     name TEXT NOT NULL,
     config TEXT NOT NULL,
     events TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 1,
     user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL,
     last_sent_at INTEGER,
     last_error TEXT
   );
   CREATE TABLE notifications (
     id INTEGER PRIMARY KEY,
     ts INTEGER NOT NULL,
     event TEXT NOT NULL,
     level TEXT NOT NULL,
     title TEXT NOT NULL,
     body TEXT,
     link TEXT
   );
   CREATE TABLE integrations (
     id INTEGER PRIMARY KEY,
     type TEXT NOT NULL,
     name TEXT NOT NULL,
     url TEXT NOT NULL,
     config TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  `ALTER TABLE users ADD COLUMN avatar_at INTEGER;
   ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}';
   ALTER TABLE users ADD COLUMN docker_access INTEGER NOT NULL DEFAULT 1;`,
  `CREATE TABLE monitors (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     type TEXT NOT NULL,
     target TEXT NOT NULL,
     config TEXT NOT NULL DEFAULT '{}',
     interval INTEGER NOT NULL DEFAULT 60,
     retries INTEGER NOT NULL DEFAULT 1,
     enabled INTEGER NOT NULL DEFAULT 1,
     group_name TEXT,
     push_token TEXT,
     position INTEGER NOT NULL DEFAULT 0,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE monitor_beats (
     id INTEGER PRIMARY KEY,
     monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
     ts INTEGER NOT NULL,
     status INTEGER NOT NULL,
     ping INTEGER,
     message TEXT
   );
   CREATE INDEX monitor_beats_idx ON monitor_beats(monitor_id, ts);
   CREATE TABLE monitor_daily (
     monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
     day TEXT NOT NULL,
     up INTEGER NOT NULL DEFAULT 0,
     down INTEGER NOT NULL DEFAULT 0,
     ping_sum INTEGER NOT NULL DEFAULT 0,
     ping_n INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (monitor_id, day)
   );
   CREATE TABLE status_pages (
     id INTEGER PRIMARY KEY,
     slug TEXT NOT NULL UNIQUE,
     title TEXT NOT NULL,
     description TEXT,
     monitors TEXT NOT NULL DEFAULT '[]',
     created_at INTEGER NOT NULL
   );
   CREATE TABLE metrics (
     ts INTEGER NOT NULL,
     key TEXT NOT NULL,
     value REAL NOT NULL,
     res INTEGER NOT NULL
   );
   CREATE INDEX metrics_idx ON metrics(key, res, ts);
   CREATE TABLE schedules (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     cron TEXT NOT NULL,
     action TEXT NOT NULL,
     enabled INTEGER NOT NULL DEFAULT 1,
     last_run INTEGER,
     last_status TEXT,
     created_by TEXT,
     created_at INTEGER NOT NULL
   );
   CREATE TABLE backup_repos (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     kind TEXT NOT NULL,
     location TEXT NOT NULL,
     password TEXT NOT NULL,
     env TEXT NOT NULL DEFAULT '{}',
     created_at INTEGER NOT NULL
   );
   CREATE TABLE devices (
     id INTEGER PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     platform TEXT,
     token_hash TEXT NOT NULL UNIQUE,
     fcm_token TEXT,
     created_at INTEGER NOT NULL,
     last_used_at INTEGER
   );`,
  `DELETE FROM notification_channels WHERE type IN ('webpush', 'fcm');
   DELETE FROM settings WHERE key IN ('vapid', 'fcm_service_account');`,
  `CREATE TABLE hosts (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     url TEXT NOT NULL,
     token TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );`,
  `CREATE TABLE templates (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     icon TEXT NOT NULL DEFAULT '',
     compose TEXT NOT NULL,
     env TEXT NOT NULL DEFAULT '',
     created_by TEXT,
     created_at INTEGER NOT NULL
   );`,
  `CREATE TABLE image_scans (
     image_id TEXT PRIMARY KEY,
     ref TEXT NOT NULL,
     scanned_at INTEGER NOT NULL,
     counts TEXT NOT NULL,
     vulns TEXT NOT NULL,
     error TEXT
   );`,
  `ALTER TABLE users ADD COLUMN oidc_sub TEXT;
   CREATE UNIQUE INDEX users_oidc_sub ON users(oidc_sub) WHERE oidc_sub IS NOT NULL;`,
  `ALTER TABLE users ADD COLUMN shell_access INTEGER NOT NULL DEFAULT 0;`,
  // backups that were due while Trinity was off run after it starts
  `ALTER TABLE schedules ADD COLUMN catch_up INTEGER NOT NULL DEFAULT 0;
   UPDATE schedules SET catch_up = 1 WHERE json_extract(action, '$.type') = 'backup';`,
  `CREATE TABLE git_repos (
     id INTEGER PRIMARY KEY,
     folder TEXT NOT NULL UNIQUE,
     url TEXT NOT NULL,
     branch TEXT NOT NULL,
     token TEXT NOT NULL DEFAULT '',
     insecure INTEGER NOT NULL DEFAULT 0,
     pull_on_update INTEGER NOT NULL DEFAULT 1,
     head TEXT,
     behind INTEGER NOT NULL DEFAULT 0,
     checked_at INTEGER,
     error TEXT,
     told TEXT,
     created_at INTEGER NOT NULL
   );
   ALTER TABLE snapshots ADD COLUMN git_commit TEXT;`,
  // the summary is off until someone turns it on; then every existing channel gets it
  `UPDATE notification_channels SET events = json_insert(events, '$[#]', 'digest');`,
];

schema.version = migrations.length;
db.exec('CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)');
const row = db.prepare('SELECT v FROM schema_version').get() as { v: number } | undefined;
let current = row?.v ?? 0;
if (!row) db.prepare('INSERT INTO schema_version (v) VALUES (0)').run();
for (; current < migrations.length; current++) {
  db.exec('BEGIN');
  try {
    db.exec(migrations[current]);
    db.prepare('UPDATE schema_version SET v = ?').run(current + 1);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const settings = {
  get<T>(key: string, fallback: T): T {
    const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return r ? (JSON.parse(r.value) as T) : fallback;
  },
  set(key: string, value: unknown) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  },
};

/** How long the audit log is kept; 0 = for ever. */
export const auditDays = () => settings.get('audit_days', 365);
export function pruneAudit(now = Date.now()) {
  if (auditDays()) db.prepare('DELETE FROM audit WHERE ts < ?').run(now - auditDays() * 86_400_000);
}
export function audit(a: { userId?: number; username?: string; action: string; target?: string; detail?: unknown; ip?: string }) {
  db.prepare('INSERT INTO audit (ts, user_id, username, action, target, detail, ip) VALUES (?,?,?,?,?,?,?)').run(
    Date.now(), a.userId ?? null, a.username ?? null, a.action, a.target ?? null,
    a.detail === undefined ? null : typeof a.detail === 'string' ? a.detail : JSON.stringify(a.detail), a.ip ?? null,
  );
}
