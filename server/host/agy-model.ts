// Changes what an Antigravity terminal runs on. Whatever agy 1.6 is told while it runs, `/model` and `/effort` alike, becomes
// the default of its new conversations, so its conversation is opened again on the pick, between two turns.
import type { ExternalAgentRecord, TerminalModelChoice, TerminalModelResult } from "../../shared/external-agents.ts";
import type { HerdrClient } from "./herdr-client.ts";
import type { TerminalTalk } from "./machine-facts.ts";
import { changeable, choiceLabel } from "./terminal-model.ts";
import { conflict, inOrder } from "./terminal-panel.ts";

const RETRY_MS = 30_000;
/** What the app's view of a terminal answers its program by itself: colors, places, what it is, focus and mouse reports. */
// oxlint-disable-next-line no-control-regex -- terminals answer in control sequences
const REPLY = /^\u001b(?:\[[?>]?[\d;]*[cnRIO]|\[\?[\d;]*\$y|\[<|\[M|[\]P])/;
/** agy 1.6 writes each message here as it is sent, one of several waiting for the turn to end too. */
const SENT_SCRIPT = 'date +%s%3N; tail -n 200 "$HOME/.gemini/antigravity-cli/history.jsonl"';

/** One that has messages waiting stays `working` between their turns (agy 1.6). */
const isTurnOver = ({ attention, helping, starting, canKeys }: ExternalAgentRecord) => canKeys && !starting && (attention === "idle" || attention === "done" || attention === "error" || Boolean(helping));

/** What a person pressed, Enter told from every other key, as any of those may leave words in the program's box; undefined for what
 * they did not press. */
export function keysOf(data: string): "enter" | "other" | undefined {
  return data.endsWith("\r") ? "enter" : REPLY.test(data) ? undefined : "other";
}

export function createAgyModel({ herdr, reopen, talkOf }: {
  herdr: Pick<HerdrClient, "getAgent" | "getAgents" | "getTerminal" | "labelAgent" | "sendKeys" | "resolveTerminalAddress" | "rpcCall">;
  /** Opens the conversation again, and says whether it did: not once `ready` fails, which is asked last of all. */
  reopen(agentId: string, choice: TerminalModelChoice, ready: () => boolean): Promise<boolean>;
  talkOf(agent: ExternalAgentRecord): Promise<TerminalTalk | null | undefined>;
}) {
  /** `herdr.typed`: the program a person pressed keys in, when on its machine's clock they began the words that may stand in its
   * box (NaN until that is known), and whether Enter was pressed since. */
  const typed = new Map<string, string>(), begun = new Map<string, { status?: number | null }>(), applying = new Set<string>();
  let retry: ReturnType<typeof setTimeout> | undefined, closed = false;
  const label = (id: string, labels: Record<string, string>) => herdr.labelAgent(id, { labels });
  const typedIn = (id: string) => {
    const terminal = herdr.getTerminal(id), said = typed.get(id) ?? terminal?.labels?.["herdr.typed"] ?? "";
    const [pid, since, entered] = said.split(" ").map(Number);
    return pid && pid === terminal?.foreground?.pid ? { said, pid, since: since!, entered: Boolean(entered) } : undefined;
  };
  const note = (id: string, said: string) => {
    typed.set(id, said);
    label(id, { "herdr.typed": said }).catch((error) => console.warn(`agy model: ${id}: ${String(error)}`));
  };
  /** The time on the terminal's machine, and what agy has on file as sent there. */
  const sentOn = async (id: string) => {
    const [on, local] = herdr.resolveTerminalAddress(id).split("/");
    const { stdout } = await herdr.rpcCall<{ stdout?: string }>("machine.exec", { ...(local === undefined ? {} : { on }), argv: ["sh", "-c", SENT_SCRIPT], timeout: 10 }, 12_000);
    const [now, ...lines] = Buffer.from(stdout ?? "", "base64").toString("utf8").trim().split("\n");
    return { now: Number(now), sent: lines.map((line) => JSON.parse(line) as { conversationId?: string; timestamp: number }) };
  };
  const begin = async (id: string, pid: number, entered: boolean) => {
    const own = { status: herdr.getTerminal(id)?.status_ms };
    begun.set(id, own);
    note(id, `${pid} NaN ${Number(entered)}`);
    const { now } = await sentOn(id), words = typedIn(id);
    if (begun.get(id) === own && words?.pid === pid) note(id, `${pid} ${now} ${Number(words.entered)}`);
  };

  /** Whether words typed in the app's view of the terminal may still stand in its box, which would go with the program: Enter
   * may only have taken a completion, so agy itself has to have them on file as sent. */
  const holdsWords = async (id: string): Promise<boolean> => {
    const words = typedIn(id);
    if (!words?.entered) return Boolean(words);
    const talk = await talkOf(herdr.getAgent(id)!), { sent } = await sentOn(id);
    return !talk || !sent.some(({ conversationId, timestamp }) => conversationId === talk.id && timestamp > words.since);
  };

  /** Makes the change that waits, unless its turn is not over or words would be lost; tells which. */
  const apply = async (id: string): Promise<"words" | undefined> => {
    for (;;) {
      const agent = herdr.getAgent(id), next = agent?.nextModel;
      if (closed || !next || !isTurnOver(agent)) return;
      const before = typedIn(id)?.said;
      if (await holdsWords(id)) return "words";
      const ready = () => { const now = herdr.getAgent(id); return Boolean(now?.nextModel && isTurnOver(now)) && typedIn(id)?.said === before; };
      if (await reopen(id, next, ready)) return;
    }
  };

  const look = (): void => {
    if (closed) return;
    for (const agent of herdr.getAgents()) {
      const { id, program, nextModel } = agent, words = typedIn(id);
      if (program !== "antigravity" || !nextModel || applying.has(id) || !isTurnOver(agent) || (words && !words.entered)) continue;
      applying.add(id);
      void inOrder(id, () => apply(id)).catch((error) => {
        console.warn(`agy model: ${id}: ${String(error)}`);
        clearTimeout(retry);
        retry = setTimeout(look, RETRY_MS);
        retry.unref?.();
      }).finally(() => applying.delete(id));
    }
  };

  return {
    /** Changes it now, or once the turn it is in is over; `force` is the person's word that nothing typed there is to be kept.
     * To be called in the terminal's own order. */
    async pick(id: string, { model, effort, force }: TerminalModelChoice & { force?: boolean }, now: TerminalModelChoice): Promise<TerminalModelResult> {
      const agent = changeable(herdr, id), pid = herdr.getTerminal(id)?.foreground?.pid;
      if (agent.machine !== "wsl" || !pid) throw conflict("这里的 Antigravity 不能只给这段对话换模型，没有换。");
      const ahead = agent.nextModel ?? now, next = { model: model ?? ahead.model, effort: effort ?? (model ? undefined : ahead.effort) };
      if (next.model === now.model && next.effort === now.effort) { await label(id, { "herdr.model-next": "" }); return { ok: true }; }
      if (force) {
        note(id, "");
        // herdr-core 0.1 keeps what is sent to a terminal waiting, for up to a minute, while a person's words stand in its box.
        await herdr.sendKeys(id, ["ctrl+u"]);
      } else if (await holdsWords(id)) return { ok: false, holdsWords: true };
      await label(id, { "herdr.model-next": `${choiceLabel(next)} ${pid}` });
      const takeBack = async () => { if (herdr.getAgent(id)?.nextModel) await label(id, { "herdr.model-next": "" }); };
      let kept: "words" | undefined;
      try { kept = await apply(id); } catch (error) { await takeBack().catch(() => {}); throw error; }
      if (!kept) return { ok: true };
      await takeBack();
      return { ok: false, holdsWords: true };
    },
    look,
    /** A person typed `data` in the app's own view of the terminal. */
    typed(id: string, data: string): void {
      const did = keysOf(data), pid = herdr.getAgent(id)?.program === "antigravity" ? herdr.getTerminal(id)?.foreground?.pid : undefined;
      if (!did || !pid) return;
      // Whatever else was sent there since, by a worker or from the page, took the words of before with it, and changed its status.
      const words = typedIn(id), goesOn = words && !words.entered && (did === "enter" || begun.get(id)?.status === herdr.getTerminal(id)?.status_ms);
      if (goesOn) { if (did === "enter") note(id, `${pid} ${words.since} 1`); return; }
      if (data !== "\r") void begin(id, pid, did === "enter").catch((error) => console.warn(`agy model: ${id}: ${String(error)}`));
    },
    close(): void { closed = true; clearTimeout(retry); },
  };
}
