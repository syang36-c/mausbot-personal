import { isAiProgram, PASTE_WRAPPER, stepSpeaker, type ExternalAgentRecord, type ExternalAgentStep } from "./external-agents.ts";

/** Where a row stands, in the order rows come. `answered`: a question the person has spoken after; `before`: queued in a list
 * written before a worker it does not name was started; `other`: a terminal of the coordinator's that is no task. */
export type OverviewState = "decide" | "doing" | "install" | "unclear" | "queued" | "answered" | "before" | "done" | "other";
const ORDER: OverviewState[] = ["decide", "doing", "install", "unclear", "queued", "answered", "before", "done", "other"];

export interface OverviewRow {
  /** No two rows of an overview have the same. */
  key: string;
  /** Empty for a worker nobody named: its terminal's own title stands for it. */
  name: string;
  state: OverviewState;
  /** Why nobody is on it: its worker failed, is gone, or left a shell; or the list says it is being done and no terminal is. */
  trouble?: "error" | "lost" | "shell" | "nobody";
  /** Its worker's turn is over. */
  stopped?: true;
  /** A question of the list's, answered on its row in the words of `externalAgents.coordinator.answer`. */
  asks?: true;
  note?: string;
  details?: string;
  options?: string[];
  /** The `id` of the terminal on it. */
  worker?: string;
  /** How many terminals that one started are open. */
  helpers?: number;
  /** The first sentence of what the worker last said. */
  progress?: string;
}

/** `GET /api/external-agents/:id/overview`: what a space's coordinator has in hand. What is being done is read off the
 * terminals; the rest is the list the coordinator keeps, which anything that happened after it was written overrules. */
export interface CoordinatorOverview {
  goal: string;
  rows: OverviewRow[];
  decisions: string[];
  /** When the coordinator last wrote its list; absent when it has none. */
  writtenAt?: string;
  /** The list could not be read just now, so the rows are only what the terminals say. */
  unread?: true;
}

type ListState = "decide" | "install" | "doing" | "unclear" | "queued" | "done";
interface ListTask { name: string; state: ListState; note?: string; details?: string; options?: string[] }

const STATES = new Map<string, ListState>([
  ["等你定", "decide"], ["待安装", "install"], ["排队", "queued"], ["已完成", "done"],
  // Ways a coordinator writes them that its rules do not name.
  ["正在做", "doing"], ["需要你定", "decide"], ["待定", "decide"], ["进行中", "doing"], ["在做", "doing"], ["待办", "queued"], ["", "queued"],
  ["完成", "done"], ["已安装", "done"], ["已装好", "done"], ["x", "done"], ["X", "done"], ["✓", "done"], ["√", "done"], ["✅", "done"],
]);
const ITEM = /^(?:[-*+]\s+|\d+[.)]\s+|\d+、\s*)(.+)$/;

/** Reads the list a space's coordinator keeps (its format is set in ~/.config/herdr-core/coordinator.md). */
export function parseCoordinatorList(markdown: string): { goal: string; tasks: ListTask[]; decisions: string[] } {
  const list: ReturnType<typeof parseCoordinatorList> = { goal: "", tasks: [], decisions: [] };
  let deciding = false;
  let above: ListTask | undefined;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const item = ITEM.exec(line)?.[1];
    if (item) {
      const tagged = /^\[([^\]]*)\]\s*(.+)$/.exec(item);
      const state = tagged ? STATES.get(tagged[1]!.trim()) : undefined;
      if (above && !state && /^\s/.test(raw)) {
        if (above.state !== "decide") above.details = [above.details, item].filter(Boolean).join("\n");
        else if (!above.options?.includes(item)) above.options = [...above.options ?? [], item];
        continue;
      }
      if (deciding && !state) {
        list.decisions.push(item);
        continue;
      }
      const [name = "", ...rest] = (state ? tagged![2]! : item).split(" · ").map((part) => part.trim()).filter(Boolean);
      above = { name, state: state ?? "unclear", ...(rest.length ? { note: rest.join(" · ") } : {}) };
      list.tasks.push(above);
    } else if (line.startsWith("# ")) {
      list.goal ||= line.slice(2).trim();
    } else if (line.startsWith("## ")) {
      deciding = line.slice(3).trim() === "决定";
      above = undefined;
    } else if (above && line && /^\s/.test(raw)) {
      above.details = [above.details, line].filter(Boolean).join("\n");
    }
  }
  return list;
}

/** The terminals a coordinator started, or that were started for its space by one that is gone, each with the terminals it
 * started in turn. `task`: it is an AI or was given a name, so it is on something; a plain command without a name is not. */
export function coordinatorWorkers(lead: ExternalAgentRecord, terminals: readonly ExternalAgentRecord[]): { worker: ExternalAgentRecord; helpers: ExternalAgentRecord[]; task: boolean }[] {
  const open = new Set(terminals.map(({ id }) => id));
  const helpersOf = (id: string, seen = new Set([id])): ExternalAgentRecord[] => terminals.flatMap((each) =>
    (each.parent !== id || seen.has(each.id) ? [] : [each, ...helpersOf(each.id, seen.add(each.id))]));
  return terminals
    .filter(({ id, source, coordinator, parent, space }) => source === "herdr" && !coordinator && id !== lead.id && parent !== undefined
      && (parent === lead.id || (space !== undefined && space === lead.space && !open.has(parent))))
    .map((worker) => ({ worker, helpers: helpersOf(worker.id), task: Boolean(worker.named) || isAiProgram(worker.program) }));
}

export interface OverviewFacts {
  coordinator: ExternalAgentRecord;
  /** Every other open terminal. */
  terminals: readonly ExternalAgentRecord[];
  /** The coordinator's list and when it was written, in ms; absent when it has none. */
  list?: { text: string; writtenAt: number } | undefined;
  /** The coordinator's conversation, or the end of it. */
  steps: readonly ExternalAgentStep[];
  /** Workers that are no longer open, by the name they had, and when each was first missed, in ms. */
  lost: readonly { name: string; at: number }[];
  now: number;
}

/** A terminal shows a shell while the AI in it starts. */
const STARTING_MS = 60_000;
/** What an answer given on a question's own row begins with, around the question's name, in each language the desktop and the
 * phone send it in (`externalAgents.coordinator.answer`). */
const ANSWER_FORMS = [["答“", "”："], ["答「", "」："], ["On “", "”: "]] as const;
const FOLDERS = /(?<![\w:/\\.])(?:~|[A-Za-z]:)?[\\/](?:[\w.@%+-]+[\\/])+(?=[\w.@%+-])/g;
const TERMINAL_COMMAND = /`hc [^`]*`|\bhc send \S+(?: "[^"]*")?/g;
const SENTENCE = /^.+?(?:[。！？!?]|\.(?=\s|$))/;

/** A worker's words to its coordinator, without the folders and commands that say nothing to the person. */
export const plainSaid = (said: string): string => said.replace(TERMINAL_COMMAND, "").replace(FOLDERS, "").replace(/[^\S\n]+/g, " ").trim();

const firstSentence = (said: string): string => { const plain = plainSaid(said).replace(/\s+/g, " "); return SENTENCE.exec(plain)?.[0] ?? plain; };

export function coordinatorOverview({ coordinator, terminals, list, steps, lost, now }: OverviewFacts): CoordinatorOverview {
  const { goal, tasks, decisions } = parseCoordinatorList(list?.text ?? "");
  const since = list?.writtenAt ?? 0;
  const workers = coordinatorWorkers(coordinator, terminals);
  const things = workers.filter(({ task }) => task);
  const named = (name: string) => things.filter(({ worker }) => worker.named && worker.title.trim() === name);
  const missed = new Set(lost.filter(({ at, name }) => at > since && named(name).length === 0).map(({ name }) => name));
  const isListed = (name: string) => tasks.some((task) => task.state !== "decide" && task.name === name);
  const isBusy = ({ attention }: ExternalAgentRecord) => attention === "working" || attention === "blocked" || attention === "error";
  const hasStopped = ({ attention, turn = 0 }: ExternalAgentRecord) => attention === "done" || (attention === "idle" && turn > 0);

  // A worker started since the list was written that it does not name may be on anything the list still queues.
  const queued = things.some(({ worker }) => Date.parse(worker.startedAt ?? "") > since && !(worker.named && isListed(worker.title.trim()))) ? "before" : "queued";

  const said = steps.flatMap((step) => (step.role === "user" && Date.parse(step.timestamp ?? "") > since && stepSpeaker(step).by === "person"
    ? [(step.content || step.summary).replace(PASTE_WRAPPER, "").trim()] : []));
  const answers = (text: string, name: string) => ANSWER_FORMS.some(([before, after]) => text.startsWith(`${before}${name}${after}`));
  const questions = tasks.filter((task) => task.state === "decide");
  const spoken = said.some((text) => !questions.some(({ name }) => answers(text, name)));

  const rows: OverviewRow[] = [], shown = new Set<string>(), keys = new Map<string, number>();
  const keyOf = (name: string) => { const nth = keys.get(name) ?? 0; keys.set(name, nth + 1); return nth ? `list:${name}:${nth}` : `list:${name}`; };
  const on = ({ worker, helpers }: (typeof workers)[number]) => ({ worker: worker.id, ...(helpers.length ? { helpers: helpers.length } : {}), ...(worker.said ? { progress: firstSentence(worker.said) } : {}) });

  for (const name of missed) if (!tasks.some((task) => (task.state === "install" || task.state === "done") && task.name === name)) rows.push({ key: `lost:${name}`, name, state: "doing", trouble: "lost" });
  for (const { name, state, note, details, options } of tasks) {
    const words = { ...(note ? { note } : {}), ...(details ? { details } : {}) };
    if (state === "decide") {
      if (!said.some((text) => answers(text, name))) rows.push({ key: keyOf(name), name, state: spoken ? "answered" : "decide", asks: true, ...words, ...(options ? { options } : {}) });
    } else if (state === "install" || state === "done") {
      const same = named(name);
      if (same.some(({ worker, helpers }) => isBusy(worker) || helpers.some(({ attention }) => attention === "blocked"))) continue;
      const kept = same.find(({ worker }) => !shown.has(worker.id));
      if (kept) shown.add(kept.worker.id);
      rows.push({ key: keyOf(name), name, state, ...words, ...(kept ? on(kept) : {}) });
    } else if (named(name).length === 0 && !missed.has(name)) {
      rows.push(state === "queued" ? { key: keyOf(name), name, state: queued } : state === "doing" ? { key: keyOf(name), name, state, trouble: "nobody" } : { key: keyOf(name), name, state, ...words });
    }
  }
  for (const each of workers) {
    const { worker, task } = each;
    if (shown.has(worker.id)) continue;
    const row = { key: `worker:${worker.id}`, name: worker.named ? worker.title.trim() : "", ...on(each) };
    // The one that asks is the one to open.
    const asking = [worker, ...each.helpers].find(({ attention }) => attention === "blocked");
    if (asking) rows.push({ ...row, state: "decide", worker: asking.id });
    else if (!task) rows.push({ ...row, state: "other" });
    else if (worker.attention === "error") rows.push({ ...row, state: "doing", trouble: "error" });
    else if (worker.attention !== "working" && worker.program === "shell" && now - Date.parse(worker.startedAt ?? "") > STARTING_MS) rows.push({ ...row, state: "doing", trouble: "shell" });
    else rows.push({ ...row, state: "doing", ...(hasStopped(worker) ? { stopped: true as const } : {}) });
  }
  const rank = ({ state, trouble }: OverviewRow) => ORDER.indexOf(state) * 2 + Number(!trouble);
  return { goal, rows: rows.sort((a, b) => rank(a) - rank(b)), decisions, ...(list ? { writtenAt: new Date(list.writtenAt).toISOString() } : {}) };
}
