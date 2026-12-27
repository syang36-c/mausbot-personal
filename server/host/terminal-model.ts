import { setTimeout as delay } from "node:timers/promises";
import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import { shortModelName } from "./adapters/agy-transcript.ts";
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
async function switchClaude(herdr: HerdrClient, id: string, { model, effort }: TerminalModelChoice): Promise<string | undefined> {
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
  const level = bestEffortPicker(await screen())?.effort;
  await press("s");
  let closed = 0;
  const next = await until((text) => bestEffortAsksAgain(text) ? "asks" : !bestEffortPicker(text) && ++closed > 1 && "done");
  if (next === "asks") await press("Enter");
  if (!next || !await until((text) => !bestEffortAsksAgain(text))) throw await leave("Claude Code 没有接受这个选择，没有换。");
  return level;
}

/** Changes what a terminal's AI runs on, at work or not: the turn it is in goes on. Codex and Claude Code keep it to this
 * session; Antigravity 1.6 has no such command, and makes it the default of its new conversations. */
export async function switchModel(herdr: HerdrClient, id: string, { model, effort }: TerminalModelChoice): Promise<void> {
  const agent = herdr.getAgent(id);
  if (agent?.attention === "blocked") throw conflict("它正停下来等你回答，先回答它再换模型。");
  if (!agent || agent.attention === "finished") throw conflict("这个终端已经退出，没有换模型。");
  let level = effort;
  if (agent.program === "claude") level = await switchClaude(herdr, id, { model, effort });
  else if (agent.program === "codex") await herdr.send(id, { text: ["/model", model, effort && `--reasoning=${effort}`].filter(Boolean).join(" ") });
  else if (agent.program === "antigravity") {
    if (model) await herdr.send(id, { text: `/model ${model}` });
    if (effort) await herdr.send(id, { text: `/effort ${effort}` });
  } else throw conflict("这个终端换不了模型。");
  const turn = agent.turn ?? 0, before = agent.chosenModel && turn <= agent.chosenModel.turn ? agent.chosenModel : undefined;
  await herdr.labelAgent(id, { labels: { "herdr.model": modelLabel({ model: model ?? before?.model, effort: level ?? (model ? undefined : before?.effort) }, agent.attention === "working" && !agent.helping ? turn + 1 : turn) } });
}

/** `herdr.model`: the model, the thinking level and the turn they were picked at; `-` for a part left to the engine. */
export const modelLabel = ({ model, effort }: TerminalModelChoice, turn: number): string => `${model ?? "-"} ${effort ?? "-"} ${turn}`;

export function pickedModel(label: string | undefined): ExternalAgentRecord["chosenModel"] {
  const [model, effort, turn] = label?.split(" ") ?? [];
  if (!model || !effort || !turn) return undefined;
  return { ...(model === "-" ? {} : { model, name: shortModelName(model) }), ...(effort === "-" ? {} : { effort }), turn: Number(turn) };
}
