import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord, TerminalModelChoice } from "../../shared/external-agents.ts";
import { createAgyModel, keysOf } from "./agy-model.ts";
import { nextChoice } from "./terminal-model.ts";
import { inOrder } from "./terminal-panel.ts";

beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); return () => vi.useRealTimers(); });

const HELIUM = { model: "gemini-helium", effort: "low" }, HYDROGEN = { model: "gemini-4-hydrogen", effort: "high" };
/** The machine's clock is this far ahead. */
const AHEAD = 3_600_000;

function agy(state: Partial<ExternalAgentRecord> = {}) {
  const labels: Record<string, string> = {}, terminal = { labels, foreground: { pid: 7 }, status_ms: 1 };
  const own = { id: "t1", machine: "wsl", program: "antigravity", attention: "idle", canKeys: true, turn: 1, ...state } as ExternalAgentRecord;
  const getAgent = () => ({ ...own, nextModel: nextChoice(labels["herdr.model-next"], terminal.foreground.pid) });
  const history: object[] = [{ display: "before", timestamp: 1, conversationId: "talk" }];
  /** What happens while the conversation is about to be opened again. */
  let meanwhile = () => {};
  const reopened: object[] = [];
  let delay = 0;
  const reopen = vi.fn(async (_id: string, choice: object, ready: () => boolean) => {
    meanwhile();
    if (!ready()) return false;
    reopened.push(choice);
    terminal.foreground.pid++;
    return true;
  });
  const herdr = {
    getAgent, getAgents: () => [getAgent()], getTerminal: () => terminal, resolveTerminalAddress: () => "wsl/t1",
    labelAgent: async (_id: string, options: { labels?: Record<string, string> }) => { Object.assign(labels, options.labels); model.look(); return null; },
    async rpcCall() {
      const stdout = Buffer.from([String(Date.now() + AHEAD), ...history.map((each) => JSON.stringify(each))].join("\n")).toString("base64");
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      return { stdout };
    },
  };
  const sendKeys = vi.fn(async () => ({ ok: true }));
  const model = createAgyModel({ herdr: { ...herdr, sendKeys } as never, reopen, talkOf: async () => ({ program: "antigravity", id: "talk" }) });
  return {
    model, reopen, reopened, labels, terminal, sendKeys,
    /** As the host does it: one thing at a time in a terminal. */
    pick: (choice: TerminalModelChoice & { force?: boolean }, now: TerminalModelChoice = HELIUM) => inOrder("t1", () => model.pick("t1", choice, now)),
    becomes(attention: ExternalAgentRecord["attention"]) { own.attention = attention; terminal.status_ms++; model.look(); },
    during(then: () => void) { meanwhile = () => { meanwhile = () => {}; then(); }; },
    /** agy puts a message on file as sent. */
    sends: (conversationId = "talk") => { history.push({ display: "hi", timestamp: Date.now() + AHEAD, conversationId }); },
    async type(...keys: string[]) { for (const key of keys) { model.typed("t1", key); await vi.advanceTimersByTimeAsync(1_000); } },
    /** How long the machine's answers take. */
    answersAfter(ms: number) { delay = ms; },
    settle: () => vi.advanceTimersByTimeAsync(1_000),
  };
}

describe("changing the model of an Antigravity terminal", () => {
  it("opens the conversation of an idle one again on the pick", async () => {
    const { pick, reopened } = agy();
    expect(await pick(HYDROGEN)).toEqual({ ok: true });
    expect(reopened).toEqual([expect.objectContaining(HYDROGEN)]);
  });

  it("lets one at work finish", async () => {
    const { pick, reopened, becomes, settle, labels } = agy({ attention: "working" });
    expect(await pick(HYDROGEN)).toEqual({ ok: true });
    await settle();
    expect([reopened, labels["herdr.model-next"]]).toEqual([[], "gemini-4-hydrogen high 7"]);
    becomes("idle");
    await settle();
    expect(reopened).toHaveLength(1);
  });

  it("does not wait for the workers of one whose own turn is over", async () => {
    const { pick, reopened } = agy({ attention: "working", helping: true });
    await pick(HYDROGEN);
    expect(reopened).toHaveLength(1);
  });

  it("ends nothing when a turn starts or words are typed at the last moment, and changes it after", async () => {
    const { pick, reopen, reopened, becomes, during, type, sends, settle } = agy();
    during(() => becomes("working"));
    await pick(HYDROGEN);
    expect([reopen.mock.calls.length, reopened]).toEqual([1, []]);
    during(() => void type("h"));
    becomes("idle");
    await settle();
    expect([reopen.mock.calls.length, reopened]).toEqual([2, []]);
    await type("\r");
    sends();
    becomes("working");
    becomes("idle");
    await settle();
    expect(reopened).toHaveLength(1);
  });

  it("changes one part of what was picked before it took effect, and nothing once that is what it runs on", async () => {
    const { pick, labels } = agy({ attention: "working" });
    await pick({ model: "gemini-4-hydrogen" });
    expect(labels["herdr.model-next"]).toBe("gemini-4-hydrogen - 7");
    await pick({ effort: "high" });
    expect(labels["herdr.model-next"]).toBe("gemini-4-hydrogen high 7");
    await pick(HELIUM);
    expect(labels["herdr.model-next"]).toBe("");
  });

  it("does not put on another program what was picked for the one before it", async () => {
    const { pick, reopen, terminal, becomes, settle } = agy({ attention: "working" });
    await pick(HYDROGEN);
    terminal.foreground.pid = 99;
    becomes("idle");
    await settle();
    expect(reopen).not.toHaveBeenCalled();
  });

  it("changes nothing while words typed in the terminal are not on file as sent, unless the person says so", async () => {
    const { pick, reopened, labels, type, sends, sendKeys } = agy();
    const held = { ok: false, holdsWords: true };
    await type("h", "i", "\u001b[A");
    expect(await pick(HYDROGEN)).toEqual(held);
    // Enter took a completion.
    await type("\r");
    expect(await pick(HYDROGEN)).toEqual(held);
    sends("another");
    expect(await pick(HYDROGEN)).toEqual(held);
    // What was sent just before does not stand for what was typed since.
    sends();
    await type("x", "\r");
    expect(await pick(HYDROGEN)).toEqual(held);
    expect([reopened, labels["herdr.model-next"]]).toEqual([[], undefined]);
    sends();
    expect(await pick(HYDROGEN)).toEqual({ ok: true });

    await type("x");
    expect(await pick(HELIUM, HYDROGEN)).toEqual(held);
    expect(sendKeys).not.toHaveBeenCalled();
    expect(await pick({ ...HELIUM, force: true }, HYDROGEN)).toEqual({ ok: true });
    expect(sendKeys.mock.calls).toEqual([["t1", ["ctrl+u"]]]);
    expect(reopened).toHaveLength(2);
  });

  it("does not take a message sent just before for the words typed since, however long the machine takes to answer", async () => {
    const { pick, reopened, model, sends, settle, answersAfter } = agy();
    answersAfter(300);
    sends();
    await vi.advanceTimersByTimeAsync(200);
    model.typed("t1", "@");
    model.typed("t1", "\r");
    const done = pick(HYDROGEN);
    await settle();
    expect([await done, reopened]).toEqual([{ ok: false, holdsWords: true }, []]);
  });

  it("does not take what a worker sent for the words typed after it", async () => {
    const { pick, reopened, type, sends, becomes } = agy();
    await type("\u001b");
    sends();
    becomes("working");
    becomes("idle");
    await type("@", "\r");
    expect([await pick(HYDROGEN), reopened]).toEqual([{ ok: false, holdsWords: true }, []]);
  });

  it("takes a pick back without a word about what is typed", async () => {
    const { pick, type, labels, sendKeys } = agy({ attention: "working" });
    await pick(HYDROGEN);
    await type("x");
    expect(await pick(HELIUM)).toEqual({ ok: true });
    expect([labels["herdr.model-next"], sendKeys.mock.calls]).toEqual(["", []]);
  });

  it("keeps what is typed after the person let go of the words before it", async () => {
    const { pick, reopened, becomes, type, sendKeys, settle, model } = agy({ attention: "working" });
    await type("x");
    sendKeys.mockImplementationOnce(async () => { model.typed("t1", "n"); return { ok: true }; });
    await pick({ ...HYDROGEN, force: true });
    becomes("idle");
    await settle();
    expect(reopened).toEqual([]);
  });

  it("holds a change back for words typed since the pick", async () => {
    const { pick, reopened, becomes, type, sends, settle } = agy({ attention: "working" });
    await pick(HYDROGEN);
    await type("h");
    becomes("idle");
    await settle();
    expect(reopened).toEqual([]);
    await type("\r");
    sends();
    becomes("working");
    becomes("idle");
    await settle();
    expect(reopened).toHaveLength(1);
  });

  it("takes a pick back that could not be made", async () => {
    const { pick, reopen, settle, labels } = agy();
    reopen.mockRejectedValueOnce(new Error("gone"));
    await expect(pick(HYDROGEN)).rejects.toThrow("gone");
    await settle();
    expect([labels["herdr.model-next"], reopen.mock.calls.length]).toEqual(["", 1]);
  });

  it.each([[{ machine: "win32" }], [{ attention: "blocked" }]] as const)("changes nothing in one that cannot be: %j", async (state) => {
    const { pick, labels } = agy(state);
    await expect(pick(HYDROGEN)).rejects.toMatchObject({ status: 409 });
    expect(labels).toEqual({});
  });
});

it.each([
  ["a", "other"], ["你", "other"], ["\u001b[200~pasted\u001b[201~", "other"], ["\u007f", "other"], ["\u001b[A", "other"], ["\u0010", "other"], ["\r", "enter"], ["ls\r", "enter"],
  ["\u001b[<35;10;4M", undefined], ["\u001b]11;rgb:00/00/00\u0007", undefined], ["\u001b[?1;2c", undefined], ["\u001b[12;1R", undefined], ["\u001b[I", undefined],
])("tells the keys a person pressed from what a terminal answers by itself: %j", (data, did) => { expect(keysOf(data)).toBe(did); });
