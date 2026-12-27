import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { createExternalAgentsHost, type ExternalAgentsHost } from "./external-agents-host.ts";
import type { AgyDesktopAdapter } from "./adapters/agy-desktop.ts";
import type { ClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import type { HerdrClient } from "./herdr-client.ts";

const TRUST = [" Trust this folder?", "", " /repo", "", " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel"].join("\n");
const QUESTION = ["  Which fruit?", "  ❯ 1. Apple", "       Red", "    2. Banana", "       Yellow", "    3. Type something else", "  ↑/↓ to navigate · enter to select · esc to cancel"].join("\n");

const hosts: ExternalAgentsHost[] = [];
afterEach(async () => { await Promise.all(hosts.splice(0).map((host) => host.close())); });

function terminalShowing(screenText: string | undefined, attention: ExternalAgentRecord["attention"] = "blocked", program = "shell", sessions?: Partial<ClaudeCodexSessionsAdapter>, address = "t1", rpcCall?: HerdrClient["rpcCall"], canKeys = true) {
  const agent: ExternalAgentRecord = {
    id: "herdr:win32:t1", source: "herdr", machine: "win32", program, title: "T", attention,
    terminalId: "t1", updatedAt: "2026-12-26T00:00:00.000Z", canSend: true, canKeys, canInterrupt: true,
  };
  const inputs: unknown[] = [];
  const terminals = [agent];
  const herdr = {
    start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
    getAgent: () => agent, getAgents: () => terminals, listAgents: async () => [agent],
    resolveTerminalAddress: () => address, rpcCall,
    getDetail: async () => ({ agent, ...(screenText === undefined ? {} : { screenText }) }),
    send: vi.fn(async (_id: string, options: { text: string }) => { inputs.push(options.text); return { ok: true }; }),
    sendKeys: vi.fn(async (_id: string, keys: string[]) => { inputs.push(keys); return { ok: true }; }),
  } as unknown as HerdrClient;
  const host = createExternalAgentsHost({ herdr, pollMs: 0, ...(sessions ? { sessions: sessions as ClaudeCodexSessionsAdapter } : {}) });
  hosts.push(host);
  return { inputs, host, terminals, answer: (text: string) => host.send(agent.id, { text, force: true }) };
}

describe("answering a blocked terminal", () => {
  it("presses the keys of the option the text words", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await answer("Yes, I trust this folder");
    expect(inputs).toEqual([["Down", "Enter"]]);
  });

  it("presses the keys of the option the text numbers", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await answer("2");
    expect(inputs).toEqual([["Down", "Enter"]]);
  });

  it("refuses text that names no option, and types nothing", async () => {
    const { inputs, answer } = terminalShowing(TRUST);
    await expect(answer("信任")).rejects.toMatchObject({
      status: 409, message: "这里要选一项：1. No, exit / 2. Yes, I trust this folder。想说别的，先点“取消”。",
    });
    expect(inputs).toEqual([]);
  });

  it("types free text on the row that takes it", async () => {
    const { inputs, answer } = terminalShowing(QUESTION);
    await answer("Mango");
    expect(inputs).toEqual([["Down", "Down"], "Mango"]);
  });

  it("types the text when the screen shows no options", async () => {
    const { inputs, answer } = terminalShowing("Enter a commit message:");
    await answer("fix: typo");
    expect(inputs).toEqual(["fix: typo"]);
  });

  it("types an answer a line prompt reads for itself", async () => {
    const { inputs, answer } = terminalShowing("Continue? [yes/no]");
    await answer("yes");
    await answer("No (n)");
    expect(inputs).toEqual(["yes", "n"]);
  });

  it("types nothing when the screen cannot be read", async () => {
    const { inputs, answer } = terminalShowing(undefined);
    await expect(answer("1")).rejects.toMatchObject({ status: 409 });
    expect(inputs).toEqual([]);
  });

  it("types a message into a working terminal whatever its screen lists", async () => {
    const { inputs, answer } = terminalShowing(TRUST, "working");
    await answer("stop that");
    expect(inputs).toEqual(["stop that"]);
  });

  it("gives the options of a prompt or an open menu with the screen, without the row that takes typed text", async () => {
    const choices = async (screen: string, attention?: ExternalAgentRecord["attention"]) => (await terminalShowing(screen, attention).host.readDetail("herdr:win32:t1"))?.choices;
    expect(await choices(TRUST)).toEqual(["No, exit", "Yes, I trust this folder"]);
    expect(await choices(QUESTION)).toEqual(["1. Apple", "2. Banana"]);
    expect(await choices(TRUST, "idle")).toEqual(["No, exit", "Yes, I trust this folder"]);
    for (const attention of ["working", "finished"] as const) expect(await choices(TRUST, attention)).toBeUndefined();
    expect(await choices("● Steps:\n\n  1. Press enter\n  2. Press esc\n\n────\n❯ \n────\n  ~/repo (main)\n  ? for shortcuts", "idle")).toBeUndefined();
  });

  it("picks from a menu left open in an idle terminal", async () => {
    const { inputs, answer } = terminalShowing(TRUST, "idle");
    await answer("Yes, I trust this folder");
    await expect(answer("hello")).rejects.toMatchObject({ status: 409 });
    expect(inputs).toEqual([["Down", "Enter"]]);
  });
});

it("asks the terminal's own machine for its commands, and has none for what takes no keys", async () => {
  const answer = JSON.stringify({ response: { response: { commands: [{ name: "model", description: "", builtin: true }, { name: "tdd", description: "Test first." }] } } });
  const rpcCall = vi.fn(async () => ({ code: 0, stdout: Buffer.from(answer).toString("base64") }));
  const { host } = terminalShowing("", "idle", "claude", undefined, "wsl/t1", rpcCall as unknown as HerdrClient["rpcCall"]);
  expect(await host.readCommands!("herdr:win32:t1")).toEqual({ commands: [
    { text: "/model", about: "换模型", group: "builtin", tap: "send" }, { text: "/tdd", about: "Test first.", group: "skill", tap: "fill" },
  ] });
  expect(rpcCall).toHaveBeenCalledWith("machine.exec", expect.objectContaining({
    on: "wsl", input: Buffer.from('{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}\n').toString("base64"),
  }), 6_000);
  expect(await terminalShowing("", "finished", "claude", undefined, "wsl/t1", undefined, false).host.readCommands!("herdr:win32:t1")).toBeNull();
});

it("gives the model and the context left with a terminal's screen", async () => {
  const match = { sessionId: "s1", steps: [], model: "Opus 5.6", contextLeft: 38 };
  const { host } = terminalShowing("", "idle", "claude", { correlateTerminal: async () => ({ program: "claude", ...match }) });
  expect(await host.readDetail("herdr:win32:t1")).toMatchObject({ model: "Opus 5.6", contextLeft: 38 });
});

it("leaves the model out when two Codex terminals share a folder, as a session is found by its folder", async () => {
  const sessions: Partial<ClaudeCodexSessionsAdapter> = { correlateTerminal: async () => ({ program: "codex", sessionId: "s1", steps: [], model: "GPT-6.3 Astra", contextLeft: 38 }) };
  const { host, terminals } = terminalShowing("", "idle", "codex", sessions);
  expect(await host.readDetail("herdr:win32:t1")).toMatchObject({ model: "GPT-6.3 Astra", contextLeft: 38 });
  terminals.push({ ...terminals[0]!, id: "herdr:win32:t2" });
  const detail = await host.readDetail("herdr:win32:t1");
  expect([detail?.model, detail?.contextLeft]).toEqual([undefined, undefined]);
});

describe("what a worker last said, in the list", () => {
  const startedAt = "2026-12-27T08:00:00.000Z";
  const step = (role: "user" | "assistant", content: string, minute = 5) => ({ index: minute, role, summary: content, content, timestamp: `2026-12-27T08:0${minute}:00.000Z` });
  const listed = async (program: string, newest: ReturnType<typeof step> | undefined, others = 0) => {
    const agents = Array.from({ length: 1 + others }, (_, i): ExternalAgentRecord => ({
      id: `herdr:wsl:t${i}`, source: "herdr", machine: "wsl", program, title: "T", attention: "working", cwd: "/work", startedAt,
      terminalId: `wsl/t${i}`, updatedAt: startedAt, canSend: true, canKeys: true, canInterrupt: true,
    }));
    const herdr = {
      start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
      getAgent: () => agents[0], getAgents: () => agents, listAgents: async () => agents,
    } as unknown as HerdrClient;
    const sessions = { listAgents: async () => [], correlateTerminal: async () => ({ program, sessionId: "s1", steps: [], newest }) } as unknown as ClaudeCodexSessionsAdapter;
    const agy = { listAgents: async () => ({ connected: false, agents: [], projects: [] }), close: async () => {}, correlateWslCliSession: async () => ({ sessionId: "s1", steps: newest ? [newest] : [] }) } as unknown as AgyDesktopAdapter;
    const host = createExternalAgentsHost({ herdr, agy, sessions, pollMs: 0 });
    hosts.push(host);
    return (await host.list()).agents[0]!.said;
  };

  it.each(["claude", "codex", "antigravity"])("is one plain line of %s's newest message", async (program) => {
    expect(await listed(program, step("assistant", "**找到原因了**，在 [`a.ts`](/work/a.ts)，正在改。\n\n- more"))).toBe("找到原因了，在 a.ts，正在改。");
  });

  it("is left out once it was written to since, when it was said before this terminal, and when it said nothing", async () => {
    expect(await listed("claude", step("user", "next job"))).toBeUndefined();
    expect(await listed("claude", { ...step("assistant", "an older job"), timestamp: "2026-12-27T07:59:00.000Z" })).toBeUndefined();
    expect(await listed("claude", undefined)).toBeUndefined();
  });

  it("is left out of Codex terminals that share a folder, as either may have said it", async () => {
    expect(await listed("codex", step("assistant", "Reviewing"), 1)).toBeUndefined();
    expect(await listed("claude", step("assistant", "Reviewing"), 1)).toBe("Reviewing");
  });
});

it("opens a conversation without waiting for a terminal's screen, and says when it was not read whole or at all", async () => {
  const agent = { id: "herdr:win32:t1", source: "herdr", machine: "win32", program: "claude", title: "T", attention: "working", terminalId: "t1", updatedAt: "" };
  const herdr = {
    start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null, rpcCall: async () => ({}),
    getAgent: () => agent, getAgents: () => [agent], resolveTerminalAddress: () => "t1", getDetail: () => new Promise(() => {}),
  } as unknown as HerdrClient;
  const steps = [{ index: 9, role: "user" as const, summary: "hi" }];
  const correlateTerminal = vi.fn<ClaudeCodexSessionsAdapter["correlateTerminal"]>().mockResolvedValueOnce({ program: "claude", sessionId: "s1", steps, recentOnly: true })
    .mockResolvedValueOnce({ program: "claude", sessionId: "s1", steps: [], stepsUnread: true });
  const host = createExternalAgentsHost({ herdr, pollMs: 0, sessions: { correlateTerminal } as unknown as ClaudeCodexSessionsAdapter });
  hosts.push(host);
  expect(await host.readDetail(agent.id, undefined, true)).toMatchObject({ steps, recentOnly: true });
  expect(correlateTerminal).toHaveBeenCalledWith(expect.objectContaining({ quick: true }));
  const unread = await host.readDetail(agent.id, undefined, true);
  expect(unread).toMatchObject({ stepsUnread: true });
  expect(unread).not.toHaveProperty("steps");
});

it("reads a Claude terminal's subagents, one subagent's steps and an image from the session it runs", async () => {
  const steps = (summary: string) => [{ index: 0, role: "user" as const, summary }];
  const subagents = [{ id: "a1", title: "Check", state: "running" as const, startedAt: "2026-12-26T01:00:00Z" }];
  const readImage = vi.fn(async () => ({ bytes: Buffer.from([1]), mimeType: "image/png" }));
  const { host } = terminalShowing("", "idle", "claude", {
    correlateTerminal: async () => ({ program: "claude", sessionId: "s1", steps: steps("parent"), subagents }),
    readSubagentSteps: async (sessionId, id) => (sessionId === "s1" && id === "a1" ? steps("child") : undefined),
    readImage,
  });
  const id = "herdr:win32:t1";
  expect(await host.readDetail(id)).toMatchObject({ subagents, steps: steps("parent") });
  expect(await host.readDetail(id, "a1")).toMatchObject({ subagents, steps: steps("child") });
  expect(await host.readDetail(id, "gone")).toBeNull();
  await host.readImage!(id, "5-0", "a1");
  expect(readImage).toHaveBeenCalledWith(expect.objectContaining({ program: "claude", sessionId: "s1" }), "5-0", "a1");
});
