import { setTimeout as delay } from "node:timers/promises";
import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import { argsModel, type ResumableProgram } from "./agent-resume.ts";
import { shortModelName, type ModelSeen } from "./adapters/agy-transcript.ts";
import type { ChangedThere } from "./adapters/claude-codex-sessions.ts";
import type { HerdrClient } from "./herdr-client.ts";
import { conflict } from "./terminal-panel.ts";

const REDRAW_MS = 100;
const REDRAW_READS = 20;
const OPENS_PICKER = "/model";
const MOST_EFFORTS = 8;

const MORE = "More models";

/** Claude Code 2.1's `/model` picker as its screen shows it, or null while it is closed. A row is a model's name and a few words on
 * it; an account may list "Opus" and name the version in the words. Older models are folded away under one row. */
function bestEffortPicker(screen: string): { rows: string[]; at: number; folded: boolean; effort?: string } | null {
  const list = screen.slice(screen.lastIndexOf("Select model"));
  if (!list.startsWith("Select model") || !/↑\/↓ to navigate\b.*\besc to cancel\b/.test(list)) return null;
  const rows = [...list.matchAll(/^\s*(❯)?\s*(?:\d+\.|([▸▾]))\s+(\S.*)$/gm)];
  const effort = /(\S+) effort\b.*←\/→/.exec(list)?.[1]?.toLowerCase();
  return {
    rows: rows.map(([, , , text]) => { const [name = "", words = ""] = text!.replace(" ✔", "").split(/\s{2,}/); return /\d/.test(name) ? name : words.includes(" · ") && !name.startsWith("Default") ? words.split(" · ")[0]! : name; }),
    at: rows.findIndex(([, here]) => here), folded: rows.some(([, , fold]) => fold === "▸"), ...(effort ? { effort } : {}),
  };
}

/** Its second question, on a conversation already under way: the answer that changes the model is the one it starts on. */
const bestEffortAsksAgain = (screen: string) => /^\s*1\.\s+Yes, switch to /.test([...screen.matchAll(/^\s*❯(.*)$/gm)].at(-1)?.[1] ?? "");

/** Claude Code's `/model NAME` and Enter in its picker make the model the default of every new session; `s` there does not.
 * So the picker is worked key by key, each step read off the screen: a sent `/model` can get an Enter too many. */
async function switchClaude(herdr: HerdrClient, id: string, { model, effort }: TerminalModelChoice): Promise<void> {
  const screen = async () => (await herdr.getDetail(id, { lines: 0 }))?.screenText ?? "";
  const press = (...keys: string[]) => herdr.sendKeys(id, keys);
  const until = async <T>(read: (screen: string) => T | null | undefined | false): Promise<T | undefined> => {
    for (let tries = 0; tries < REDRAW_READS; tries++) {
      const found = read(await screen());
      if (found) return found;
      await delay(REDRAW_MS);
    }
  };
  await press(...OPENS_PICKER);
  // Its box is the last `❯`: the ones above are messages sent before.
  const typed = await until((text) => { const box = [...text.matchAll(/^\s*❯(.*)$/gm)].at(-1)?.[1]?.trim(); return box?.endsWith(OPENS_PICKER) && box; });
  if (typed !== OPENS_PICKER) {
    await press(...Array<string>(OPENS_PICKER.length).fill("Backspace"));
    throw conflict("终端的输入框里还有没发出的字，没有换模型。先把它发出去或清空。");
  }
  await press("Enter");
  const picker = await until(bestEffortPicker);
  if (!picker) throw conflict("Claude Code 没有打开模型选单，没有换。");
  const leave = async (why: string) => {
    // Its second question goes back to the picker. With nothing open, Escape would stop the turn it is in.
    if (bestEffortAsksAgain(await screen())) {
      await press("Escape");
      await until((text) => !bestEffortAsksAgain(text));
    }
    if (bestEffortPicker(await screen())) await press("Escape");
    return conflict(why);
  };
  if (model) {
    const name = shortModelName(model);
    const goTo = async (wanted: string) => {
      const now = bestEffortPicker(await screen()), row = now?.rows.indexOf(wanted) ?? -1;
      if (!now || row < 0 || now.at < 0) throw await leave(`Claude Code 的选单里没有 ${name}，没有换。`);
      if (row !== now.at) await press(...Array<string>(Math.abs(row - now.at)).fill(row > now.at ? "Down" : "Up"));
      if (!await until((text) => bestEffortPicker(text)?.at === row)) throw await leave("没能选中这个模型，没有换。");
    };
    if (!picker.rows.includes(name) && picker.folded) {
      await goTo(MORE);
      await press("Enter");
      await until((text) => bestEffortPicker(text)?.folded === false);
    }
    await goTo(name);
  }
  for (let tries = 0; effort; tries++) {
    const now = bestEffortPicker(await screen())?.effort;
    if (now === effort) break;
    if (!now || tries === MOST_EFFORTS) throw await leave("这个模型没有这一档思考强度，没有换。");
    await press("Right");
    await until((text) => bestEffortPicker(text)?.effort !== now);
  }
  await press("s");
  let closed = 0;
  const next = await until((text) => bestEffortAsksAgain(text) ? "asks" : !bestEffortPicker(text) && ++closed > 1 && "done");
  if (next === "asks") await press("Enter");
  if (!next || !await until((text) => !bestEffortAsksAgain(text))) throw await leave("Claude Code 没有接受这个选择，没有换。");
}

/** The terminal, unless its model cannot be changed now. */
export function changeable(herdr: Pick<HerdrClient, "getAgent">, id: string): ExternalAgentRecord {
  const agent = herdr.getAgent(id);
  if (agent?.attention === "blocked") throw conflict("它正停下来等你回答，先回答它再换模型。");
  if (!agent || agent.attention === "finished") throw conflict("这个终端已经退出，没有换模型。");
  return agent;
}

/** Changes what Claude Code or Codex runs on in this conversation alone, at work or not: the turn it is in goes on. */
export async function switchModel(herdr: HerdrClient, id: string, { model, effort }: TerminalModelChoice, now: RunsOn): Promise<void> {
  const agent = changeable(herdr, id);
  if (agent.program === "claude") await switchClaude(herdr, id, { model, effort });
  else if (agent.program === "codex") await herdr.send(id, { text: ["/model", model, effort && `--reasoning=${effort}`].filter(Boolean).join(" ") });
  else throw conflict("这个终端换不了模型。");
  const turn = agent.turn ?? 0;
  await herdr.labelAgent(id, { labels: { "herdr.model": modelLabel({ model: model ?? now.model, effort }, agent.attention === "working" && !agent.helping ? turn + 1 : turn) } });
}

/** What a terminal's AI runs on; `unknown` when nothing on record tells its model. */
export interface RunsOn extends TerminalModelChoice { name?: string; unknown?: true }

/** `herdr.model`: the model, the thinking level, the turn they were picked at and when, in ms; `-` for a part left to the engine. */
export const modelLabel = (choice: TerminalModelChoice, turn: number): string => `${choiceLabel(choice)} ${turn} ${Date.now()}`;

export const choiceLabel = ({ model, effort }: TerminalModelChoice): string => `${model ?? "-"} ${effort ?? "-"}`;
function labelledChoice(label: string | undefined): ExternalAgentRecord["nextModel"] {
  const [model, effort] = label?.split(" ") ?? [];
  return model && effort ? { ...(model === "-" ? {} : { model, name: shortModelName(model) }), ...(effort === "-" ? {} : { effort }) } : undefined;
}

/** `herdr.model-next`: the model and the thinking level, as in `herdr.model`, that the program `pid` changes to once its turn is over. */
export function nextChoice(label: string | undefined, pid: number | undefined): ExternalAgentRecord["nextModel"] {
  return pid !== undefined && Number(label?.split(" ")[2]) === pid ? labelledChoice(label) : undefined;
}

export function pickedModel(label: string | undefined): ExternalAgentRecord["chosenModel"] {
  const choice = labelledChoice(label), [, , turn, at] = label?.split(" ") ?? [];
  return choice && turn ? { ...choice, turn: Number(turn), ...(at ? { at: Number(at) } : {}) } : undefined;
}

/** What the next message to a terminal's AI runs on, by whatever is on record last: its program's start, its session file, or a
 * pick in the app, which stands until a later turn has run. `unknown` when what is on record is older than what may have changed
 * it, and nothing at all when nothing was said yet and the program was left to the default of new conversations. */
export function modelInUse({ program, turn = 0, picked, args = [], startedAt = 0, used, switched, changed, unread }: {
  program: ResumableProgram; turn?: number; picked?: ExternalAgentRecord["chosenModel"];
  /** How its program was started, and when. */
  args?: readonly string[]; startedAt?: number;
  /** The model of its last request, the one Codex says it was set to, and a change made there that nothing names. */
  used?: ModelSeen; switched?: ModelSeen; changed?: ChangedThere;
  /** Its conversation could not be told, or the session file not read. */
  unread?: boolean;
}): RunsOn {
  const at = (each: { at?: number } | undefined) => each?.at ?? 0;
  const since = <T extends { at?: number }>(each?: T) => (each && at(each) >= startedAt ? each : undefined);
  const own = unread ? {} : argsModel(program, args);
  const seen = [since(used), since(switched)].reduce((a, b) => (a && b ? (at(a) > at(b) ? a : b) : a ?? b))
    ?? (own.model ? { ...own, model: own.model, name: shortModelName(own.model) } : undefined);
  const pick = since(picked) && turn <= picked!.turn && at(switched) <= at(picked) ? picked : undefined;
  const changedSince = (when: number | undefined, told: boolean) => when !== undefined && when >= startedAt && !(told && at(pick) >= when);
  const effort = changedSince(changed?.effort, Boolean(pick)) ? undefined : pick?.effort ?? (pick?.model ? undefined : seen ? seen.effort : own.effort);
  const on = pick?.model ? { model: pick.model, name: pick.name } : seen && { model: seen.model, name: seen.name };
  if (changedSince(changed?.model, Boolean(pick?.model)) || (!on && (turn > 0 || used || switched || unread))) return { unknown: true, ...(effort ? { effort } : {}) };
  return { ...on, ...(effort ? { effort } : {}) };
}
