// The todo tables in messages.db, as message-db.ts makes them when it opens the file.
import type { DatabaseSync } from "node:sqlite";

/** Additive and safe to repeat. Enum columns carry no CHECK, so a row a newer release wrote is kept as it is. */
export function ensureTodos(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS todos (
  no              INTEGER PRIMARY KEY AUTOINCREMENT,
  id              TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  note            TEXT NOT NULL DEFAULT '',
  state           TEXT NOT NULL,
  parent_id       TEXT,
  list_id         TEXT,
  sort            REAL NOT NULL,
  plan_date       TEXT,
  plan_time       TEXT,
  plan_zone       TEXT,
  time_assumed    INTEGER NOT NULL DEFAULT 0,
  due_date        TEXT,
  due_time        TEXT,
  due_zone        TEXT,
  reminders       TEXT,
  loud            TEXT NOT NULL DEFAULT 'full',
  insist          INTEGER NOT NULL DEFAULT 0,
  once            INTEGER NOT NULL DEFAULT 0,
  ask_from        TEXT,
  series_id       TEXT,
  occurrence_date TEXT,
  source          TEXT NOT NULL,
  source_key      TEXT UNIQUE,
  links           TEXT NOT NULL DEFAULT '[]',
  rev             INTEGER NOT NULL DEFAULT 1,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  closed_at       INTEGER,
  deleted_at      INTEGER,
  UNIQUE (series_id, occurrence_date)
);
CREATE INDEX IF NOT EXISTS todos_plan   ON todos(plan_date) WHERE state = 'open' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS todos_due    ON todos(due_date)  WHERE state = 'open' AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS todos_closed ON todos(closed_at) WHERE closed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS todos_parent ON todos(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS todos_list   ON todos(list_id)   WHERE list_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS todos_trash  ON todos(deleted_at) WHERE deleted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS todo_series (
  id         TEXT PRIMARY KEY,
  rule       TEXT NOT NULL,
  start_date TEXT NOT NULL,
  template   TEXT NOT NULL,
  ends_on    TEXT,
  left_count INTEGER,
  ended_at   INTEGER,
  rev        INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS todo_lists (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort       REAL NOT NULL,
  rev        INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS todo_events (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id       TEXT NOT NULL,
  batch_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  todo_id     TEXT,
  series_id   TEXT,
  list_id     TEXT,
  ring_id     TEXT,
  at          INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  actor       TEXT NOT NULL,
  actor_ref   TEXT NOT NULL DEFAULT '{}',
  before      TEXT,
  after       TEXT,
  undoes      TEXT
);
CREATE INDEX IF NOT EXISTS todo_events_todo  ON todo_events(todo_id, seq);
CREATE INDEX IF NOT EXISTS todo_events_batch ON todo_events(batch_id);

CREATE TABLE IF NOT EXISTS todo_rings (
  id              TEXT PRIMARY KEY,
  todo_id         TEXT NOT NULL,
  series_id       TEXT,
  occurrence_date TEXT,
  kind            TEXT NOT NULL,
  def             TEXT NOT NULL,
  wall            TEXT NOT NULL,
  zone            TEXT,
  due_at          INTEGER NOT NULL,
  state           TEXT NOT NULL,
  attempt         INTEGER NOT NULL DEFAULT 0,
  closed_attempt  INTEGER,
  next_at         INTEGER,
  sent_at         INTEGER,
  shown_at        INTEGER,
  shown_on        TEXT,
  shown_attempt   INTEGER,
  answered_at     INTEGER,
  answer          TEXT,
  answered_by     TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  UNIQUE (todo_id, def, wall)
);
CREATE INDEX IF NOT EXISTS todo_rings_next ON todo_rings(next_at) WHERE state IN ('waiting', 'ringing');

CREATE TABLE IF NOT EXISTS todo_daily (
  kind       TEXT NOT NULL,
  local_date TEXT NOT NULL,
  zone       TEXT NOT NULL,
  state      TEXT NOT NULL,
  todo_ids   TEXT NOT NULL DEFAULT '[]',
  copy_id    TEXT,
  bannered   INTEGER NOT NULL DEFAULT 0,
  thread_id  TEXT,
  message_id TEXT,
  claimed_at INTEGER NOT NULL,
  sent_at    INTEGER,
  seen_at    INTEGER,
  touched_at INTEGER,
  answer     TEXT,
  reason     TEXT,
  PRIMARY KEY (kind, local_date)
);

CREATE TABLE IF NOT EXISTS todo_seen (
  todo_id    TEXT NOT NULL,
  local_date TEXT NOT NULL,
  PRIMARY KEY (todo_id, local_date)
);

CREATE TABLE IF NOT EXISTS todo_log (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  code      TEXT NOT NULL,
  todo_id   TEXT,
  ring_id   TEXT,
  thread_id TEXT,
  turn_id   TEXT,
  n         TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS todo_log_at   ON todo_log(at);
CREATE INDEX IF NOT EXISTS todo_log_todo ON todo_log(todo_id, at);

CREATE TABLE IF NOT EXISTS todo_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
  `);
}
