/** The commands and skills a terminal's program takes: a short table of its own, and the skills it reports or, for Antigravity, mounts. */
import { readFileSync } from "node:fs";
import { posix } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { BUILTIN_COMMANDS } from "../../shared/agent-commands.ts";
import type { ExternalAgentCommand } from "../../shared/external-agents.ts";
import { writeFileAtomic } from "../atomic.ts";
import { oneLine } from "./adapters/agy-transcript.ts";

/** Where a program runs: `on` as herdr-core names the machine, absent for the one the core is on. A program on Windows itself is not asked: Codex 0.178 took over 5 s there. */
export interface CommandTerminal { program: string; on?: string; windows?: boolean; cwd?: string }

/** herdr-core `machine.exec`; gives what the program wrote. */
export type AgentCommandsExec = (params: { argv: string[]; input?: string; on?: string; cwd?: string; timeout: number }) => Promise<string>;

const KEPT_MS = 5 * 60_000;
const KEPT_UNANSWERED_MS = 30_000;
const ANSWER_SECONDS = 15;

const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });

function skillCommand(text: string, description: string): ExternalAgentCommand {
  const [first] = SENTENCES.segment(description.replace(/\s+/g, " ").trim());
  return { text, about: oneLine(first?.segment, 160) ?? "", group: "skill", tap: "fill" };
}

export const WITH_PATH = `for d in "$HOME/.nvm/versions/node"/*/bin "$HOME/.local/bin" "$HOME/.npm-global/bin"; do [ -d "$d" ] && PATH="$d:$PATH"; done`;
/** Runs `$2...` with stdin held open, and ends at the line that holds `$1`: Codex stops when its stdin closes, answered or not. */
export const ASK = `${WITH_PATH}; mark=$1; shift; exec grep -m1 -F -- "$mark" < <({ cat; sleep ${ANSWER_SECONDS}; } | "$@" 2>/dev/null)`;

/** The commands of Claude Code 2.1.358's terminal that it does not report. */
const CLAUDE_TERMINAL_ONLY = new Set((
  "access add-dir artifacts autofix-pr background branch btw buddy bug cd changelog chrome copy design diff exit export feedback fork help hooks ide "
  + "install-github-app install-slack-app keybindings letter login logout memory mobile permissions plan plugin powerup privacy-settings quit radio "
  + "rate-limit-options remote-control remote-env resume rewind sandbox scroll-speed send-to-project ship skills slides snow status statusline steward "
  + "stickers subtask tasks teleport terminal-setup theme tui upgrade voice web-setup whiteboard"
).split(" "));

interface Answer { commands: ExternalAgentCommand[]; /** Every name the program takes, when it told. */ names?: ReadonlySet<string> }

const claudeAnswer = z.object({ response: z.object({ response: z.object({ commands: z.array(z.object({
  name: z.string(), description: z.string().default(""), builtin: z.boolean().optional(), aliases: z.array(z.string()).default([]),
})) }) }) });

/** Claude Code ends a skill's description with where it came from. */
const CLAUDE_SOURCE = / \((?:user|project|local|claude\.ai sync)\)$/;

async function askClaude(exec: AgentCommandsExec, at: CommandTerminal): Promise<Answer> {
  const answer = await exec({
    argv: ["bash", "-c", ASK, "ask", '"control_response"', "claude", "-p", "--input-format", "stream-json", "--output-format", "stream-json",
      "--verbose", "--no-session-persistence", "--settings", '{"disableAllHooks":true}', "--strict-mcp-config"],
    input: '{"type":"control_request","request_id":"1","request":{"subtype":"initialize"}}\n',
    on: at.on, cwd: at.cwd, timeout: ANSWER_SECONDS,
  });
  const { commands } = claudeAnswer.parse(JSON.parse(answer)).response.response;
  const own = new Set(commands.flatMap((command) => (command.builtin ? [`/${command.name}`] : [])));
  const listed = [
    ...BUILTIN_COMMANDS.claude!.filter((command) => own.has(command.text)),
    ...commands.filter((command) => !command.builtin && !command.name.startsWith("__")).map(({ name, description }) => {
      const plugin = `(${name.split(":")[0]}) `;
      return skillCommand(`/${name}`, (description.startsWith(plugin) ? description.slice(plugin.length) : description).replace(CLAUDE_SOURCE, ""));
    }),
  ];
  return { commands: listed, names: new Set(commands.flatMap((command) => [command.name, ...command.aliases])) };
}

const codexAnswer = z.object({ result: z.object({ data: z.array(z.object({ skills: z.array(z.object({
  name: z.string(), description: z.string().default(""), enabled: z.boolean(),
})) })) }) });

async function askCodex(exec: AgentCommandsExec, at: CommandTerminal): Promise<ExternalAgentCommand[]> {
  const input = [
    { id: 1, method: "initialize", params: { clientInfo: { name: "openmausbot", version: "1" } } },
    { method: "initialized" },
    { id: 2, method: "skills/list", params: { cwds: at.cwd ? [at.cwd] : [] } },
  ].map((message) => `${JSON.stringify(message)}\n`).join("");
  const answer = await exec({
    argv: ["bash", "-c", ASK, "ask", '"id":2,', "codex", "app-server"],
    input, on: at.on, cwd: at.cwd, timeout: ANSWER_SECONDS,
  });
  const skills = codexAnswer.parse(JSON.parse(answer)).result.data.flatMap((folder) => folder.skills);
  return [...BUILTIN_COMMANDS.codex!, ...skills.filter((skill) => skill.enabled).map((skill) => skillCommand(`$${skill.name}`, skill.description))];
}

const AGY_CONFIG = `printf '%s\\0' "$HOME"; for f in config skills; do cat "$HOME/.gemini/config/$f.json" 2>/dev/null; printf '\\0'; done`;
/** Every SKILL.md one level under the project's folders, up to its repository's root, then agy's own, then the ones given. */
const AGY_SKILLS = `d=$(pwd -P); top=$(git rev-parse --show-toplevel 2>/dev/null) || top=$d; g="$HOME/.gemini"
set -- "$g/config/skills" "$g"/config/plugins/*/skills "$g/skills" "$@"
own=(); while :; do own+=("$d/.agents/skills"); [ "$d" = "$top" ] || [ "$d" = / ] && break; d=$(dirname "$d"); done
for s in "\${own[@]}" "$@"; do for f in "$s"/*/SKILL.md; do [ -f "$f" ] && printf '%s\\0' "$f" && head -c 8192 "$f" && printf '\\0'; done; done; true`;

const agyConfig = z.object({ plugins: z.record(z.string(), z.object({ enabled: z.boolean().optional() })).default({}) });
// shortcut: skills.json files that this one `inherits` are not read, add them when one does.
const agyMounts = z.object({ entries: z.array(z.object({
  path: z.string(), include_only: z.array(z.string()).optional(), exclude: z.array(z.string()).optional(),
})).default([]) });
const skillHead = z.object({ name: z.string(), description: z.string() });

async function readAgy(exec: AgentCommandsExec, at: CommandTerminal): Promise<ExternalAgentCommand[]> {
  const run = (script: string, ...args: string[]) => exec({ argv: ["bash", "-c", script, "read", ...args], on: at.on, cwd: at.cwd, timeout: ANSWER_SECONDS });
  const [home = "", config, mounts] = (await run(AGY_CONFIG)).split("\0");
  const { plugins } = agyConfig.parse(JSON.parse(config || "{}"));
  const entries = agyMounts.parse(JSON.parse(mounts || "{}")).entries
    .map((entry) => ({ ...entry, path: entry.path.replace(/^~(?=\/|$)/, home).replace(/\/+$/, "") }));
  const files = (await run(AGY_SKILLS, ...entries.map((entry) => entry.path))).split("\0");

  const root = `${home}/.gemini/config`;
  const skills = new Map<string, ExternalAgentCommand>();
  for (let i = 0; i + 1 < files.length; i += 2) {
    const folder = posix.dirname(files[i]!), mount = posix.dirname(folder), dir = posix.basename(folder);
    const entry = entries.find((candidate) => candidate.path === mount);
    if (entry?.exclude?.includes(dir) || (entry?.include_only && !entry.include_only.includes(dir))) continue;
    const plugin = mount.startsWith(`${root}/plugins/`) ? posix.basename(posix.dirname(mount)) : undefined;
    if (plugin && plugins[plugin]?.enabled === false) continue;
    const head = skillHead.safeParse(frontMatter(files[i + 1]!));
    if (!head.success) continue;
    const { name, description } = head.data;
    // Antigravity 1.6.4 names a mounted skill by its path when a folder on it is called "plugins".
    const text = plugin ? `/${plugin}:${name}`
      : entry && mount.split("/").includes("plugins") ? `/config:${posix.relative(`${root}/skills`, mount).replaceAll("/", ":")}:${name}` : `/${name}`;
    if (!skills.has(text)) skills.set(text, skillCommand(text, description));
  }
  return [...BUILTIN_COMMANDS.antigravity!, ...skills.values()];
}

function frontMatter(text: string): unknown {
  const head = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  try { return head === undefined ? undefined : parseYaml(head); } catch { return undefined; }
}

async function ask(exec: AgentCommandsExec, at: CommandTerminal): Promise<Answer | undefined> {
  if (at.windows) return undefined;
  if (at.program === "claude") return askClaude(exec, at);
  return { commands: await (at.program === "codex" ? askCodex(exec, at) : readAgy(exec, at)) };
}

const keptSchema = z.array(z.object({
  key: z.string(), commands: z.array(z.object({ text: z.string(), about: z.string(), group: z.enum(["builtin", "skill"]), tap: z.enum(["send", "fill", "confirm"]) })),
  names: z.array(z.string()).optional(),
}));
/** A folder's answer can hold hundreds of skills. */
const MOST_KEPT = 20;

/** Answers are kept per machine, program and folder, in `file` too, and an old one is given while the program is asked
 * again. One program is asked at a time: Claude takes 300 MB to start. */
export function createAgentCommands(exec: AgentCommandsExec, { file, now = Date.now }: { file?: string; now?: () => number } = {}) {
  const kept = new Map<string, Answer & { until: number }>(), asking = new Map<string, Promise<boolean>>();
  let last: Promise<unknown> = Promise.resolve();
  const keyOf = (at: CommandTerminal) => JSON.stringify([at.on, at.program, at.cwd]);
  try {
    for (const { key, commands, names } of keptSchema.parse(JSON.parse(readFileSync(file ?? "", "utf8")))) kept.set(key, { commands, ...(names ? { names: new Set(names) } : {}), until: 0 });
  } catch { /* nothing kept yet */ }
  const save = () => {
    if (!file) return;
    for (const key of [...kept.keys()].slice(0, -MOST_KEPT)) kept.delete(key);
    const rows = [...kept].map(([key, { commands, names }]) => ({ key, commands, ...(names ? { names: [...names] } : {}) }));
    try { writeFileAtomic(file, `${JSON.stringify(rows)}\n`, { mode: 0o600 }); } catch { /* asked again after a restart */ }
  };

  /** Asks the program, or joins the asking that goes on. False when it does not answer. */
  const refresh = (at: CommandTerminal): Promise<boolean> => {
    const key = keyOf(at), running = asking.get(key);
    if (running) return running;
    const mine = last.then(async () => {
      const answered = await ask(exec, at).catch(() => null);
      const before = kept.get(key);
      kept.delete(key);
      if (answered === null) kept.set(key, { commands: before?.commands ?? [...BUILTIN_COMMANDS[at.program]!], names: before?.names, until: now() + KEPT_UNANSWERED_MS });
      else {
        kept.set(key, { ...(answered ?? { commands: [...BUILTIN_COMMANDS[at.program]!] }), until: now() + KEPT_MS });
        save();
      }
      return answered !== null;
    }).finally(() => asking.delete(key));
    asking.set(key, mine);
    last = mine;
    return mine;
  };
  const isOld = (at: CommandTerminal) => (kept.get(keyOf(at))?.until ?? 0) <= now();
  const listed = (at: CommandTerminal): readonly ExternalAgentCommand[] => kept.get(keyOf(at))?.commands ?? BUILTIN_COMMANDS[at.program] ?? [];

  return {
    async list(at: CommandTerminal): Promise<readonly ExternalAgentCommand[]> {
      if (BUILTIN_COMMANDS[at.program] && isOld(at)) await refresh(at);
      return listed(at);
    },
    /** What is known at once. `asking`: the program is being asked, and there may be more to it soon. */
    known(at: CommandTerminal): { commands: readonly ExternalAgentCommand[]; asking: boolean } {
      const old = Boolean(BUILTIN_COMMANDS[at.program]) && isOld(at);
      if (old) void refresh(at);
      return { commands: listed(at), asking: old };
    },
    /** Whether the program is sure not to have the command `text` starts with. Only Claude Code tells all it has, and it
     * is asked only about one it has not told of. */
    async lacks(at: CommandTerminal, text: string): Promise<boolean> {
      const name = /^\/([\w:.-]+)(?=\s|$)/.exec(text)?.[1];
      if (at.program !== "claude" || !name || name.startsWith("mcp__") || CLAUDE_TERMINAL_ONLY.has(name)) return false;
      if (kept.get(keyOf(at))?.names?.has(name) || BUILTIN_COMMANDS.claude!.some((command) => command.text === `/${name}`)) return false;
      const answered = await refresh(at), names = kept.get(keyOf(at))?.names;
      return answered && Boolean(names && !names.has(name));
    },
  };
}
