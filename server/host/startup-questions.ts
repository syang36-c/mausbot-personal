import { setTimeout as delay } from "node:timers/promises";
import { isCoordinatorDown, type ExternalAgentSendResult } from "../../shared/external-agents.ts";
import { bestEffortStartupQuestion, guessTakesMessages } from "../../shared/startup-question.ts";
import type { HerdrClient } from "./herdr-client.ts";

const LOOK_MS = 500;
const LOOK_LATER_MS = 5_000;
const SOON_MS = 60_000;
const READY_WITHIN_MS = 20_000;
/** One that reports has done so by then: where the reports are not set up, its message box has to do. */
const REPORTS_WITHIN_MS = 10_000;
/** An answer just given is off the screen by then. */
const ANSWERED_MS = 1_500;

/** Looks at the screens of terminals whose AI has reported nothing yet: Codex 0.180, and Claude Code 2.1 for all but the folder's
 * trust, ask on the screen alone. */
export function createStartupWatch({ unreported, read, changed }: {
  /** The addresses of those terminals, the ones found ready included. */
  unreported(): string[];
  read(address: string): Promise<string>;
  /** One began to ask, asks something else, or stopped asking. */
  changed(address: string): void;
}) {
  const ready = new Set<string>(), questions = new Map<string, string>(), since = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined, looking = false;

  const check = () => {
    if (timer || looking) return;
    const now = unreported();
    for (const address of since.keys()) if (!now.includes(address)) { since.delete(address); questions.delete(address); ready.delete(address); }
    if (now.every((address) => ready.has(address))) return;
    for (const address of now) if (!since.has(address)) since.set(address, Date.now());
    const soon = now.some((address) => !ready.has(address) && Date.now() - since.get(address)! < SOON_MS);
    timer = setTimeout(() => { timer = undefined; void look(now.filter((address) => !ready.has(address))); }, soon ? LOOK_MS : LOOK_LATER_MS);
    timer.unref?.();
  };
  const look = async (addresses: string[]) => {
    looking = true;
    await Promise.all(addresses.map(async (address) => {
      const before = questions.get(address), screen = await read(address).catch(() => null);
      if (screen === null || !since.has(address)) return;
      if (Date.now() - since.get(address)! > REPORTS_WITHIN_MS && guessTakesMessages(screen)) ready.add(address);
      const title = bestEffortStartupQuestion(screen)?.title;
      if (title === before && !ready.has(address)) return;
      if (title) questions.set(address, title); else questions.delete(address);
      changed(address);
    }));
    looking = false;
    check();
  };

  return {
    check,
    question: (address: string): string | undefined => questions.get(address),
    /** It shows its message box and never reported. */
    isReady: (address: string): boolean => ready.has(address),
    stop(): void { clearTimeout(timer); timer = undefined; since.clear(); questions.clear(); ready.clear(); },
  };
}

const refused = (message: string) => Object.assign(new Error(message), { status: 409 });

/** Holds text back until the terminal's AI takes messages. While the AI asks something, only the exact words of an option answer
 * it, and any other text is refused, forced or not. `waited`: the AI was not ready at first, and may be at work by now. */
export async function holdUntilReady(herdr: HerdrClient, id: string, text: string, force?: boolean): Promise<{ sent?: ExternalAgentSendResult; waited: boolean }> {
  const start = Date.now();
  for (let waited = false; ; waited = true) {
    const agent = herdr.getAgent(id);
    if (agent && isCoordinatorDown(agent)) throw refused("协调者没在运行，这句话没有发送。请先重新启动协调者。");
    if (!agent?.starting) return { waited };
    const question = bestEffortStartupQuestion((await herdr.getDetail(id, { lines: 0 }))?.screenText ?? "");
    const picked = question?.options.find((option) => option.label === text.trim())?.action;
    if (picked?.type === "keys") return { sent: await herdr.sendKeys(id, picked.keys), waited: false };
    const patience = question || agent.attention === "blocked" ? (force ? 0 : ANSWERED_MS) : READY_WITHIN_MS;
    if (Date.now() - start >= patience) {
      throw refused(question ? `它还没开始工作，在等你先回答：“${question.title}”。这句话没有发送。` : "它还没准备好收消息，这句话没有发送。请到终端里看看它停在哪一步。");
    }
    await delay(LOOK_MS);
  }
}
