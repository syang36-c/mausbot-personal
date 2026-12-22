// The frame every todo card shares: its commands, its one live region and why the last press did not save.
import { useId, useState, type ReactNode } from "react";

import type { TodoCard as Card, TodoOpResult } from "../../../shared/todo";
import { ELEVATED_CARD } from "@/components/elevated";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { keptSaid, notSaved } from "@/lib/todo-capture";
import { submitTodoMany } from "@/lib/todos";
import type { LocaleKey } from "@/locales";
import { useStoreSelector } from "@/state/store-select";

export type Item = Card["items"][number];
export type Op = Parameters<typeof submitTodoMany>[0][number];

export const shell = cn("w-full max-w-[560px] animate-msg-in rounded-4xl px-4 py-3 motion-reduce:animate-none", ELEVATED_CARD);
export const ghost = "ui-button ui-button-ghost ui-button-sm shrink-0";
export const end = "shrink-0 text-[12px] font-medium leading-5 tabular-nums text-ink-tertiary";
export const heading = "text-[15px] font-semibold leading-[22px] text-ink";

/** Sends a card's commands one press at a time and keeps why the last one did not save. */
export function useCardOps() {
  const offline = !useStoreSelector((state) => state.connected);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<{ why: string; retry?: () => void } | null>(null);
  const send = async (ops: Op[], saved?: (results: TodoOpResult[]) => void, batchId?: string) => {
    setBusy(true);
    setFailed(null);
    let why: string | null = null, final = false, results: TodoOpResult[] = [];
    try {
      results = await submitTodoMany(ops, batchId);
      // A confirm also answers for each row of its card; only what was sent counts here.
      const bad = results.slice(0, ops.length).find((result) => notSaved(result));
      if (bad) { why = notSaved(bad); final = bad.status === "ignored" || bad.status === "gone"; }
    }
    catch { why = t("todos.notSaved"); }
    setBusy(false);
    if (why) setFailed({ why, retry: final ? undefined : () => void send(ops, saved, batchId) });
    else saved?.(results);
  };
  return { busy, offline, failed, send };
}

export function CardShell({ kind, headId, ops, live, children }: { kind: Card["kind"]; headId: string; ops: ReturnType<typeof useCardOps>; live?: ReactNode; children?: ReactNode }) {
  const { offline, busy, failed } = ops;
  return (
    <section data-todo-card={kind} aria-labelledby={headId} title={offline ? t("todos.offline") : undefined} className={shell}>
      {children}
      <div aria-live="polite" className="text-[12px] leading-4">
        {live}
        {offline && <p className="text-ink-secondary">{t("todos.offline")}</p>}
        {failed && <p className="text-danger">{failed.why} {failed.retry && <button type="button" disabled={busy || offline} onClick={failed.retry} className="font-semibold">{t("todos.retry")}</button>}</p>}
      </div>
    </section>
  );
}

type Outcome = NonNullable<Card["outcome"]>;
const KEPT: Record<NonNullable<Outcome["kept"]>[number]["code"], LocaleKey> = {
  done: "todos.chat.keptDone", changed: "todos.chat.kept", parent: "todos.chat.keptParent", gone: "todos.chat.keptGone",
};

/** What came of a card that waited for a press; the server writes it into the message. */
export function TodoSettledCard({ card, outcome }: { card: Card; outcome: Outcome }) {
  const head = useId();
  const ops = useCardOps();
  /** Said instead of the outcome once its undo was pressed. */
  const [undone, setUndone] = useState<string | null>(null);
  const acting = card.items.filter((item) => item.opId);
  const adds = acting.every((item) => !item.todoId);
  const text = undone ? undone
    : outcome.kind === "applied" ? t(adds ? "todos.chat.confirmed" : "todos.chat.changed", { count: outcome.count }) + (outcome.kept ?? []).map(({ title, code }) => t(KEPT[code], { title })).join("")
    : adds ? t("todos.chat.rejected", { count: acting.length }) : t("todos.chat.unchanged");
  const { batchId } = outcome;
  return (
    <CardShell kind={card.kind} headId={head} ops={ops} live={(
      <p id={head} className="flex min-h-9 items-center justify-between gap-2 text-[14px] text-ink">
        <span className="min-w-0">{text}</span>
        {batchId && outcome.count > 0 && !undone && <button type="button" disabled={ops.busy || ops.offline} onClick={() => void ops.send([{ kind: "undo", fields: { batchId } }], ([result]) => setUndone(keptSaid(result!) ?? t("todos.chat.reverted")))} className={ghost}>{t("todos.chat.undo")}</button>}
      </p>
    )} />
  );
}
