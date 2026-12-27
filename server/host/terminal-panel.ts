import { setTimeout as delay } from "node:timers/promises";
import { ACROSS, bestEffortOpenPanel, PANEL_PROGRAMS } from "../../shared/open-panel.ts";
import type { ExternalAgentDetail, ExternalAgentInterruptResult, ExternalAgentKeysResult, ExternalAgentRecord, ExternalAgentSendResult } from "../../shared/external-agents.ts";
import { extractBlockedPrompt, extractOpenMenu, type ExternalAgentPromptOption } from "../../shared/prompt-options.ts";
import { OPENS_BOX_RE, TYPING_ROW_RE } from "../../shared/prompt-card.ts";
import type { HerdrClient, HerdrSendOptions } from "./herdr-client.ts";

/** A terminal as its screen stands. Some history comes with it for a program whose conversation is not read from a file:
 * herdr-core 0.1 scrolls a full-screen program for 2 to 3 s to read its history. */
export const readTerminal = (herdr: HerdrClient, id: string): Promise<ExternalAgentDetail | null> =>
  herdr.getDetail(id, { lines: PANEL_PROGRAMS.has(herdr.getAgent(id)?.program ?? "") ? 0 : 160 });

export function conflict(message: string): Error {
  return Object.assign(new Error(message), { status: 409 });
}

/** An option's own words: "2. [ ] Green" is "green". */
const optionKey = (text: string) => text.trim().replace(/^\d{1,2}[.)]\s+/, "").replace(/^\[.\]\s+/, "").toLowerCase();

/** The options on a terminal's screen: a prompt it waits on, or a menu left open while it is not working. */
function optionsShown({ attention }: ExternalAgentRecord, screenText = ""): ExternalAgentPromptOption[] {
  if (attention === "blocked") return extractBlockedPrompt(screenText).options;
  return attention === "working" || attention === "finished" ? [] : extractOpenMenu(screenText);
}

/** A menu inside a menu leaves one level per Esc. */
const MOST_LEVELS = 4;
const REDRAW_MS = 100;
const REDRAW_READS = 20;

/** What a prompt or an open menu offers, without the row that takes typed text. */
export const offeredChoices = (agent: ExternalAgentRecord, screenText?: string): string[] =>
  optionsShown(agent, screenText).map((option) => option.label).filter((label) => !TYPING_ROW_RE.test(label));

/** A cursor menu ignores typed text, and the Enter after it confirms the highlighted row. Null leaves `text` to be typed. */
export async function pickPromptOption(herdr: HerdrClient, id: string, text: string): Promise<ExternalAgentSendResult | null> {
  const detail = await readTerminal(herdr, id);
  if (!detail) return null;
  if (detail.agent.attention === "blocked" && detail.screenText === undefined) throw conflict("读不到这个终端的屏幕，没有发送，请再试一次。");
  const options = optionsShown(detail.agent, detail.screenText);
  const wanted = optionKey(text);
  const picked = options.find((option) => optionKey(option.label) === wanted) ?? options[Number(wanted) - 1];
  if (picked?.action.type === "keys") return herdr.sendKeys(id, picked.action.keys);
  if (picked?.action.type === "send") return herdr.send(id, { text: picked.action.text, force: true });
  if (!options.some((option) => option.action.type === "keys")) return null;
  const typing = options.find((option) => TYPING_ROW_RE.test(option.label));
  if (typing?.action.type !== "keys") {
    const listed = options.map((option, index) => (/^\d/.test(option.label) ? option.label : `${index + 1}. ${option.label}`));
    throw conflict(`这里要选一项：${listed.join(" / ")}。想说别的，先点“取消”。`);
  }
  const opensBox = OPENS_BOX_RE.test(typing.label), toTypingRow = opensBox ? typing.action.keys : typing.action.keys.slice(0, -1);
  if (toTypingRow.length) await herdr.sendKeys(id, toTypingRow);
  if (opensBox) await delay(REDRAW_MS * 4);
  return null;
}

/** Whether a terminal waits for an answer, and not only until it takes in the one just given. */
export async function staysBlocked(herdr: HerdrClient, id: string): Promise<boolean> {
  const blocked = () => herdr.getAgent(id)?.attention === "blocked";
  for (let read = 0; blocked() && read < REDRAW_READS; read++) await delay(REDRAW_MS);
  return blocked();
}

/** What Claude Code 2.1 (`chat:sendNow`) and Antigravity 1.6 press to have a waiting message read. Codex 0.180 has Esc alone. */
const READ_NOW: Readonly<Record<string, string>> = { claude: "ctrl+enter", antigravity: "alt+m" };
const CODEX_RESTARTS_MS = 700;

/** Sends `text` to be read at once, or hurries it when it was sent before and waits. */
export async function sendNow(herdr: HerdrClient, id: string, text: string, waiting: boolean): Promise<ExternalAgentSendResult> {
  const { program = "", attention } = herdr.getAgent(id) ?? {};
  const type = () => herdr.send(id, { text: typedText(program, text) });
  if (attention !== "working") return waiting ? { ok: true } : type();
  if (program === "codex") {
    await herdr.interrupt(id);
    await delay(CODEX_RESTARTS_MS);
    // Codex sends a message it had not taken in yet itself, and leaves one it had without an answer.
    return waiting && herdr.getAgent(id)?.attention === "working" ? { ok: true } : type();
  }
  const sent = waiting ? { ok: true } : await type();
  if (READ_NOW[program]) await herdr.sendKeys(id, [READ_NOW[program]]);
  return sent;
}

/** The lines in Claude Code 2.1's message box as its screen shows them, or null when it shows none. */
function bestEffortClaudeBox(screen: string): string[] | null {
  const lines = screen.split(/\r?\n/);
  const [open, close] = lines.flatMap((line, at) => (ACROSS.test(line.trim()) ? [at] : [])).slice(-2);
  if (open === undefined || close === undefined || !lines[open + 1]?.startsWith("❯")) return null;
  return lines.slice(open + 1, close).map((line, at) => (at ? line : line.slice(1)).trim());
}

/** Whether nothing is typed in the box: Claude Code 2.1 names a message that waits there. */
const holdsNothing = (box: string[]) => !box.join("") || box[0] === "Press up to edit queued messages";
const BACK_READS = 2;

/** Esc. Antigravity 1.6 then puts a message that waited back in its box, where the next one would join it: Enter sends it.
 * Claude Code 2.1 puts the message it was stopped at before answering back in its box, where the next one would send it
 * again: ctrl+u deletes a line of it, or the break before one. */
async function pressStop(herdr: HerdrClient, id: string, after: (press: () => Promise<unknown>) => Promise<unknown>): Promise<ExternalAgentInterruptResult> {
  const program = herdr.getAgent(id)?.program;
  const screen = async () => (await herdr.getDetail(id, { lines: 0 }))?.screenText ?? "";
  const before = program === "antigravity" || program === "claude" ? await screen() : "";
  const result = await herdr.interrupt(id);
  if (program === "antigravity" && /to edit queued messages\b/.test(before)) await after(async () => { await delay(REDRAW_MS * 4); return herdr.sendKeys(id, ["Enter"]); });
  if (program === "claude" && holdsNothing(bestEffortClaudeBox(before) ?? ["?"])) {
    await after(async () => {
      for (let read = 0; read < BACK_READS; read++) {
        await delay(REDRAW_MS);
        const back = bestEffortClaudeBox(await screen());
        if (back && !holdsNothing(back)) return herdr.sendKeys(id, Array<string>(back.length * 2).fill("ctrl+u"));
      }
    });
  }
  return result;
}

/** Stops a terminal, after what was asked of it before. Once it works, a message asked for before is there, and the stop
 * no longer waits for herdr-core's answer to it: herdr-core 0.1 holds the answer to a send with `wait` until the turn
 * ends, and for 5 s when no turn starts. */
export function stopTerminal(herdr: HerdrClient, id: string): Promise<ExternalAgentInterruptResult> {
  const now = (press: () => Promise<unknown>) => press();
  if (!using.has(id)) return inOrder(id, () => pressStop(herdr, id, now));
  let stop: Promise<ExternalAgentInterruptResult> | undefined;
  const works = () => { const { attention, helping } = herdr.getAgent(id) ?? {}; return attention === "blocked" || (attention === "working" && !helping); };
  const inTurn = inOrder(id, async () => { if (!stop) await (stop = pressStop(herdr, id, now)); });
  const ahead = (async () => {
    while (!stop && !works()) await delay(REDRAW_MS);
    // What follows the Esc keeps its place among what is asked next, and the stop is done without it.
    return stop ??= pressStop(herdr, id, async (press) => { void inOrder(id, press).catch(() => {}); });
  })();
  return Promise.race([inTurn.then(() => stop!), ahead]);
}

const COMPLETES_AT_END = /(?:^|\s)[@$]\S+$/;
const REFUSAL_READS = 5;

/** What to type so that Enter sends `text`: Codex and Antigravity complete a file or skill named last instead. */
export function typedText(program: string | undefined, text: string): string {
  return (program === "codex" || program === "antigravity") && COMPLETES_AT_END.test(text) ? `${text} ` : text;
}

/** Why Codex 0.180 did not run the command just sent, or null. It tells its screen only, and an unknown one stays in its box. */
export async function refusedCommand(herdr: HerdrClient, id: string, text: string, working: boolean): Promise<string | null> {
  const name = /^\/\S+/.exec(text)?.[0];
  if (!name || herdr.getAgent(id)?.program !== "codex") return null;
  for (let read = 0; read < REFUSAL_READS; read++) {
    await delay(REDRAW_MS);
    const screen = ((await herdr.getDetail(id, { lines: 0 }))?.screenText ?? "").replace(/\s+/g, " ");
    if (screen.includes(`Unrecognized command '${name}'`)) {
      await herdr.sendKeys(id, ["ctrl+u"]);
      return `Codex 没有 ${name} 这个命令，没有执行。`;
    }
    // With more words it is a message to Codex, not the command.
    if (working && text.trim() === name && screen.includes(`'${name}' is disabled while a task is in progress`)) return `Codex 正在忙，${name} 要等它停下才能用，没有执行。`;
  }
  return null;
}

/** The first line of the panel a terminal has open: `/usage` moves below it. */
const openPanelTitle = async (herdr: HerdrClient, id: string): Promise<string | null> =>
  bestEffortOpenPanel((await herdr.getDetail(id, { lines: 0 }))?.screenText ?? "")?.text.split("\n", 1)[0] ?? null;

/** Presses keys in the panel `title`, and gives what is open once Esc has closed it, or `title` when it stays. */
async function pressInPanel(herdr: HerdrClient, id: string, keys: string[], title: string): Promise<{ result: ExternalAgentKeysResult; open: string | null }> {
  const result = await herdr.sendKeys(id, keys);
  let open: string | null = title;
  for (let read = 0; keys.includes("Escape") && open === title && read < REDRAW_READS; read++) {
    await delay(REDRAW_MS);
    open = await openPanelTitle(herdr, id);
  }
  return { result, open };
}

const using = new Map<string, Promise<unknown>>();

/** Runs what a person does to a terminal in the order they did it. */
export function inOrder<T>(id: string, use: () => Promise<T>): Promise<T> {
  const mine = (using.get(id) ?? Promise.resolve()).then(use, use);
  using.set(id, mine);
  const done = () => { if (using.get(id) === mine) using.delete(id); };
  mine.then(done, done);
  return mine;
}

/** Sends a command, and is done once the panel it opens is there: herdr-core 0.1 holds the answer to a send for 5 s when
 * no turn starts. */
export async function sendCommand(herdr: HerdrClient, id: string, options: HerdrSendOptions): Promise<ExternalAgentSendResult> {
  let answered = false;
  const sent = herdr.send(id, options).finally(() => { answered = true; });
  const isOpen = async () => await openPanelTitle(herdr, id) !== null;
  while (!answered) {
    await Promise.race([sent, delay(REDRAW_MS)]);
    if (!answered && await isOpen()) {
      sent.catch(() => {});
      return { ok: true, opened: true };
    }
  }
  return { ...await sent, opened: await isOpen() };
}

/** Presses keys meant for an open panel, and drops them when there is none. */
export const pressPanelKeys = async (herdr: HerdrClient, id: string, keys: string[]): Promise<ExternalAgentKeysResult> => {
  const title = await openPanelTitle(herdr, id);
  return title === null ? { ok: true } : (await pressInPanel(herdr, id, keys, title)).result;
};

/** Closes what an AI has open over its message box, such as `/model` or `/usage`: it would take a message typed now as its own
 * keys, and its Enter as a pick. False when it stays open. A prompt the terminal waits on is not closed. */
export async function closeOpenPanel(herdr: HerdrClient, id: string): Promise<boolean> {
  const agent = herdr.getAgent(id);
  if (!agent || !PANEL_PROGRAMS.has(agent.program) || agent.attention === "blocked") return true;
  let open = await openPanelTitle(herdr, id);
  for (let level = 0; open !== null && level < MOST_LEVELS; level++) {
    const title = open;
    ({ open } = await pressInPanel(herdr, id, ["Escape"], title));
    if (open === title) return false;
  }
  return open === null;
}
