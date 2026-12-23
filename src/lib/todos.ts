// The page's copy of the todos: pulled when the stream says something newer exists, and after each write.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { TodoItem } from "../../shared/todo-views";
import type { TodoAlerts, TodoOp, TodoOpResult, TodoSync } from "../../shared/todo";
import { listenLiveFrames } from "@/lib/live-events";
import { desktopShowsOtherServer } from "@/lib/other-server";
import { randomUuid } from "@/lib/random-uuid";
import { api, ApiError, retryRequest } from "@/state/api";

/** This page may not read the todos, so asking again changes nothing. */
const REFUSED = new Set([401, 403, 404]);

// One request waits for the one before it, so one that hangs must end.
const TIMEOUT_MS = 10_000;

export interface Todos {
  epoch: string; seq: number; personZone: string; byId: ReadonlyMap<string, TodoItem>;
  series: ReadonlyMap<string, unknown>;
  lists: Array<{ id: string; name: string }>;
  rings: TodoSync["rings"]; ringsHalted?: TodoSync["ringsHalted"]; halted?: TodoAlerts["halted"]; hints?: TodoSync["hints"];
  settings: { hideContentUntil?: string | null };
}

function merge(held: Todos | null, sync: TodoSync): Todos {
  const replace = sync.full || held?.epoch !== sync.epoch;
  const byId = new Map(replace ? [] : held!.byId);
  for (const id of sync.deleted) byId.delete(id);
  for (const todo of sync.todos as TodoItem[]) byId.set(todo.id, todo);
  const series = new Map(replace ? [] : held!.series);
  for (const each of (sync.series ?? []) as Array<{ id: string }>) series.set(each.id, each);
  for (const id of sync.deleted) series.delete(id);
  return {
    epoch: sync.epoch, seq: sync.seq, personZone: sync.personZone, byId, series,
    lists: (sync.lists ?? []) as Todos["lists"],
    rings: sync.rings ?? [], ringsHalted: sync.ringsHalted, halted: sync.alerts?.halted, hints: sync.hints,
    settings: (sync.settings ?? {}) as Todos["settings"],
  };
}

const postOps = (request: unknown, query = "") => api<TodoSync>(`/api/todos/ops${query}`, {
  timeoutMs: TIMEOUT_MS, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(request),
});

let pageRefused = false;
/** Whether the server last told this page it may not read the todos. */
export const todosRefused = () => pageRefused;

function todoClient(changed: (todos: Todos | null, unreadable: boolean, refused?: boolean) => void) {
  let held: Todos | null = null;
  let open = true;
  // One request at a time, so answers land in order and each asks from what the last one left.
  let queue: Promise<unknown> = Promise.resolve();
  const run = <T>(work: () => Promise<T>) => {
    const next = queue.then(work);
    queue = next.catch(() => {});
    return next;
  };
  const query = () => (held ? `?since=${held.seq}&epoch=${encodeURIComponent(held.epoch)}` : "");
  const take = (sync: TodoSync) => { pageRefused = false; changed((held = merge(held, sync)), false); };
  const isRefused = (error: unknown) => error instanceof ApiError && REFUSED.has(error.status);
  /** `upTo`: skip when an earlier request already brought it. */
  const read = (upTo?: number) => run(async () => {
    if (upTo !== undefined && held && held.seq >= upTo) return;
    try { take(await api<TodoSync>(`/api/todos${query()}`, { timeoutMs: TIMEOUT_MS })); }
    catch (error) { changed(held, true, (pageRefused = isRefused(error))); throw error; }
  });
  let retrying = false;
  /** At most 50 ops a request; the same `batchId` still undoes them all. Fewer results than ops: a later request did not get through. */
  const submitMany = (ops: Array<Omit<TodoOp, "opId" | "at">>, batchId?: string): Promise<TodoOpResult[]> => run(async () => {
    const at = Date.now();
    const results: TodoOpResult[] = [];
    for (let from = 0; from < ops.length; from += 50) {
      try {
        const sync = await postOps({ batchId, sentAt: at, ops: ops.slice(from, from + 50).map((op) => ({ ...op, opId: randomUuid(), at })) }, query());
        take(sync);
        results.push(...sync.results!);
      } catch (error) {
        if (!from) throw error;
        break;
      }
    }
    return results;
  });
  return {
    /** Reads now. A failure starts the one chain of retries, unless it is already going or the answer was a refusal. */
    pull: (upTo?: number) => {
      if (retrying) return void read(upTo).catch(() => {});
      retrying = true;
      retryRequest(() => open, () => read(upTo).then(
        () => { retrying = false; },
        (error: unknown) => {
          retrying = !isRefused(error) && open;
          if (!isRefused(error)) throw error;
        },
      ));
    },
    /** A failed read is tried again only while the page is open. */
    setOpen: (next: boolean) => { open = next; },
    /** Settles once the server has answered, or could not be asked. */
    reread: () => read().catch(() => {}),
    submit: async (op: Omit<TodoOp, "opId" | "at">, batchId?: string): Promise<TodoOpResult> => (await submitMany([op], batchId))[0]!,
    submitMany,
  };
}

/** What is ringing on this page's server: a window of another server hands it to the desktop app, a browser draws it. */
function followAlerts(draw: (alerts: TodoAlerts) => void, forwarded: { current: TodoAlerts | null }) {
  const desktop = window.ogb?.desktopNotifications;
  // This computer's own server reaches the desktop app without the page.
  if (desktop && !desktopShowsOtherServer()) return;
  let held: TodoAlerts | null = null;
  const stop = listenLiveFrames({
    onFrame: (frame) => {
      if (frame.kind !== "todo.alerts") return;
      const next = frame.data;
      if (held?.epoch === next.epoch && next.seq < held.seq) return;
      held = next;
      if (desktop) void desktop.todoAlerts?.((forwarded.current = next));
      else draw(next);
    },
  });
  const stopOps = desktop?.onTodoOps?.(({ requestId, request }) => {
    postOps(request).then(
      (sync) => desktop.todoOpsResult?.({ requestId, results: sync.results }),
      (error: unknown) => desktop.todoOpsResult?.({ requestId, error: error instanceof Error ? error.message : String(error) }),
    );
  });
  return () => { stop(); stopOps?.(); };
}

type TodoState = { todos: Todos | null; unreadable: boolean; refused: boolean };
const UNREAD: TodoState = { todos: null, unreadable: false, refused: false };

/** Reads now and on every change the stream names, until the returned stop. */
function followTodos(client: ReturnType<typeof todoClient>) {
  const stop = listenLiveFrames({
    onFrame: (frame) => { if (frame.kind === "todos") client.pull(frame.todoSeq); },
    onMissedFrames: () => client.pull(),
  });
  client.setOpen(true);
  client.pull();
  return () => { stop(); client.setOpen(false); };
}

export function useTodos() {
  const [{ todos, unreadable, refused }, setState] = useState<TodoState>(UNREAD);
  const [client] = useState(() => todoClient((todos, unreadable, refused = false) => setState({ todos, unreadable, refused })));
  useEffect(() => followTodos(client), [client]);
  return { todos, unreadable, refused, submit: client.submit, submitMany: client.submitMany };
}

// One copy for everything drawn in a chat: many cards, one subscription and one request.
let shared: { client: ReturnType<typeof todoClient>; stop: () => void } | null = null;
let sharedState = UNREAD;
let rereading: Promise<void> | null = null;
const watchers = new Set<() => void>();

function watchShared(changed: () => void) {
  watchers.add(changed);
  if (!shared) {
    const client = todoClient((todos, unreadable, refused = false) => {
      sharedState = { todos, unreadable, refused };
      for (const each of watchers) each();
    });
    shared = { client, stop: followTodos(client) };
  }
  return () => {
    watchers.delete(changed);
    if (watchers.size) return;
    shared?.stop();
    shared = null;
    sharedState = UNREAD;
  };
}

/** Sends one command through the shared copy when something is drawing it. */
export const submitTodo = (op: Omit<TodoOp, "opId" | "at">, batchId?: string) => (shared?.client ?? todoClient(() => {})).submit(op, batchId);
export const submitTodoMany = (ops: Array<Omit<TodoOp, "opId" | "at">>, batchId?: string) => (shared?.client ?? todoClient(() => {})).submitMany(ops, batchId);
/** The person's zone as the server last said it, else this browser's. */
export const todoZone = () => sharedState.todos?.personZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
/** One fresh read, shared by everyone who asks in the same moment. */
export const rereadTodos = () => (rereading ??= Promise.resolve().then(() => { rereading = null; return shared?.client.reread(); }));

export function useSharedTodos() {
  const state = useSyncExternalStore(watchShared, () => sharedState, () => UNREAD);
  return { ...state, submit: submitTodo };
}

/** The app shell's copy, which reads no list and only follows what is ringing. */
export function useTodoAlerts() {
  const [alerts, setAlerts] = useState<TodoAlerts | null>(null);
  const [client] = useState(() => todoClient(() => {}));
  const forwarded = useRef<TodoAlerts | null>(null);
  useEffect(() => followAlerts(setAlerts, forwarded), []);
  /** Takes what was handed to the desktop app down again; the next frame brings it back. */
  const withdraw = useCallback(() => {
    if (forwarded.current) void window.ogb?.desktopNotifications?.todoAlerts?.({ ...forwarded.current, alerts: [], notices: [], older: 0, halted: undefined });
  }, []);
  return { alerts, submit: client.submit, withdraw };
}

/** The to-dos an automation left for the person to handle or read; their own list is no news to them. */
export const reportsLeft = (todos: ReturnType<typeof useSharedTodos>["todos"]): number =>
  todos ? [...todos.byId.values()].filter((todo) => todo.state === "open" && todo.deletedAt === null && todo.sourceKey?.startsWith("report:")).length : 0;
