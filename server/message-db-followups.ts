import { NAME_IN_JSON } from "./message-db-attachment-names.ts";
import { durableTransaction, prepared, preparedOn } from "./message-db.ts";
import type { WorkOrigin } from "./peer-provenance.ts";
import type { ResolvedSender, SteerQueueReason } from "../shared/wire.ts";
import type { Message } from "./store.ts";
import type { UsageTrigger } from "./usage-ledger.ts";

export interface FollowupPayload {
  text: string;
  prompt?: string;
  replyToId?: string;
  sendId?: string;
  dataContext?: Message["dataContext"];
  reason?: SteerQueueReason;
  unattended?: boolean;
  peerAsk?: Message["peerAsk"];
  mode?: "chat" | "goal";
  via?: "api" | "call";
  callId?: string;
  fromApp?: Message["fromApp"];
  pointedRefs?: Message["pointed"]; attachedPage?: true;
  sender?: ResolvedSender;
  trigger?: UsageTrigger;
  origin?: WorkOrigin;
  queuedAt?: number;
  rowId?: string; mentions?: string[];
}
export type FollowupStatus = "pending" | "dispatching" | "interrupted" | "cancelled";
export interface ChatFollowup {
  id: string;
  kind: "bot" | "channel" | "aside";
  ownerId: string;
  threadId: string;
  status: FollowupStatus;
  payload: FollowupPayload;
}

export function saveChatFollowup(followup: Omit<ChatFollowup, "status">): void {
  durableTransaction((connection) => preparedOn(connection,
    "INSERT INTO chat_followups(id, kind, owner_id, thread_id, send_id, status, payload) VALUES (?, ?, ?, ?, ?, 'pending', ?)",
  ).run(followup.id, followup.kind, followup.ownerId, followup.threadId, followup.payload.sendId ?? null, JSON.stringify(followup.payload)));
}

/** Rewrites what a line still waiting will say, keeping its place and receipt. */
export function editChatFollowupPayload(id: string, payload: FollowupPayload): void {
  durableTransaction((connection) => preparedOn(connection, "UPDATE chat_followups SET payload = ? WHERE id = ? AND status = 'pending'").run(JSON.stringify(payload), id));
}

/** Cancellation tombstones remain so a retried sendId cannot resurrect a dispatch. */
export function settleChatFollowups(ids: string[], status: FollowupStatus | null): void {
  if (!ids.length) return;
  durableTransaction((connection) => {
    const statement = preparedOn(connection, status === null
      ? "DELETE FROM chat_followups WHERE id = ?"
      : status === "cancelled"
        ? "UPDATE chat_followups SET status = ?, payload = '{\"text\":\"\"}' WHERE id = ?"
        : "UPDATE chat_followups SET status = ? WHERE id = ?");
    for (const id of ids) {
      if (status === null) statement.run(id);
      else statement.run(status, id);
    }
  });
}

/** Stored uploads the accepted follow-ups still waiting or interrupted name: their input, which a Clear must leave. */
export function followupAttachmentNames(): Set<string> {
  const rows = prepared("SELECT payload FROM chat_followups").all() as Array<{ payload: string }>;
  return new Set(rows.flatMap((row) => row.payload.match(NAME_IN_JSON) ?? []));
}

export function chatFollowups(kind?: ChatFollowup["kind"]): ChatFollowup[] {
  const rows = (kind
    ? prepared("SELECT * FROM chat_followups WHERE kind = ? ORDER BY rowid").all(kind)
    : prepared("SELECT * FROM chat_followups ORDER BY rowid").all()) as Array<{
      id: string; kind: ChatFollowup["kind"]; owner_id: string; thread_id: string; status: FollowupStatus; payload: string;
    }>;
  return rows.map((row) => ({ id: row.id, kind: row.kind, ownerId: row.owner_id, threadId: row.thread_id,
    status: row.status, payload: JSON.parse(row.payload) as FollowupPayload }));
}

export function cancelledChatFollowup(kind: ChatFollowup["kind"], ownerId: string, threadId: string, sendId: string): boolean {
  return Boolean(prepared(
    "SELECT 1 FROM chat_followups WHERE kind = ? AND owner_id = ? AND thread_id = ? AND send_id = ? AND status = 'cancelled'",
  ).get(kind, ownerId, threadId, sendId));
}
