import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExternalAgentRecord } from "../../shared/external-agents.ts";
import { createExternalAgentsHost, type ExternalAgentsHost } from "./external-agents-host.ts";
import type { AgyDesktopAdapter } from "./adapters/agy-desktop.ts";
import type { ClaudeCodexSessionsAdapter } from "./adapters/claude-codex-sessions.ts";
import type { HerdrClient } from "./herdr-client.ts";

const TRUST = [" Trust this folder?", "", " /repo", "", " ❯ No, exit", "   Yes, I trust this folder", "", " enter to confirm · esc to cancel"].join("\n");
const QUESTION = ["  Which fruit?", "  ❯ 1. Apple", "       Red", "    2. Banana", "       Yellow", "    3. Type something else", "  ↑/↓ to navigate · enter to select · esc to cancel"].join("\n");

/** herdr's part in telling a WSL terminal's conversation: terminal `t<n>` runs process 100 + n, which holds `s<n>`, or the one `held` names. */
const holding = (agents: () => ExternalAgentRecord[], held = (id: string) => id.replace(/.*:t/, "s")) => ({
  getTerminal: (id: string) => ({ pid: 100 + Number(id.split(":t")[1]) }), resolveTerminalAddress: (id: string) => id.replace(/^herdr:wsl:/, "wsl/"),
  rpcCall: async () => ({ stdout: Buffer.from(["B boot", "N 1000 100", ...agents().flatMap(({ id, program }) => {
    const pid = 100 + Number(id.split(":t")[1]), talk = held(id);
    if (!talk) return [`S ${pid} (x) S 1 ${"0 ".repeat(17)}5 0`];
    return [`S ${pid} (x) S 1 ${"0 ".repeat(17)}5 0`, ...(program === "claude"
      ? [`J ${JSON.stringify({ pid, sessionId: talk, cwd: "/work", procStart: "5", kind: "interactive" })}`, `X ${talk}`]
      : [`L /proc/${pid}/fd/9 /home/me/${program === "codex" ? ".codex/thread-writer-locks" : ".gemini/antigravity-cli/presence"}/${talk}.lock`])];
  })].join("\n")).toString("base64") }),
});

const hosts: ExternalAgentsHost[] = [];
afterEach(async () => { await Promise.all(hosts.splice(0).map((host) => host.close())); });

function terminalShowing(screenText: string | undefined, attention: ExternalAgentRecord["attention"] = "blocked", program = "shell", sessions?: Partial<ClaudeCodexSessionsAdapter>, address = "t1", rpcCall?: HerdrClient["rpcCall"], canKeys = true) {
  const machine = sessions ? "wsl" as const : "win32" as const;
  const agent: ExternalAgentRecord = {
    id: `herdr:${machine}:t1`, source: "herdr", machine, program, title: "T", attention,
    terminalId: "t1", updatedAt: "2026-12-26T00:00:00.000Z", canSend: true, canKeys, canInterrupt: true,
  };
  const inputs: unknown[] = [];
  const terminals = [agent];
  const herdr = {
    start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
    getAgent: () => agent, getAgents: () => terminals, listAgents: async () => [agent],
    getTerminal: () => undefined, resolveTerminalAddress: () => address, rpcCall,
    getDetail: async () => ({ agent, ...(screenText === undefined ? {} : { screenText }) }),
    send: vi.fn(async (_id: string, options: { text: string }) => { inputs.push(options.text); return { ok: true }; }),
    sendKeys: vi.fn(async (_id: string, keys: string[]) => { inputs.push(keys); return { ok: true }; }),
    ...(sessions ? holding(() => terminals) : {}),
    interrupt: vi.fn(async () => { inputs.push("(interrupt)"); return { ok: true }; }),
  } as unknown as HerdrClient;
  const host = createExternalAgentsHost({ herdr, pollMs: 0, ...(sessions ? { sessions: sessions as ClaudeCodexSessionsAdapter } : {}) });
  hosts.push(host);
  return { inputs, host, herdr, terminals, answer: (text: string) => host.send(agent.id, { text, force: true }) };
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

describe("a message to a terminal with a panel open over its message box", () => {
  const PANEL = ["─".repeat(60), "└ Context Usage", "", "  ↑/↓ Scroll · esc Close"].join("\n");
  const REST = ["─".repeat(60), "> ", "─".repeat(60), "? for shortcuts"].join("\n");
  const terminal = (attention: ExternalAgentRecord["attention"], escapes: number, program = "antigravity") => {
    const shown = terminalShowing(PANEL, attention, program);
    const pressed = () => shown.inputs.filter((input) => Array.isArray(input)).length;
    shown.herdr.getDetail = async () => ({ agent: shown.terminals[0]!, screenText: pressed() >= escapes ? REST : PANEL.replace("Usage", `Usage ${pressed()}`) });
    return shown;
  };
  for (const attention of ["idle", "working"] as const) it(`closes it first while ${attention}, level by level`, async () => {
    const { host, inputs } = terminal(attention, 2);
    await host.send("herdr:win32:t1", { text: "hello", force: attention === "working" });
    expect(inputs).toEqual([["Escape"], ["Escape"], "hello"]);
  });
  it("presses Esc once for a panel that moves and is slow to go, as the next Esc would stop the AI", async () => {
    const { host, herdr, inputs, terminals } = terminal("working", 1);
    let reads = 0;
    herdr.getDetail = async () => ({ agent: terminals[0]!, screenText: inputs.length && ++reads > 4 ? REST : `${PANEL.replace("\n\n", `\n${"~".repeat(reads)}\n`)}` });
    await host.send("herdr:win32:t1", { text: "hello", force: true });
    expect(inputs).toEqual([["Escape"], "hello"]);
  });
  it("says so and types nothing when it does not close", async () => {
    const { host, herdr, inputs, terminals } = terminal("idle", Infinity);
    herdr.getDetail = async () => ({ agent: terminals[0]!, screenText: PANEL });
    await expect(host.send("herdr:win32:t1", { text: "hello" })).rejects.toMatchObject({ status: 409 });
    expect(inputs).toEqual([["Escape"]]);
  });
  it("presses a panel's keys only while it is open, also when a message closes it at the same time", async () => {
    const { host, inputs } = terminal("working", 1);
    const id = "herdr:win32:t1";
    await Promise.all([host.send(id, { text: "hello" }), host.sendKeys(id, { keys: ["Escape"], panel: true })]);
    await host.sendKeys(id, { keys: ["Up", "Enter"], panel: true });
    expect(inputs).toEqual([["Escape"], "hello"]);
    await host.sendKeys(id, { keys: ["Escape"] });
    expect(inputs).toHaveLength(3);
  });
  it("leaves a shell's screen alone", async () => {
    const { host, inputs } = terminal("idle", Infinity, "shell");
    await host.send("herdr:win32:t1", { text: "ls" });
    expect(inputs).toEqual(["ls"]);
  });
});

it("reads the screen alone of an AI whose conversation is on file, as its history takes seconds of scrolling", async () => {
  for (const [program, lines] of [["claude", 0], ["codex", 0], ["antigravity", 0], ["shell", 160]] as const) {
    const { host, herdr, terminals } = terminalShowing("", "idle", program);
    herdr.getDetail = vi.fn(async () => ({ agent: terminals[0]!, screenText: "" }));
    await host.readDetail("herdr:win32:t1");
    expect(vi.mocked(herdr.getDetail).mock.calls).toEqual([["herdr:win32:t1", { lines }]]);
  }
});

it("does a message, keys and a stop in the order they were asked for, however long one takes", async () => {
  const { host, herdr, inputs } = terminalShowing("", "idle", "claude");
  const id = "herdr:win32:t1";
  herdr.send = async (_id, options) => { await new Promise((done) => setTimeout(done, 40)); inputs.push((options as { text: string }).text); return { ok: true }; };
  await Promise.all([host.send(id, { text: "one" }), host.sendKeys(id, { keys: ["Up"] }), host.send(id, { text: "two" }), host.interrupt(id), host.sendKeys(id, { keys: ["Down"] })]);
  expect(inputs).toEqual(["one", ["Up"], "two", "(interrupt)", ["Down"]]);
});

describe("a stop asked for while herdr-core still holds its answer to a message", () => {
  const QUEUED = "▸ hello\n  ⎿  Sending to agent...\n────\n>\n────\n  Press up to edit queued messages";
  /** A message that starts a turn 30 ms after it is asked for, and is answered only by `answer`. */
  const held = (program: string, screen = "") => {
    const terminal = terminalShowing(screen, "idle", program);
    let answer!: () => void;
    terminal.herdr.send = async (_id, options) => {
      await new Promise((typed) => setTimeout(typed, 30));
      terminal.inputs.push((options as { text: string }).text);
      terminal.terminals[0]!.attention = "working";
      await new Promise<void>((done) => { answer = done; });
      return { ok: true };
    };
    const within = <T,>(stop: Promise<T>) => Promise.race([stop, new Promise<string>((done) => setTimeout(() => done("waited for the answer"), 500))]);
    return { ...terminal, id: "herdr:win32:t1", within, answer: () => answer() };
  };

  it("stops the turn that message started, without waiting for the answer", async () => {
    const { host, id, inputs, within, answer } = held("claude", `${"─".repeat(40)}\n❯ \n${"─".repeat(40)}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`);
    const sent = host.send(id, { text: "one", wait: true });
    expect(await within(host.interrupt(id))).toEqual({ ok: true });
    expect(inputs).toEqual(["one", "(interrupt)"]);
    answer();
    await sent;
  });

  it("presses Antigravity's Enter only after that message is answered, so it joins nothing being typed", async () => {
    const { host, id, inputs, answer } = held("antigravity", QUEUED);
    const sent = host.send(id, { text: "one", wait: true });
    const stopped = host.interrupt(id);
    await vi.waitFor(() => expect(inputs).toEqual(["one", "(interrupt)"]));
    await new Promise((later) => setTimeout(later, 600));
    expect(inputs).toEqual(["one", "(interrupt)"]);
    answer();
    await Promise.all([sent, stopped]);
    await vi.waitFor(() => expect(inputs).toEqual(["one", "(interrupt)", ["Enter"]]));
  });
});

describe("a command that opens a panel", () => {
  const MODEL = ["▔".repeat(60), "  Select model", "", "  ❯ 1.  Opus 5.6 ✔", "", "  enter to save · esc to cancel"].join("\n");
  it("is done once the panel is there, not when herdr-core answers seconds later", async () => {
    const { host, herdr, terminals } = terminalShowing("", "idle", "claude");
    let sent = false;
    herdr.send = () => { sent = true; return new Promise(() => {}); };
    herdr.getDetail = async () => ({ agent: terminals[0]!, screenText: sent ? MODEL : "" });
    expect(await host.send("herdr:win32:t1", { text: "/model" })).toEqual({ ok: true, opened: true });
  });
  it("says when no panel was seen, and fails when it was not delivered", async () => {
    const { host, herdr } = terminalShowing("", "idle", "claude");
    expect(await host.send("herdr:win32:t1", { text: "/usage" })).toEqual({ ok: true, opened: false });
    expect(await host.send("herdr:win32:t1", { text: "/model opus" })).toEqual({ ok: true });
    herdr.send = async () => { throw new Error("gone"); };
    await expect(host.send("herdr:win32:t1", { text: "/usage" })).rejects.toThrow("gone");
  });
});

describe("a message an AI's own box would hold back", () => {
  const sent = async (program: string, text: string, screen = "", attention: ExternalAgentRecord["attention"] = "idle") => {
    const { host, inputs } = terminalShowing(screen, attention, program);
    const failure = await host.send("herdr:win32:t1", { text, force: attention === "working" }).then(() => null, (error: Error & { status?: number }) => [error.status, error.message]);
    return { inputs, failure };
  };

  it("ends a file or skill named last with a space, so that Enter sends instead of completing it", async () => {
    expect((await sent("codex", "read @notes.txt")).inputs).toEqual(["read @notes.txt "]);
    expect((await sent("codex", "$tdd")).inputs).toEqual(["$tdd "]);
    expect((await sent("antigravity", "read @a/b.txt")).inputs).toEqual(["read @a/b.txt "]);
    expect((await sent("codex", "mail me@home.com")).inputs).toEqual(["mail me@home.com"]);
    expect((await sent("claude", "read @notes.txt")).inputs).toEqual(["read @notes.txt"]);
    expect((await sent("shell", "echo $HOME")).inputs).toEqual(["echo $HOME"]);
  });

  it("says a command Codex does not know was not run, and takes it out of its box", async () => {
    const { inputs, failure } = await sent("codex", "/nosuch thing", "• Unrecognized command '/nosuch'. Type \"/\" for\n  a list of supported commands.\n\n› /nosuch thing\n\n  GPT-6.3");
    expect(failure).toEqual([409, "Codex 没有 /nosuch 这个命令，没有执行。"]);
    expect(inputs).toEqual(["/nosuch thing", ["ctrl+u"]]);
  });

  it("says a command Codex refuses while it works was not run", async () => {
    const screen = "■ '/compact' is disabled while a task is\n  in progress.\n\n• Working (2s • esc to interrupt)\n\n› Ask Codex";
    expect(await sent("codex", "/compact", screen, "working")).toEqual({ inputs: ["/compact"], failure: [409, "Codex 正在忙，/compact 要等它停下才能用，没有执行。"] });
    expect((await sent("codex", "/compact", screen)).failure).toBeNull();
    expect((await sent("codex", "/compact keep the pong", screen, "working")).failure).toBeNull();
  });
});

it("does not answer a prompt with a message written before it came up", async () => {
  const { host, inputs } = terminalShowing(TRUST, "blocked", "claude");
  await expect(host.send("herdr:win32:t1", { text: "2" })).rejects.toMatchObject({ status: 409, message: "它正停下来等你回答，这条没有发送。先回答它，再发一次。" });
  expect(inputs).toEqual([]);
});

it("waits for a prompt just answered to go before it types the next message", async () => {
  const { host, inputs, terminals } = terminalShowing("", "blocked", "claude");
  setTimeout(() => { terminals[0]!.attention = "working"; }, 300);
  await host.send("herdr:win32:t1", { text: "because it is safe" });
  expect(inputs).toEqual(["because it is safe"]);
});

describe("a message a working AI is to read at once", () => {
  const urge = async (program: string, now: "new" | "waiting", after: ExternalAgentRecord["attention"] = "idle", attention: ExternalAgentRecord["attention"] = "working") => {
    const { host, herdr, inputs, terminals } = terminalShowing("", attention, program);
    herdr.interrupt = async () => { inputs.push("(interrupt)"); terminals[0]!.attention = after; return { ok: true, key: "esc", outcome: "stopped" }; };
    await host.send("herdr:win32:t1", { text: "stop that", force: true, now });
    return inputs;
  };

  it("is typed and hurried with the program's own key, or only hurried when it was sent before", async () => {
    expect(await urge("claude", "new")).toEqual(["stop that", ["ctrl+enter"]]);
    expect(await urge("claude", "waiting")).toEqual([["ctrl+enter"]]);
    expect(await urge("antigravity", "new")).toEqual(["stop that", ["alt+m"]]);
    expect(await urge("antigravity", "waiting")).toEqual([["alt+m"]]);
  });

  it("interrupts Codex, which has no such key, and is typed again unless Codex sends the one that waited itself", async () => {
    expect(await urge("codex", "new")).toEqual(["(interrupt)", "stop that"]);
    expect(await urge("codex", "waiting")).toEqual(["(interrupt)", "stop that"]);
    expect(await urge("codex", "waiting", "working")).toEqual(["(interrupt)"]);
    expect(await urge("codex", "new", "working")).toEqual(["(interrupt)", "stop that"]);
  });

  it("is an ordinary message to an AI at rest", async () => {
    for (const program of ["claude", "codex", "antigravity"]) {
      expect(await urge(program, "new", "idle", "idle")).toEqual(["stop that"]);
      expect(await urge(program, "waiting", "idle", "idle")).toEqual([]);
    }
  });
});

it("sends the message that waited when Antigravity is stopped, as Antigravity puts it back in its box for the next one to join", async () => {
  const stop = async (screen: string, program = "antigravity") => {
    const { host, inputs } = terminalShowing(screen, "working", program);
    await host.interrupt("herdr:win32:t1");
    return inputs;
  };
  const queued = "▸ hello\n  ⎿  Sending to agent...\n────\n>\n────\n  Press up to edit queued messages";
  expect(await stop(queued)).toEqual(["(interrupt)", ["Enter"]]);
  expect(await stop("⣻ Running command... 10s\n────\n>\n────\nesc to cancel")).toEqual(["(interrupt)"]);
  expect(await stop(queued, "claude")).toEqual(["(interrupt)"]);
});

describe("a message Claude Code puts back in its box when it is stopped before it answers", () => {
  const RULE = "─".repeat(40);
  const box = (...lines: string[]) => ["● Hi", "", RULE, `❯ ${lines[0] ?? ""}`, ...lines.slice(1).map((line) => `  ${line}`), RULE, "  me@pc:~/work [Haiku 5.5] v2.1.358", "  ⏵⏵ bypass permissions on (shift+tab to cycle)"].join("\n");
  /** Stops a terminal whose box holds `before`, and `after` once it is stopped; ctrl+u empties it. */
  const stop = async (before: string[], after: string[], program = "claude") => {
    const { host, herdr, inputs } = terminalShowing("", "working", program);
    let screen = box(...before);
    herdr.getDetail = async () => ({ agent: herdr.getAgent("")!, screenText: screen });
    herdr.interrupt = async () => { inputs.push("(interrupt)"); screen = box(...after); return { ok: true }; };
    herdr.sendKeys = async (_id, keys) => { inputs.push(keys); screen = box(); return { ok: true }; };
    await host.interrupt("herdr:win32:t1");
    return inputs;
  };
  const back = ["line one of two", "Run this one shell command and nothing else: sleep 45 ."];

  it("is taken out, so that the next message does not send it again", async () => {
    expect(await stop([], back)).toEqual(["(interrupt)", ["ctrl+u", "ctrl+u", "ctrl+u", "ctrl+u"]]);
    expect(await stop(["Press up to edit queued messages"], ["sleep 45"])).toEqual(["(interrupt)", ["ctrl+u", "ctrl+u"]]);
  });

  it("leaves alone a box that stays empty, one a person was typing in, a message that waits, and other programs", async () => {
    expect(await stop([], [])).toEqual(["(interrupt)"]);
    expect(await stop(["my own draft"], ["my own draft"])).toEqual(["(interrupt)"]);
    expect(await stop(["my own draft"], ["my own draft sleep 45"])).toEqual(["(interrupt)"]);
    expect(await stop([], ["Press up to edit queued messages"])).toEqual(["(interrupt)"]);
    expect(await stop([], back, "codex")).toEqual(["(interrupt)"]);
  });
});

it("refuses a command Claude Code does not have, which it would drop at the end of its turn, and types nothing", async () => {
  const answer = JSON.stringify({ response: { response: { commands: [{ name: "pony:tdd", description: "", aliases: ["tdd"] }, { name: "rename", description: "", builtin: true }] } } });
  const rpcCall = vi.fn(async () => ({ code: 0, stdout: Buffer.from(answer).toString("base64") }));
  const { host, inputs } = terminalShowing("", "working", "claude", undefined, "wsl/t1", rpcCall as unknown as HerdrClient["rpcCall"]);
  const send = (text: string) => host.send("herdr:win32:t1", { text, force: true });
  await expect(send("/swarm 你好")).rejects.toMatchObject({ status: 409, message: "Claude Code 没有 /swarm 这个命令，收不到这条，所以没有发送。想当普通话说，就去掉开头的“/”。" });
  expect(inputs).toEqual([]);
  const known = ["/tdd now", "/pony:tdd", "/rename x", "/resume", "/tmp/a.png look", "/mcp__docs__find x"];
  for (const text of known) await send(text);
  expect(inputs).toEqual(known);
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
  }), 16_000, { lane: "background" });
  expect(await terminalShowing("", "finished", "claude", undefined, "wsl/t1", undefined, false).host.readCommands!("herdr:win32:t1")).toBeNull();
});

it("gives the model and the context left with a terminal's screen", async () => {
  const match = { sessionId: "s1", steps: [], used: { model: "claude-opus-5-6", name: "Opus 5.6", at: Date.now() }, contextLeft: 38 };
  const { host } = terminalShowing("", "idle", "claude", { correlateTerminal: async () => ({ program: "claude", ...match }) });
  expect(await host.readDetail("herdr:wsl:t1")).toMatchObject({ model: "Opus 5.6", contextLeft: 38 });
});

describe("two terminals of one engine in one folder", () => {
  const step = (sessionId: string) => ({ index: 0, role: "assistant" as const, summary: `said in ${sessionId}`, content: `said in ${sessionId}` });
  const used = (name: string) => ({ model: name, name, at: Date.now() });
  const open = (program: string, held?: (id: string) => string) => {
    const agents = ["t1", "t2"].map((t): ExternalAgentRecord => ({
      id: `herdr:wsl:${t}`, source: "herdr", machine: "wsl", program, title: "T", attention: "idle", cwd: "/work", turn: 1,
      terminalId: `wsl/${t}`, updatedAt: "", canSend: true, canKeys: true, canInterrupt: true,
    }));
    const herdr = {
      start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
      getAgent: (id: string) => agents.find((agent) => agent.id === id), getAgents: () => agents, listAgents: async () => agents,
      getDetail: async (id: string) => ({ agent: agents.find((agent) => agent.id === id), screenText: `screen of ${id}` }), ...holding(() => agents, held),
    } as unknown as HerdrClient;
    const sessions = { listAgents: async () => [], correlateTerminal: async ({ program, sessionId }) => ({ program, sessionId, steps: [step(sessionId)], newest: step(sessionId), used: used(sessionId) }) } as Partial<ClaudeCodexSessionsAdapter>;
    const agy = { listAgents: async () => ({ connected: false, agents: [], projects: [] }), close: async () => {}, readSteps: async (id) => ({ steps: [step(id)], used: used(id) }) } as Partial<AgyDesktopAdapter>;
    const host = createExternalAgentsHost({ herdr, agy: agy as AgyDesktopAdapter, sessions: sessions as ClaudeCodexSessionsAdapter, pollMs: 0 });
    hosts.push(host);
    return host;
  };

  it.each(["claude", "codex", "antigravity"])("show each its own %s conversation, on the page and in the list", async (program) => {
    const host = open(program);
    for (const n of [1, 2]) expect(await host.readDetail(`herdr:wsl:t${n}`)).toMatchObject({ steps: [step(`s${n}`)], model: `s${n}`, agent: { sessionId: `s${n}`, said: `said in s${n}` } });
    expect((await host.list()).agents.map(({ said }) => said)).toEqual(["said in s1", "said in s2"]);
  });

  it.each(["claude", "codex", "antigravity"])("show none and say so when a %s conversation cannot be told", async (program) => {
    const host = open(program, (id) => (id.endsWith("t2") ? "s2" : ""));
    const detail = await host.readDetail("herdr:wsl:t1");
    expect(detail).toMatchObject({ conversationUnknown: true, modelUnknown: true, screenText: "screen of herdr:wsl:t1" });
    expect([detail?.steps, detail?.model, detail?.agent.sessionId, detail?.agent.said]).toEqual([undefined, undefined, undefined, undefined]);
    expect(await host.readDetail("herdr:wsl:t2")).not.toHaveProperty("conversationUnknown");
  });
});

describe("what a worker last said, in the list", () => {
  const startedAt = "2026-12-27T08:00:00.000Z";
  const step = (role: "user" | "assistant", content: string, minute = 5) => ({ index: minute, role, summary: content, content, timestamp: `2026-12-27T08:0${minute}:00.000Z` });
  const listed = async (program: string, newest: ReturnType<typeof step> | undefined) => {
    const agents = [0].map((i): ExternalAgentRecord => ({
      id: `herdr:wsl:t${i}`, source: "herdr", machine: "wsl", program, title: "T", attention: "working", cwd: "/work", startedAt,
      terminalId: `wsl/t${i}`, updatedAt: startedAt, canSend: true, canKeys: true, canInterrupt: true,
    }));
    const herdr = {
      start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
      getAgent: () => agents[0], getAgents: () => agents, listAgents: async () => agents, ...holding(() => agents),
    } as unknown as HerdrClient;
    const sessions = { listAgents: async () => [], correlateTerminal: async () => ({ program, sessionId: "s1", steps: [], newest }) } as unknown as ClaudeCodexSessionsAdapter;
    const agy = { listAgents: async () => ({ connected: false, agents: [], projects: [] }), close: async () => {}, readSteps: async () => ({ steps: newest ? [newest] : [] }) } as unknown as AgyDesktopAdapter;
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

});

it("opens a conversation without waiting for a terminal's screen, and says when it was not read whole or at all", async () => {
  const agent = { id: "herdr:wsl:t1", source: "herdr", machine: "wsl", program: "claude", title: "T", attention: "working", terminalId: "wsl/t1", updatedAt: "" } as ExternalAgentRecord;
  const herdr = {
    start: async () => {}, close: async () => {}, subscribe: () => () => {}, isConnected: () => true, endpoint: () => null,
    getAgent: () => agent, getAgents: () => [agent], getDetail: () => new Promise(() => {}), ...holding(() => [agent]),
  } as unknown as HerdrClient;
  const steps = [{ index: 9, role: "user" as const, summary: "hi" }];
  const correlateTerminal = vi.fn<ClaudeCodexSessionsAdapter["correlateTerminal"]>().mockResolvedValueOnce({ program: "claude", sessionId: "s1", steps, recentOnly: true })
    .mockResolvedValueOnce({ program: "claude", sessionId: "s1", steps: [], stepsUnread: true })
    .mockRejectedValueOnce(new Error("cannot be read"));
  const host = createExternalAgentsHost({ herdr, pollMs: 0, sessions: { correlateTerminal } as unknown as ClaudeCodexSessionsAdapter });
  hosts.push(host);
  expect(await host.readDetail(agent.id, undefined, true)).toMatchObject({ steps, recentOnly: true });
  expect(correlateTerminal).toHaveBeenCalledWith(expect.objectContaining({ quick: true }));
  const unread = await host.readDetail(agent.id, undefined, true);
  expect(unread).toMatchObject({ stepsUnread: true });
  expect(unread).not.toHaveProperty("steps");
  expect(await host.readDetail(agent.id, undefined, true)).toMatchObject({ stepsUnread: true, modelUnknown: true });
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
  const id = "herdr:wsl:t1";
  expect(await host.readDetail(id)).toMatchObject({ subagents, steps: steps("parent") });
  expect(await host.readDetail(id, "a1")).toMatchObject({ subagents, steps: steps("child") });
  expect(await host.readDetail(id, "gone")).toBeNull();
  await host.readImage!(id, "5-0", "a1");
  expect(readImage).toHaveBeenCalledWith(expect.objectContaining({ program: "claude", sessionId: "s1" }), "5-0", "a1");
});
