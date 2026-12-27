/** The commands and skills a terminal's program takes: a short table of its own, and the skills it reports or, for Antigravity, mounts. */
import { posix } from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import type { ExternalAgentCommand } from "../../shared/external-agents.ts";
import { oneLine } from "./adapters/agy-transcript.ts";

/** Where a program runs: `on` as herdr-core names the machine, absent for the one the core is on. A program on Windows itself is not asked: Codex 0.178 took over 5 s there. */
export interface CommandTerminal { program: string; on?: string; windows?: boolean; cwd?: string }

/** herdr-core `machine.exec`; gives what the program wrote. */
export type AgentCommandsExec = (params: { argv: string[]; input?: string; on?: string; cwd?: string; timeout: number }) => Promise<string>;

const KEPT_MS = 5 * 60_000;
const KEPT_UNANSWERED_MS = 30_000;
const ANSWER_SECONDS = 5;

const builtin = (name: string, about: string, tap: ExternalAgentCommand["tap"] = "send"): ExternalAgentCommand => ({ text: `/${name}`, about, group: "builtin", tap });
const COMPACT = builtin("compact", "压缩对话，腾出空间");
const CLEAR = builtin("clear", "清空对话，从头开始", "confirm");
const MENUS = [
  COMPACT, builtin("model", "换模型"), CLEAR, builtin("effort", "调思考强度"),
  builtin("context", "看上下文用了多少"), builtin("usage", "看额度还剩多少"),
];

/** Checked against Claude Code 2.1.358, Codex 0.180.0 and Antigravity 1.6.4. Codex sets the effort in `/model`. */
const BUILTIN: Readonly<Record<string, readonly ExternalAgentCommand[]>> = {
  claude: [
    ...MENUS, builtin("goal", "定个目标，做到为止", "fill"), builtin("loop", "隔一段时间重复做一件事", "fill"),
    builtin("simplify", "精简改过的代码", "fill"), builtin("security-review", "检查改动的安全问题", "fill"),
    builtin("init", "给项目写 CLAUDE.md", "fill"), builtin("recap", "一句话说说做到哪了"),
  ],
  codex: [
    COMPACT, builtin("model", "换模型和思考强度"), CLEAR, builtin("status", "看上下文、额度和当前设置"),
    builtin("review", "审查改动"), builtin("init", "给项目写 AGENTS.md", "fill"),
  ],
  antigravity: [
    ...MENUS, builtin("plan", "先想好方案再动手", "fill"), builtin("goal", "定个目标，做到为止", "fill"),
    builtin("grill-me", "反复提问，把方案问清楚", "fill"), builtin("browser", "用浏览器办事", "fill"),
    builtin("schedule", "定时或重复做一件事", "fill"), builtin("teamwork", "让几个 AI 一起做大项目", "fill"),
    builtin("learn", "把刚学到的记成规则或技能", "fill"), builtin("boost", "多个 AI 合力解决难题", "fill"),
  ],
};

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
    ...BUILTIN.claude!.filter((command) => own.has(command.text)),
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
  return [...BUILTIN.codex!, ...skills.filter((skill) => skill.enabled).map((skill) => skillCommand(`$${skill.name}`, skill.description))];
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
  return [...BUILTIN.antigravity!, ...skills.values()];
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

/** Answers are kept per machine, program and folder, and one program is asked at a time: Claude takes 300 MB to start. */
export function createAgentCommands(exec: AgentCommandsExec, now: () => number = Date.now) {
  const kept = new Map<string, { until: number; answer: Promise<Answer> }>();
  let last: Promise<unknown> = Promise.resolve();
  const keyOf = (at: CommandTerminal) => JSON.stringify([at.on, at.program, at.cwd]);

  const read = (at: CommandTerminal): Promise<Answer> => {
    const table = BUILTIN[at.program];
    if (!table) return Promise.resolve({ commands: [] });
    const hit = kept.get(keyOf(at));
    if (hit && hit.until > now()) return hit.answer;
    const entry = { until: Infinity, answer: last.then(async (): Promise<Answer> => {
      try {
        const answered = await ask(exec, at);
        entry.until = now() + KEPT_MS;
        return answered ?? { commands: [...table] };
      } catch {
        entry.until = now() + KEPT_UNANSWERED_MS;
        return { commands: [...table] };
      }
    }) };
    kept.set(keyOf(at), entry);
    last = entry.answer;
    return entry.answer;
  };

  return {
    list: async (at: CommandTerminal): Promise<readonly ExternalAgentCommand[]> => (await read(at)).commands,
    /** Whether the program is sure not to have the command `text` starts with. Only Claude Code tells all it has. */
    async lacks(at: CommandTerminal, text: string): Promise<boolean> {
      const name = /^\/([\w:.-]+)(?=\s|$)/.exec(text)?.[1];
      if (at.program !== "claude" || !name || name.startsWith("mcp__") || CLAUDE_TERMINAL_ONLY.has(name)) return false;
      const missing = async () => { const { names } = await read(at); return Boolean(names && !names.has(name)); };
      if (!await missing()) return false;
      kept.delete(keyOf(at));
      return missing();
    },
  };
}
