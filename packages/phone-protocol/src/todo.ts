// The todo wire contract (todo-system-design/1-model.md §13). camelCase, instants in ms, dates and times local text.
// Fields are only ever added; every side ignores the ones it does not know.

export type TodoOp = { opId: string; at: number; kind: string; target?: { id?: string; seriesId?: string; occurrenceDate?: string; ringId?: string; attempt?: number }; fields?: object };

/** `POST /api/todos/ops`, at most 50 ops. With `batchId` they commit and undo as one; without it each on its own. */
export type TodoOpsRequest = { batchId?: string; sentAt: number; ops: TodoOp[] };

export type TodoOpResult = { opId: string; status: "applied" | "already" | "ignored" | "gone" | "stale" | "confirm" | "rejected"; code?: string; text?: string; todoId?: string;
  /** Of an `undo`: titles of up to five rows left alone because they changed since, and how many there are in all. */
  kept?: string[]; keptCount?: number };

/** How a `confirm` card was settled; a card without one can still be pressed. `count` is the rows written, `batchId`
 * undoes them as one, and `kept` names up to five rows the press left as they were. */
export type TodoCardOutcome = { kind: "applied" | "rejected" | "expired"; count: number; batchId?: string; kept?: Array<{ title: string; code: "done" | "changed" | "parent" | "gone" }> };

/** `items[].when`: only on a row that adds a to-do or changes a date or time, so `confirm` takes times for it; it holds
 * the dates a confirm will write, empty when there is none yet. */
export type TodoCard = { outcome?: TodoCardOutcome; kind: "saved" | "confirm" | "ask" | "morning" | "wrapup" | "suggest" | "takeover"; batchId?: string; date?: string; head?: string; /** A `confirm` card says why it asks by code: outside, pasted, image, said, bulk or silences. */ source?: string; why?: string; items: Array<{ todoId?: string; opId?: string; title: string; before?: string; after?: string; basis?: string; when?: { planDate?: string; planTime?: string; dueDate?: string; dueTime?: string }; section?: "due" | "review" | "heard" }> };

/** One piece of a report, ready to draw: no markdown is left in it, and `href` is always a web address. */
export type TodoReportBlock = { kind: "heading" | "text" | "item" | "code"; parts: Array<{ text: string; strong?: true; code?: true; href?: string }> };

/** Everything ringing now, never a single change: a row that is missing is taken down. */
export type TodoAlerts = { kind: "todo.alerts"; epoch: string; seq: number; hideContent: boolean; older: number;
  alerts: Array<{ id: string; attempt: number; todoId: string; seriesId?: string; occurrenceDate?: string;
    title: string; step?: string;
    /** The whole report this one is about. */
    report?: TodoReportBlock[]; dueAt: number; when: string; loud: "full" | "banner" | "alarm"; insist: boolean; once: boolean;
    shownBefore: boolean; missed: boolean; buttons: Array<{ action: string; label: string }>; open: { threadId?: string; messageId?: string; todoId: string } }>;
  yields: Array<{ id: string; attempt: number; until: number }>;
  notices: Array<{ kind: "confirm" | "wrapup" | "deadline"; key: string; text: string; messageId?: string }>;
  halted?: { reason: "restored"; count: number; backupAt: number } };

export type TodoDesktopAsk = { type: "todo.desktop.ask" };
export type TodoDesktop = { type: "todo.desktop"; ready: boolean; locked: boolean; idleMs: number; presenting: boolean };

export type TodoRing = { id: string; todoId: string; seriesId?: string; occurrenceDate?: string; kind: string; title: string; step?: string;
  wall?: string; zone?: string; dueAt?: number; sounds: number[]; loud: "full" | "banner" | "alarm"; insist: boolean; once: boolean };

export type TodoSync = { epoch: string; seq: number; full: boolean; personZone: string; serverNow: number;
  todos: object[]; series: object[]; lists: object[]; deleted: string[];
  rings: TodoRing[]; ringsThrough: string; ringsHalted?: { reason: "restored" | "paused"; until?: string };
  alerts: TodoAlerts; settings: object;
  stuck: string[];
  daily: { morningStopped: boolean; wrapupQuiet: boolean; wrapupDate?: string; card?: TodoCard };
  phones: Array<{ syncedAt: number; canRing: boolean; reason?: string; blocked: object[]; through: string }>;
  hints: Array<{ kind: "legacy_unread" | "double" | "takeover" | "migrated"; key: string; count: number; automationId?: string }>;
  results?: TodoOpResult[] };
