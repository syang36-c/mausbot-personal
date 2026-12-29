import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createAgentCommands, type AgentCommandsExec, type CommandTerminal } from "./agent-commands.ts";

const CLAUDE: CommandTerminal = { program: "claude", on: "wsl", cwd: "/repo" };
const CODEX: CommandTerminal = { program: "codex", on: "wsl", cwd: "/repo" };
const AGY: CommandTerminal = { program: "antigravity", on: "wsl", cwd: "/repo" };

const claudeSays = (...commands: object[]) => `${JSON.stringify({ type: "control_response", response: { subtype: "success", response: { commands } } })}\n`;
const codexSays = (...skills: object[]) => `${JSON.stringify({ id: 2, result: { data: [{ cwd: "/repo", skills }] } })}\n`;
const answering = (...answers: string[]) => vi.fn<AgentCommandsExec>(async () => answers.shift() ?? "");
const texts = (commands: readonly { text: string }[]) => commands.map((command) => command.text);

describe("a terminal's commands", () => {
  it("shows the built-in Claude commands Claude lists, then every skill it reports", async () => {
    const exec = answering(claudeSays(
      { name: "docx", description: "Use this for Word files. It edits them too. (claude.ai sync)", source: "synced", aliases: ["anthropic-skills:docx"] },
      { name: "my-ppt", description: "做幻灯片：按模板排版。用户要做 PPT 时使用。 (user)", source: "user" },
      { name: "short", description: "One sentence (claude.ai sync)", source: "synced" },
      { name: "ponytail:ponytail", description: "(ponytail) Lazy mode: do less. More." },
      { name: "clear", description: "x", builtin: true },
      { name: "compact", description: "x", builtin: true },
      { name: "logout", description: "x", builtin: true },
      { name: "__remote-workflow", description: "x" },
    ));
    expect(await createAgentCommands(exec).list(CLAUDE)).toEqual([
      { text: "/compact", about: "压缩对话，腾出空间", group: "builtin", tap: "send" },
      { text: "/clear", about: "清空对话，从头开始", group: "builtin", tap: "confirm" },
      { text: "/docx", about: "Use this for Word files.", group: "skill", tap: "fill" },
      { text: "/my-ppt", about: "做幻灯片：按模板排版。", group: "skill", tap: "fill" },
      { text: "/short", about: "One sentence", group: "skill", tap: "fill" },
      { text: "/ponytail:ponytail", about: "Lazy mode: do less.", group: "skill", tap: "fill" },
    ]);
    expect(exec).toHaveBeenCalledWith(expect.objectContaining({ on: "wsl", cwd: "/repo", timeout: 15 }));
  });

  it("shows Codex's enabled skills with a dollar sign", async () => {
    const commands = await createAgentCommands(answering(codexSays(
      { name: "tdd", description: "Test first.", enabled: true },
      { name: "off", description: "Off.", enabled: false },
    ))).list(CODEX);
    expect(texts(commands)).toEqual(["/compact", "/model", "/clear", "/status", "/review", "/init", "$tdd"]);
  });

  it("gives a program on Windows itself its built-in commands, and does not ask it", async () => {
    const exec = answering();
    expect(texts(await createAgentCommands(exec).list({ ...CODEX, on: undefined, windows: true }))).toEqual(["/compact", "/model", "/clear", "/status", "/review", "/init"]);
    expect(exec).not.toHaveBeenCalled();
  });

  it("reads the skills agy's config mounts, named as agy names them", async () => {
    const skill = (path: string, name: string) => `${path}/SKILL.md\0---\nname: ${name}\ndescription: >-\n  Does ${name}\n  well. And more.\n---\nbody\0`;
    const mounted = { entries: [
      { path: "~/.claude/skills", exclude: ["left-out"] },
      { path: "/home/me/synced", include_only: ["docx"] },
      { path: "/home/me/.claude/plugins/pony/skills" },
    ] };
    const exec = answering(
      `/home/me\0${JSON.stringify({ plugins: { off: { enabled: false } } })}\0${JSON.stringify(mounted)}\0`,
      [
        skill("/repo/.agents/skills/dir-a", "own"),
        skill("/home/me/.gemini/config/plugins/colab/skills/op", "op"),
        skill("/home/me/.gemini/config/plugins/off/skills/gone", "gone"),
        skill("/home/me/.claude/skills/own", "own"),
        skill("/home/me/.claude/skills/left-out", "left-out"),
        skill("/home/me/synced/docx", "docx"),
        skill("/home/me/synced/xlsx", "xlsx"),
        skill("/home/me/.claude/plugins/pony/skills/lazy", "lazy"),
        "/home/me/.claude/skills/broken/SKILL.md\0no front matter\0",
      ].join(""),
    );
    const commands = await createAgentCommands(exec).list(AGY);
    expect(texts(commands)).toEqual([
      "/compact", "/model", "/clear", "/effort", "/context", "/usage",
      "/plan", "/goal", "/grill-me", "/browser", "/schedule", "/teamwork", "/learn", "/boost",
      "/own", "/colab:op", "/docx", "/config:..:..:..:.claude:plugins:pony:skills:lazy",
    ]);
    expect(commands).toContainEqual({ text: "/own", about: "Does own well.", group: "skill", tap: "fill" });
    expect(exec.mock.calls[1]![0].argv).toEqual(expect.arrayContaining(["/home/me/.claude/skills", "/home/me/synced"]));
  });

  it("falls back to the built-in commands when the program does not answer, and asks again soon", async () => {
    let now = 0;
    const exec = vi.fn<AgentCommandsExec>(async () => { throw new Error("timeout"); });
    const commandsOf = createAgentCommands(exec, { now: () => now }).list;
    const builtins = ["/compact", "/model", "/clear", "/effort", "/context", "/usage", "/goal", "/loop", "/simplify", "/security-review", "/init", "/recap"];
    expect(texts(await commandsOf(CLAUDE))).toEqual(builtins);
    await commandsOf(CLAUDE);
    expect(exec).toHaveBeenCalledTimes(1);
    now = 31_000;
    exec.mockResolvedValueOnce("{}\n");
    expect(texts(await commandsOf(CLAUDE))).toEqual(builtins);
    expect(exec).toHaveBeenCalledTimes(2);
  });

  it("asks once per machine, program and folder for five minutes, one question at a time", async () => {
    let now = 0;
    const waiting: Array<(answer: string) => void> = [];
    const exec = vi.fn<AgentCommandsExec>(() => new Promise((resolve) => { waiting.push(resolve); }));
    const commandsOf = createAgentCommands(exec, { now: () => now }).list;
    const all = [commandsOf(CLAUDE), commandsOf(CLAUDE), commandsOf({ ...CLAUDE, cwd: "/other" })];
    await vi.waitFor(() => expect(exec).toHaveBeenCalledTimes(1));
    waiting[0]!(claudeSays());
    await vi.waitFor(() => expect(exec).toHaveBeenCalledTimes(2));
    waiting[1]!(claudeSays());
    await Promise.all(all);
    now = 299_000;
    await commandsOf(CLAUDE);
    expect(exec).toHaveBeenCalledTimes(2);
    now = 301_000;
    void commandsOf(CLAUDE);
    await vi.waitFor(() => expect(exec).toHaveBeenCalledTimes(3));
  });

  it("has nothing for a shell", async () => {
    const exec = answering();
    expect(await createAgentCommands(exec).list({ program: "shell", on: "wsl" })).toEqual([]);
    expect(exec).not.toHaveBeenCalled();
  });

  it("gives a program's own commands at once while it is asked, then its skills, and the last answer after a restart", async () => {
    const dir = mkdtempSync(join(tmpdir(), "agent-commands-")), file = join(dir, "commands.json");
    try {
      let answer: (value: string) => void = () => {};
      const exec = vi.fn<AgentCommandsExec>(() => new Promise((resolve) => { answer = resolve; }));
      const commands = createAgentCommands(exec, { file });
      const first = commands.known(CLAUDE);
      expect(first).toMatchObject({ asking: true });
      expect(texts(first.commands)).toContain("/model");
      await vi.waitFor(() => expect(exec).toHaveBeenCalledTimes(1));
      expect(commands.known(CLAUDE).asking).toBe(true);
      answer(claudeSays({ name: "model", builtin: true }, { name: "docx", description: "Word." }));
      await vi.waitFor(() => expect(commands.known(CLAUDE).asking).toBe(false));
      expect(texts(commands.known(CLAUDE).commands)).toEqual(["/model", "/docx"]);
      expect(exec).toHaveBeenCalledTimes(1);

      const again = createAgentCommands(exec, { file }).known(CLAUDE);
      expect(again.asking).toBe(true);
      expect(texts(again.commands)).toEqual(["/model", "/docx"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("asks before a command is sent only about one it was not told of", async () => {
    const exec = answering(claudeSays({ name: "docx" }), claudeSays({ name: "docx" }, { name: "fresh" }), claudeSays({ name: "docx" }), "");
    const { lacks } = createAgentCommands(exec);
    expect(await lacks(CLAUDE, "/model")).toBe(false);
    expect(await lacks(CLAUDE, "/ide")).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    expect(await lacks(CLAUDE, "/docx report")).toBe(false);
    expect(await lacks(CLAUDE, "/docx")).toBe(false);
    expect(exec).toHaveBeenCalledTimes(1);
    expect(await lacks(CLAUDE, "/fresh")).toBe(false);
    expect(await lacks(CLAUDE, "/nosuch")).toBe(true);
    // One that does not answer is not sure.
    expect(await lacks(CLAUDE, "/nosuch")).toBe(false);
    expect(exec).toHaveBeenCalledTimes(4);
  });
});
