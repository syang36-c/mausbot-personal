import type { DatabaseSync } from "node:sqlite";

export function ensureCommandReceipts(db: DatabaseSync): void {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'command_receipts_thread'").get()) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS command_receipts (
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      at INTEGER NOT NULL,
      result TEXT NOT NULL,
      PRIMARY KEY (kind, key)
    );
    UPDATE command_receipts
       SET result = json_object('threadId', substr(key, 1, instr(key, ':') - 1), 'messageId', json_extract(result, '$.id'))
     WHERE kind IN ('digest.append', 'digest.files', 'hook.ingest') AND instr(key, ':') > 1
       AND json_valid(result) AND json_type(result, '$.id') = 'text';
    DELETE FROM command_receipts
     WHERE kind IN ('digest.append', 'digest.files', 'hook.ingest') AND json_valid(result)
       AND json_type(result, '$.messageId') = 'text'
       AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_id = json_extract(result, '$.threadId') AND id = json_extract(result, '$.messageId'));
    CREATE INDEX IF NOT EXISTS command_receipts_thread ON command_receipts(json_extract(result, '$.threadId'))
      WHERE json_valid(result) AND json_type(result, '$.messageId') = 'text';
  `);
}
