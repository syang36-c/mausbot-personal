// The cards table in messages.db, as message-db.ts makes it when it opens the file.
import type { DatabaseSync } from "node:sqlite";

/** Additive and safe to repeat. */
export function ensureCards(db: DatabaseSync): void {
  db.exec(`
CREATE TABLE IF NOT EXISTS cards (
  no            INTEGER PRIMARY KEY AUTOINCREMENT,
  id            TEXT NOT NULL UNIQUE,
  source_key    TEXT NOT NULL UNIQUE,
  kind          TEXT NOT NULL,
  origin        TEXT NOT NULL,
  bot_id        TEXT NOT NULL,
  thread_id     TEXT NOT NULL,
  message_id    TEXT,
  automation    TEXT,
  title         TEXT NOT NULL,
  blocks        TEXT NOT NULL,
  choices       TEXT NOT NULL DEFAULT '[]',
  asks          INTEGER NOT NULL DEFAULT 0,
  state         TEXT NOT NULL DEFAULT 'open',
  show_at       INTEGER,
  job_thread_id TEXT,
  saved_at      INTEGER,
  created_at    INTEGER NOT NULL,
  closed_at     INTEGER
);
CREATE INDEX IF NOT EXISTS cards_open    ON cards(created_at) WHERE state = 'open';
CREATE INDEX IF NOT EXISTS cards_message ON cards(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cards_thread  ON cards(thread_id);
`);
}
