import { useSyncExternalStore } from "react";
import type { Message } from "./store";

type Grant = { botId: string; name: string; tool: string };
export type ApprovalDecision =
  | { status: "sending"; button: "deny" | "allow" | "always"; grant?: never }
  | { status: "sending"; button: "retry"; grant: Grant }
  | { status: "failed"; error: string; grant?: never }
  | { status: "checking" | "pending" | "unknown"; grant: Grant; error?: string };

const decisions = new Map<string, ApprovalDecision>();
const key = (threadId: string, requestId: string) => JSON.stringify([threadId, requestId]);
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function approvalDecision(threadId: string | null, requestId?: string) {
  return threadId && requestId ? decisions.get(key(threadId, requestId)) : undefined;
}

export function useApprovalDecision(threadId: string | null, requestId?: string) {
  const read = () => approvalDecision(threadId, requestId);
  return useSyncExternalStore(subscribe, read, read);
}

export function useApprovalSending(threadId: string, requestId?: string) {
  return useApprovalDecision(threadId, requestId)?.status === "sending";
}

export function changeApprovalDecision(threadId: string, requestId: string, previous: ApprovalDecision | undefined, next: ApprovalDecision | undefined) {
  const id = key(threadId, requestId);
  if (decisions.get(id) !== previous) return false;
  if (next) decisions.set(id, next);
  else decisions.delete(id);
  for (const listener of listeners) listener();
  return true;
}

export function settleApproval(threadId: string, message: Message) {
  const card = message.card;
  if (!card?.requestId || !(card.answered || card.dismissed || card.expired)) return;
  const decision = approvalDecision(threadId, card.requestId);
  if (decision) changeApprovalDecision(threadId, card.requestId, decision, undefined);
}

export function settleApprovals({ threadId, messages }: { threadId: string; messages?: Message[] }) {
  if (decisions.size) messages?.forEach(message => settleApproval(threadId, message));
}
