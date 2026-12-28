import { isAiProgram, type ExternalAgentRecord } from "./external-agents.ts";

/** Where a row stands, in the order rows come. `stopped`: nobody is on it, `trouble` says why; `review`: its worker's turn is
 * over; `other`: a terminal of the coordinator's that is no task. */
export type OverviewState = "decide" | "stopped" | "doing" | "review" | "install" | "unclear" | "queued" | "done" | "other";
const ORDER: OverviewState[] = ["decide", "stopped", "doing", "review", "install", "unclear", "queued", "done", "other"];

/** Why nobody is on a row. `error`: its worker failed; `restart`: the computer or herdr restarted; `crash`: its program ended with
 * an error; `ended`: its terminal ended and herdr says no more; `shell`: no AI runs in its terminal; `nobody`: the list says it
 * is being done and no terminal is; `held`: a job of the flow stopped, and `note` says over what. */
export type OverviewTrouble = "error" | "restart" | "crash" | "ended" | "shell" | "nobody" | "held";

/** The steps things go through, in order. `ask`: what the person is asked before it begins. */
export const OVERVIEW_STEPS = ["ask", "do", "review", "install", "done"] as const;
export type OverviewStep = (typeof OVERVIEW_STEPS)[number];

export interface OverviewRow {
  /** No two rows of an overview have the same. */
  key: string;
  /** Empty for a worker nobody named: its terminal's own title stands for it. */
  name: string;
  state: OverviewState;
  trouble?: OverviewTrouble;
  /** The step it is at, also while it waits there or has stopped; absent where that is not known. */
  step?: OverviewStep;
  /** The `id` of the job in `items` that it is. */
  item?: string;
  /** The big thing it is part of, as the coordinator wrote it. */
  topic?: string;
  /** A question of the list's, answered on its row: the answer is sent with `about`. */
  asks?: true;
  /** What was last answered to it never reached the coordinator. */
  undelivered?: true;
  /** A question the coordinator marked as one that can wait. */
  later?: true;
  note?: string;
  details?: string;
  options?: string[];
  /** The `id` of the terminal on it. */
  worker?: string;
  /** How many terminals that one started, or that review its work, are open; of a stopped one, how many stopped with it. */
  helpers?: number;
  /** The first sentence of what the worker last said. */
  progress?: string;
  /** The ended terminals that were on it, for `putAway`. */
  gone?: string[];
  /** Those of `gone` whose conversations are on record, for `resume`. */
  resumable?: string[];
  /** The day it was done, `YYYY-MM-DD`, where the list says. */
  at?: string;
  /** Done in the last days, and the person has not looked at what is done since. */
  fresh?: true;
}

/** What is in hand of one big thing. `stuck`: stopped, or waiting for the person. */
export interface OverviewTopic {
  /** Empty for what the coordinator put under none; always the last. */
  name: string;
  doing: number;
  stuck: number;
  done: number;
}

/** An answer that counts for a question the list still holds: for the conversation to say it waits to be read, not for the list. */
export interface OverviewAnswer {
  question: string;
  /** The whole message it went as. */
  text: string;
  /** The coordinator has taken it in; until then it waits in its queue. */
  read?: true;
}

/** Where a job is. `to_review`, `to_install`: it waits for its next step; `stopped`: for the coordinator, `why` says over what. */
export const FLOW_STATES = ["writing", "to_review", "reviewing", "to_install", "installing", "done", "stopped", "cancelled"] as const;

/** A job of a space whose jobs go from writer to reviewer to installer by themselves, as `coord item` in ~/.config/herdr-core keeps it. */
export interface FlowItem {
  /** `W` and a number, never used twice in a space; the terminals on it have it as their label `herdr.item`. */
  id: string;
  title: string;
  topic?: string | undefined;
  /** One of the `kinds` of the repository's docs/agents/flow.json. */
  kind: string;
  state: (typeof FLOW_STATES)[number];
  /** Why it is stopped or waits, as a sentence for the person. */
  why?: string | undefined;
  /** It waits for an AI's quota to come back. */
  waiting?: "quota" | undefined;
  goal: string;
  dirs: string[];
  keep: string;
  accept: string;
  /** What the person was asked before it began, or why nothing was. */
  asked?: { answers: { question: string; answer: string }[] } | { why: string } | undefined;
  /** The words the person agreed with. */
  approved?: string | undefined;
  /** Only words, colours or spacing change: nobody reviews it. */
  textOnly: boolean;
  skills: string[];
  docs: string[];
  writer: "claude" | "agy";
  reviewer?: "claude" | "agy" | undefined;
  /** The review under way is by the writer's own AI, as the other's quota is used up. */
  sameEngine?: boolean | undefined;
  /** How often it was sent back, and how often reviews may do so. */
  round: number;
  cap: number;
  branch?: string | undefined;
  worktree?: string | undefined;
  commit?: string | undefined;
  /** Whom each step was given to, oldest first; `terminal` as `hc` calls it. */
  runs: { n: number; role: "write" | "review" | "install"; engine: "claude" | "agy"; terminal?: string | undefined; state: "running" | "reported" | "gone"; at: number; endedAt?: number | undefined }[];
  /** `decided`: what the worker settled for the person without asking, at most three, and only of interface work. `shots`: absolute paths
   * of pictures on the coordinator's machine. */
  report?: { summary: string; checks: string[]; decided: string[]; shots: string[]; at: number } | undefined;
  reviews: { verdict: "pass" | "fail"; findings: string; round: number; engine: "claude" | "agy"; sameEngine?: boolean | undefined; at: number }[];
  /** What the coordinator answered since it began. */
  notes?: string[] | undefined;
  /** What its writer and reviewers came upon that is no part of it. */
  outside?: string[] | undefined;
  installNote?: string | undefined;
  history: { at: number; state: string; note?: string | undefined }[];
  createdAt: number;
  updatedAt: number;
}

/** Something that happened to a job. `handed`: its writer was done with it; `fixed`: again, after it came back; `back`: a review
 * sent it back over `note`; `found`: a look into something is over; `installed`: its installer had `note` to say; `stopped`: over `note`. `reviewing`, `reviewingAgain` and
 * `installing` are told only of what goes on now. */
export interface FlowEvent {
  at: number;
  what: "handed" | "fixed" | "found" | "back" | "passed" | "installed" | "stopped" | "resumed" | "reviewing" | "reviewingAgain" | "installing";
  engine?: "claude" | "agy";
  note?: string;
  /** Reviewed by the writer's own AI, as the other's quota was used up. */
  sameEngine?: true;
}

/** A job with what its page draws worked out: the steps it goes through, and what happened to it, oldest first. */
export interface OverviewItem extends FlowItem { steps: OverviewStep[]; log: FlowEvent[] }

/** `GET /api/external-agents/:id/overview`: what a space's coordinator has in hand. What is being done is read off the
 * terminals; the rest is the list the coordinator keeps, which anything that happened after it was written overrules. */
export interface CoordinatorOverview {
  goal: string;
  rows: OverviewRow[];
  /** The questions of the list that are answered already: they are in no row until the coordinator, having read the answer, writes them down again. */
  answered?: OverviewAnswer[];
  /** Only when much is being done at once: the lines to show in place of the `doing` rows, those that need someone first. */
  topics?: OverviewTopic[];
  decisions: string[];
  /** When the coordinator last wrote its list; absent when it has none. */
  writtenAt?: string;
  /** The list could not be read just now, so the rows are only what the terminals say. */
  unread?: true;
  /** What an earlier coordinator left and this one has not taken up: nothing of it waits for the person. `carriedOn`: it was told to. */
  leftover?: { goal: string; rows: OverviewRow[]; decisions: string[]; writtenAt?: string; carriedOn?: true };
  /** The jobs of a space registered for them, oldest first; absent for any other. */
  items?: OverviewItem[];
  /** There are such jobs, but they could not be read just now. */
  itemsUnread?: true;
  /** How many old lines the coordinator has moved out of its list, read with `?archived=1`. */
  archived?: number;
  /** When the person last put something away here, while `putBack` can still undo it. */
  putAway?: string;
}

/** `GET /api/external-agents/:id/overview?archived=1`: what the coordinator moved out of its list. */
export interface ArchivedOverview { rows: OverviewRow[]; decisions: string[] }

/** `POST /api/external-agents/:id/overview`. `resume` opens the conversations of these ended terminals again and tells the
 * coordinator; `putAway` takes them, or without `gone` all of `leftover`, out of sight; `putBack` undoes the last of that; `seen`
 * says the person has looked at the `done` rows with these `keys`. */
export type OverviewAction = { action: "resume"; gone: string[] } | { action: "putAway"; gone?: string[] } | { action: "putBack" } | { action: "seen"; keys: string[] };
export interface OverviewActionResult {
  overview: CoordinatorOverview;
  /** Those that could not be opened again, by terminal `id`. */
  failed?: { id: string; reason: string }[];
  /** The coordinator could not be told. */
  untold?: true;
}

type ListState = "decide" | "install" | "doing" | "unclear" | "queued" | "done";
interface ListTask { name: string; state: ListState; topic?: string; later?: true; at?: string; note?: string; details?: string; options?: string[] }

/** The words the coordinator's rules name; any other is shown as unclear. */
const STATES = new Map<string, ListState>([["等你定", "decide"], ["待安装", "install"], ["排队", "queued"], ["已完成", "done"], ["正在做", "doing"]]);
const CAN_WAIT = "不急";
const DAY = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/;
const ITEM = /^(?:[-*+]\s+|\d+[.)]\s+|\d+、\s*)(.+)$/;

const isoDay = (day: Date): string => `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
/** A day written without its year is the last such day there was. */
function dayOf(written: string, now: number): string | undefined {
  const [, year, month, date] = DAY.exec(written) ?? [];
  if (!month) return undefined;
  const on = (inYear: number) => { const day = new Date(inYear, Number(month) - 1, Number(date)); return day.getMonth() === Number(month) - 1 ? day : undefined; };
  const tomorrow = now + 86_400_000, thisYear = new Date(tomorrow).getFullYear();
  const day = year ? on(Number(year)) : [on(thisYear), on(thisYear - 1)].find((each) => each && each.getTime() <= tomorrow);
  return day && isoDay(day);
}

/** What stands in a line's brackets: a state, and after a space the one thing that state takes. */
function readTag(tag: string, now: number): Pick<ListTask, "state" | "later" | "at"> | undefined {
  const [word = "", more, ...rest] = tag.trim().split(/\s+/), state = STATES.get(word);
  if (!state || rest.length) return undefined;
  if (more === undefined) return { state };
  if (state === "decide") return more === CAN_WAIT ? { state, later: true } : undefined;
  const at = state === "done" ? dayOf(more, now) : undefined;
  return at ? { state, at } : undefined;
}

/** Reads the list a space's coordinator keeps (its format is set in ~/.config/herdr-core/coordinator.md). */
export function parseCoordinatorList(markdown: string, now = Date.now()): { goal: string; tasks: ListTask[]; decisions: string[] } {
  const list: ReturnType<typeof parseCoordinatorList> = { goal: "", tasks: [], decisions: [] };
  let deciding = false;
  let above: ListTask | undefined;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim();
    const item = ITEM.exec(line)?.[1];
    if (item) {
      const tagged = /^\[([^\]]*)\]\s*(.+)$/.exec(item);
      const tag = tagged ? readTag(tagged[1]!, now) : undefined;
      if (above && !tag && /^\s/.test(raw)) {
        if (above.state !== "decide") above.details = [above.details, item].filter(Boolean).join("\n");
        else if (!above.options?.includes(item)) above.options = [...above.options ?? [], item];
        continue;
      }
      if (deciding && !tag) {
        list.decisions.push(item);
        continue;
      }
      const [name = "", ...parts] = (tag ? tagged![2]! : item).split(" · ").map((part) => part.trim()).filter(Boolean);
      const topic = parts.find((part) => /^#\S/.test(part)), rest = parts.filter((part) => part !== topic);
      above = { name, ...(tag ?? { state: "unclear" }), ...(topic ? { topic: topic.slice(1).trim() } : {}), ...(rest.length ? { note: rest.join(" · ") } : {}) };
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

/** Puts each that helps another under it, as far down as that goes; two that help each other stand for themselves. */
function underWhatTheyHelp<T extends { id: string; helps?: string | undefined }>(all: readonly T[]): Map<T, T[]> {
  const byId = new Map(all.map((each) => [each.id, each]));
  const under = (each: T): T => {
    const seen = new Set([each]);
    for (let at = each; ;) {
      const next = at.helps === undefined ? undefined : byId.get(at.helps);
      if (!next) return at;
      if (seen.has(next)) return each;
      seen.add(at = next);
    }
  };
  const groups = new Map(all.filter((each) => under(each) === each).map((each) => [each, [] as T[]]));
  for (const each of all) if (under(each) !== each) groups.get(under(each))!.push(each);
  return groups;
}

/** The terminals a coordinator started, or that were started for its space by one that is gone, each with the terminals it
 * started in turn and those that help with its work. `task`: it is an AI or was given a name, so it is on something; a plain
 * command without a name is not. */
export function coordinatorWorkers(lead: ExternalAgentRecord, terminals: readonly ExternalAgentRecord[]): { worker: ExternalAgentRecord; helpers: ExternalAgentRecord[]; task: boolean }[] {
  const open = new Set(terminals.map(({ id }) => id));
  const startedBy = (id: string, seen = new Set([id])): ExternalAgentRecord[] => terminals.flatMap((each) =>
    (each.parent !== id || seen.has(each.id) ? [] : [each, ...startedBy(each.id, seen.add(each.id))]));
  const workers = terminals.filter(({ id, source, coordinator, parent, space }) => source === "herdr" && !coordinator && id !== lead.id && parent !== undefined
    && (parent === lead.id || (space !== undefined && space === lead.space && !open.has(parent))));
  return [...underWhatTheyHelp(workers)].map(([worker, helping]) =>
    ({ worker, helpers: [worker, ...helping].flatMap((each) => [...(each === worker ? [] : [each]), ...startedBy(each.id)]), task: Boolean(worker.named) || isAiProgram(worker.program) }));
}

/** A named worker whose terminal ended, and not because anyone closed it. */
export interface EndedWorker {
  id: string;
  name: string;
  topic?: string;
  helps?: string;
  cause: "restart" | "crash" | "ended";
  /** In ms. */
  at: number;
  /** Which conversation it was in is on record. */
  resumable: boolean;
  /** Neither this coordinator nor a worker of its own started it. */
  former?: true;
  /** `tickets` of its record. */
  tickets?: string[];
}

/** An answer the person gave on a question's own row. */
export interface GivenAnswer {
  question: string;
  /** The whole message it went as. */
  text: string;
  /** When it was sent, in ms. */
  at: number;
  /** The coordinator it was sent to. */
  to?: string | undefined;
  /** When that one's conversation took it in, in ms. */
  readAt?: number | undefined;
  /** It never did. */
  lost?: true | undefined;
}

export interface OverviewFacts {
  coordinator: ExternalAgentRecord;
  /** Every other open terminal. */
  terminals: readonly ExternalAgentRecord[];
  /** The coordinator's list and when it was written, in ms; absent when it has none. */
  list?: { text: string; writtenAt: number } | undefined;
  lost: readonly EndedWorker[];
  /** Oldest first. */
  answers?: readonly GivenAnswer[];
  /** When this coordinator was told to go on with what an earlier one left, in ms. */
  carriedOn?: number | undefined;
  /** The keys of the `done` rows the person has looked at. */
  seen?: ReadonlySet<string>;
  /** The jobs of the space, where it is registered for them and they could be read. */
  items?: readonly FlowItem[] | undefined;
  /** The tickets whose worker ended and was put away by the person. */
  away?: ReadonlySet<string>;
  now?: number;
}

type Thing = Pick<OverviewRow, "name" | "topic">;
/** What each of `all` is part of: as it says itself, or as every other of its name that says so does. */
function topicsIn(all: readonly Thing[]): (thing: Thing) => string | undefined {
  const byName = groupBy(all.filter(({ topic }) => topic), ({ name }) => name);
  return ({ name, topic }) => { const [only, other] = topic ? [topic] : new Set(byName.get(name)?.map((each) => each.topic)); return other ? undefined : only; };
}
/** Tells whether two of `all` are one thing. A thing is told by its name; two of one name that are part of different big things are two. */
export function sameThingIn(all: readonly Thing[]): (a: Thing, b: Thing) => boolean {
  const topicOf = topicsIn(all);
  return (a, b) => a.name === b.name && topicOf(a) === topicOf(b);
}
const jobThing = ({ title, topic }: FlowItem): Thing => ({ name: title, ...(topic ? { topic } : {}) });
const doneKey = ({ name, topic = "", at = "" }: Pick<OverviewRow, "name" | "topic" | "at">): string => `done:${JSON.stringify([name, topic, at])}`;
/** Up to this many things being done are read one by one. */
const ONE_BY_ONE = 6;
const FRESH_DAYS = 3;
/** A message starts a coordinator's next turn within this, whether it found one at rest or waited for a turn to end. */
const NEXT_TURN_MS = 10_000;
/** Whether a coordinator has been at rest for so long after `at` that whatever was sent to it by then has been read or is lost. */
export const isAtRest = ({ attention, helping, updatedAt }: ExternalAgentRecord, at: number, now: number): boolean =>
  (Boolean(helping) || (attention !== "working" && attention !== "blocked")) && now - Math.max(Date.parse(updatedAt), at) >= NEXT_TURN_MS;
const FOLDERS = /(?<![\w:/\\.])(?:~|[A-Za-z]:)?[\\/](?:[\w.@%+-]+[\\/])+(?=[\w.@%+-])/g;
const TERMINAL_COMMAND = /`hc [^`]*`|\bhc send \S+(?: "[^"]*")?/g;
const SENTENCE = /^.+?(?:[。！？!?]|\.(?=\s|$))/;

/** A worker's words to its coordinator, without the folders and commands that say nothing to the person. */
export const plainSaid = (said: string): string => said.replace(TERMINAL_COMMAND, "").replace(FOLDERS, "").replace(/[^\S\n]+/g, " ").trim();

const firstSentence = (said: string): string => { const plain = plainSaid(said).replace(/\s+/g, " "); return SENTENCE.exec(plain)?.[0] ?? plain; };

function groupBy<K, T>(all: readonly T[], of: (each: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const each of all) groups.set(of(each), [...groups.get(of(each)) ?? [], each]);
  return groups;
}

/** What is done, one row a thing: what earlier rounds of it said stays in its details.
 * Those of one big thing stand together, the one done last first. */
function doneRows(tasks: readonly ListTask[]): ListTask[] {
  const newest = (a: ListTask, b: ListTask) => (b.at ?? "").localeCompare(a.at ?? "");
  const topicOf = topicsIn(tasks);
  const once = [...groupBy(tasks, (task) => JSON.stringify([task.name, topicOf(task)])).values()].map((rounds): ListTask => {
    const [last, ...before] = [...rounds].sort(newest) as [ListTask, ...ListTask[]];
    const details = [last.details, ...before.map(({ at, note, details: more }) => [[at?.slice(5), note].filter(Boolean).join(" "), more].filter(Boolean).join("\n"))].filter(Boolean).join("\n");
    const topic = topicOf(last);
    return { ...last, ...(topic ? { topic } : {}), ...(details ? { details } : {}) };
  }).sort(newest);
  return [...groupBy(once.filter(({ topic }) => topic), ({ topic }) => topic).values(), once.filter(({ topic }) => !topic)].flat();
}

/** A choice of a question without the word that marks the one its coordinator would take; the answer is the choice as it was written. */
export function choiceOf(written: string): { label: string; recommended: boolean } {
  const label = /^(.*\S)\s*[（(](?:推荐|recommended)[)）]\s*$/i.exec(written)?.[1];
  return { label: label ?? written, recommended: label !== undefined };
}

const STEP_OF: Record<OverviewState, OverviewStep | undefined> = { decide: "do", stopped: "do", doing: "do", review: "review", install: "install", queued: "do", done: "done", unclear: undefined, other: undefined };
const FLOW_STEP: Record<string, OverviewStep> = { writing: "do", to_review: "review", reviewing: "review", to_install: "install", installing: "install", done: "done" };
const FLOW_ROW: Record<FlowItem["state"], OverviewState> = { writing: "doing", to_review: "review", reviewing: "doing", to_install: "install", installing: "doing", done: "done", stopped: "stopped", cancelled: "other" };
/** Where a job was last at work by its history. */
const lastAtWork = (history: FlowItem["history"]) => history.findLast(({ state }) => state !== "stopped")?.state;

function stepsOf({ asked, kind, textOnly }: FlowItem): OverviewStep[] {
  const isAsked = asked !== undefined && "answers" in asked;
  return OVERVIEW_STEPS.filter((step) => (step === "ask" ? isAsked : step === "review" ? !textOnly && kind !== "unclear" : step !== "install" || kind !== "unclear"));
}

function logOf({ history, reviews, runs, writer, installNote }: FlowItem): FlowEvent[] {
  const doing = (role: FlowItem["runs"][number]["role"]) => { const engine = runs.findLast((run) => run.role === role)?.engine; return engine ? { engine } : {}; };
  let handed = 0;
  const moves = history.flatMap(({ at, state, note }, index): FlowEvent[] => {
    const before = lastAtWork(history.slice(0, index)), isLast = index === history.length - 1;
    if (state === "stopped" || (state === "to_review" && note)) return [{ at, what: "stopped", ...(note ? { note } : {}) }];
    if (history[index - 1]?.state === "stopped") return [{ at, what: "resumed" }];
    if (state === "done" && before === "installing") return [{ at, what: "installed", ...doing("install"), ...(installNote ? { note: installNote } : {}) }];
    if (before === "writing" && state !== "writing" && state !== "cancelled") return [{ at, what: state === "done" ? "found" : handed++ ? "fixed" : "handed", engine: writer }];
    if (state === "reviewing" && isLast) return [{ at, what: reviews.length ? "reviewingAgain" : "reviewing", ...doing("review") }];
    return state === "installing" && isLast ? [{ at, what: "installing", ...doing("install") }] : [];
  });
  const verdicts = reviews.map(({ at, verdict, findings, engine, sameEngine }): FlowEvent =>
    ({ at, engine, ...(verdict === "pass" ? { what: "passed", ...(sameEngine ? { sameEngine } : {}) } : { what: "back", note: findings }) }));
  return [...verdicts, ...moves].sort((a, b) => a.at - b.at);
}

/** The lines a coordinator moved out of its list. */
export function archivedOverview(markdown: string, now = Date.now()): ArchivedOverview {
  const { tasks, decisions } = parseCoordinatorList(markdown, now);
  return { rows: doneRows(tasks).map((task, index) => ({ key: `archived:${index}`, ...task })), decisions };
}

function topicsOf(rows: readonly OverviewRow[]): OverviewTopic[] | undefined {
  const inHand = rows.filter(({ state, asks }) => state === "doing" || state === "stopped" || (state === "decide" && !asks));
  if (rows.filter(({ state }) => state === "doing").length <= ONE_BY_ONE || !inHand.some(({ topic }) => topic)) return undefined;
  const count = (name: string, states: OverviewState[], from = inHand) => from.filter((row) => (row.topic ?? "") === name && states.includes(row.state)).length;
  return [...new Set(inHand.map(({ topic = "" }) => topic))]
    .map((name) => ({ name, doing: count(name, ["doing"]), stuck: count(name, ["stopped", "decide"]), done: name ? count(name, ["done"], [...rows]) : 0 }))
    .sort((a, b) => Number(!a.name) - Number(!b.name) || Number(b.stuck > 0) - Number(a.stuck > 0) || b.doing - a.doing);
}

export function coordinatorOverview({ coordinator, terminals, list, lost: ended, answers = [], carriedOn, seen = new Set(), items, away = new Set(), now = Date.now() }: OverviewFacts): CoordinatorOverview {
  const { goal, tasks, decisions } = parseCoordinatorList(list?.text ?? "", now);
  const since = list?.writtenAt ?? 0;
  const leadsSince = coordinator.tookOver ? 0 : Date.parse(coordinator.leadsSince ?? coordinator.startedAt ?? "") || 0;
  // A list written before this coordinator took the job is another's.
  const isLeft = since < leadsSince;
  // A job is known by its number within its space only.
  const jobsOf = ({ tickets = [], space }: Pick<ExternalAgentRecord, "tickets" | "space">) => (space === coordinator.space ? items?.filter(({ id }) => tickets.some((ticket) => ticket.split(".")[0] === id)) ?? [] : []);
  const isOver = ({ state }: FlowItem) => state === "done" || state === "cancelled";
  const inFlow = coordinatorWorkers(coordinator, terminals).map((each) => ({ ...each, jobs: [each.worker, ...each.helpers].flatMap(jobsOf) }));
  const workers = inFlow.filter(({ jobs }) => !jobs.length), things = workers.filter(({ task }) => task);
  const lost = ended.filter(({ tickets }) => !jobsOf({ tickets, space: coordinator.space }).length);
  const thingOf = ({ named: isNamed, title, topic }: ExternalAgentRecord): Thing => ({ name: isNamed ? title.trim() : "", ...(topic ? { topic } : {}) });
  const all = [...tasks, ...lost, ...things.map(({ worker }) => thingOf(worker)).filter(({ name }) => name)], isSameThing = sameThingIn(all), topicFor = topicsIn(all);
  const named = (thing: Thing) => things.filter(({ worker }) => worker.named && isSameThing(thingOf(worker), thing));
  const isListed = (thing: Thing) => tasks.some((task) => task.state !== "decide" && isSameThing(task, thing));
  const missed = [...groupBy(lost.filter((each) => named(each).length === 0 && (each.at > since || !isListed(each)) && (isLeft || each.at > since || each.at >= leadsSince)), ({ cause }) => cause).values()].flatMap((group) => [...underWhatTheyHelp(group)]);
  const topicOf = (name: string, own?: string) => { const topic = topicFor({ name, ...(own ? { topic: own } : {}) }); return topic ? { topic } : {}; };
  const isBusy = ({ attention }: ExternalAgentRecord) => attention === "working" || attention === "blocked" || attention === "error";
  const hasStopped = ({ attention, turn = 0 }: ExternalAgentRecord) => attention === "done" || (attention === "idle" && turn > 0);

  const counts = ({ at, to, readAt, lost }: GivenAnswer): boolean => {
    if (lost) return false;
    if (to !== coordinator.id) return at > since;
    return readAt === undefined || readAt >= since;
  };
  const lastAnswers = new Map(answers.map((answer) => [answer.question, answer]));
  const answered = new Map([...lastAnswers].filter(([question, answer]) => counts(answer) && tasks.some(({ state, name }) => state === "decide" && name === question)));
  const freshFrom = isoDay(new Date(now - FRESH_DAYS * 86_400_000));

  const jobs = items?.filter(({ state }) => state !== "cancelled") ?? [], isSameJob = sameThingIn([...all, ...jobs.map(jobThing)]);
  const isInFlow = (task: ListTask) => task.state !== "decide" && jobs.some((job) => isSameJob(jobThing(job), task) && (!isOver(job) || task.state !== "queued" || job.updatedAt > since));
  const own: OverviewRow[] = [], left: OverviewRow[] = [], shown = new Set<string>(), keys = new Map<string, number>();
  const fromList = isLeft ? left : own;
  const keyOf = (name: string) => { const nth = keys.get(name) ?? 0; keys.set(name, nth + 1); return nth ? `list:${name}:${nth}` : `list:${name}`; };
  const on = ({ worker, helpers }: (typeof workers)[number]) => ({ worker: worker.id, ...(helpers.length ? { helpers: helpers.length } : {}), ...(worker.said ? { progress: firstSentence(worker.said) } : {}) });

  for (const [gone, helpers] of missed) {
    const { id, name, topic, cause, at, former } = gone, together = [gone, ...helpers], resumable = together.flatMap((each) => (each.resumable ? [each.id] : []));
    if (tasks.some((task) => (task.state === "install" || task.state === "done") && isSameThing(task, gone))) continue;
    (isLeft && (former || at < leadsSince) ? left : own).push({
      key: `lost:${id}`, name, state: "stopped", trouble: cause, ...topicOf(name, topic), gone: together.map((each) => each.id),
      ...(resumable.length ? { resumable } : {}), ...(helpers.length ? { helpers: helpers.length } : {}),
    });
  }
  for (const task of [...tasks.filter(({ state }) => state !== "done"), ...doneRows(tasks.filter(({ state }) => state === "done"))]) {
    if (isInFlow(task)) continue;
    const { name, state, topic, later, at, note, details, options } = task;
    const words = { ...(note ? { note } : {}), ...(details ? { details } : {}) }, part = topicOf(name, topic);
    if (state === "decide") {
      if (!answered.has(name)) fromList.push({ key: keyOf(name), name, state: "decide", asks: true, ...(lastAnswers.get(name)?.lost ? { undelivered: true } : {}), ...part, ...(later ? { later } : {}), ...words, ...(options ? { options } : {}) });
    } else if (state === "install" || state === "done") {
      const same = named({ name, ...part });
      if (same.some(({ worker, helpers }) => isBusy(worker) || helpers.some(({ attention }) => attention === "blocked"))) continue;
      const kept = same.find(({ worker }) => !shown.has(worker.id));
      if (kept) shown.add(kept.worker.id);
      const key = state === "done" ? doneKey({ name, ...part, ...(at ? { at } : {}) }) : keyOf(name), fresh = at !== undefined && at >= freshFrom && !seen.has(key);
      fromList.push({ key, name, state, ...part, ...words, ...(at ? { at } : {}), ...(fresh ? { fresh } : {}), ...(kept ? on(kept) : {}) });
    } else if (named({ name, ...part }).length === 0 && !missed.some(([gone]) => isSameThing(gone, { name, ...part }))) {
      fromList.push({ key: keyOf(name), name, ...part, ...(state === "queued" ? { state } : state === "doing" ? { state: "stopped", trouble: "nobody" } : { state, ...words }) });
    }
  }
  for (const each of workers) {
    const { worker, helpers, task } = each;
    if (shown.has(worker.id)) continue;
    const name = worker.named ? worker.title.trim() : "", row = { key: `worker:${worker.id}`, name, ...topicOf(name, worker.topic), ...on(each) };
    // The one that asks is the one to open.
    const asking = [worker, ...helpers].find(({ attention }) => attention === "blocked");
    if (asking) own.push({ ...row, state: "decide", worker: asking.id });
    else if (!task) own.push({ ...row, state: "other" });
    else if (worker.attention === "error") own.push({ ...row, state: "stopped", trouble: "error" });
    else if (worker.attention !== "working" && worker.program === "shell") own.push({ ...row, state: "stopped", trouble: "shell" });
    else own.push({ ...row, state: hasStopped(worker) && !helpers.some(({ attention }) => attention === "working") ? "review" : "doing" });
  }
  const asking = new Map<string, string>();
  for (const { worker, helpers, jobs: on } of inFlow) {
    if (!on.length) continue;
    const row = { key: `worker:${worker.id}`, name: worker.named ? worker.title.trim() : "", ...(worker.topic ? { topic: worker.topic } : {}) };
    for (const each of [worker, ...helpers].filter(({ attention }) => attention === "blocked")) {
      const job = [...jobsOf(each), ...on].find((job) => !isOver(job));
      if (!job) own.push({ ...row, key: `worker:${each.id}`, state: "decide", worker: each.id });
      else if (!asking.has(job.id)) asking.set(job.id, each.id);
    }
    if (on.every(({ state }) => state === "cancelled") && worker.attention !== "blocked") own.push({ ...row, state: "other", worker: worker.id });
  }
  for (const job of jobs) {
    const { id, title, topic, why, waiting } = job, last = job.runs.at(-1), ticket = `${id}.${last?.n}`, isOpen = !isOver(job);
    const holds = ({ tickets, space }: Pick<ExternalAgentRecord, "tickets" | "space">) => space === coordinator.space && Boolean(tickets?.includes(ticket));
    const holder = terminals.find(holds), asks = asking.get(id), gone = holder || last?.state !== "running" ? undefined : ended.find(({ tickets }) => tickets?.includes(ticket));
    if (isOpen && !holder && last?.state === "running" && away.has(ticket)) continue;
    const key = `item:${id}`, day = job.history.findLast(({ state }) => state === "done")?.at, at = job.state === "done" && day !== undefined ? isoDay(new Date(day)) : undefined;
    const state = isOpen && asks ? "decide" : isOpen && (gone || waiting) ? "stopped" : FLOW_ROW[job.state], step = FLOW_STEP[lastAtWork(job.history) ?? ""] ?? FLOW_STEP[job.state], worker = (isOpen && asks) || holder?.id;
    own.push({
      key, item: id, name: title, state, ...(state === "stopped" ? { trouble: gone?.cause ?? "held" } : {}), ...(step ? { step } : {}), ...(topic ? { topic } : {}), ...(why ? { note: why } : {}), ...(worker ? { worker } : {}),
      ...(gone ? { gone: [gone.id], ...(gone.resumable ? { resumable: [gone.id] } : {}) } : {}), ...(at ? { at } : {}), ...(at && at >= freshFrom && !seen.has(key) ? { fresh: true } : {}),
    });
  }
  for (const row of [...own, ...left]) {
    const step = row.step ?? (row.asks ? "ask" : STEP_OF[row.state]);
    if (step) row.step = step;
  }
  const rank = ({ state, trouble, asks, later }: OverviewRow) => ORDER.indexOf(state) * 3 + (later ? 2 : Number(state === "stopped" ? trouble !== "error" : Boolean(asks)));
  const sorted = (rows: OverviewRow[]) => rows.sort((a, b) => rank(a) - rank(b));
  const topics = topicsOf(sorted(own));
  const given = [...answered.values()].map(({ question, text, readAt }): OverviewAnswer => ({ question, text, ...(readAt !== undefined ? { read: true } : {}) }));
  const withJobs = items && { items: items.map((job): OverviewItem => ({ ...job, steps: stepsOf(job), log: logOf(job) })) };
  const words = { goal, decisions, ...(list ? { writtenAt: new Date(since).toISOString() } : {}) };
  if (!isLeft) return { ...words, rows: own, ...(given.length ? { answered: given } : {}), ...(topics ? { topics } : {}), ...withJobs };
  const isOpen = left.some(({ state }) => state !== "done");
  return { goal: "", decisions: [], rows: own, ...(topics ? { topics } : {}), ...withJobs, ...(isOpen ? { leftover: { ...words, rows: sorted(left), ...(carriedOn !== undefined && carriedOn >= leadsSince ? { carriedOn: true } : {}) } } : {}) };
}
