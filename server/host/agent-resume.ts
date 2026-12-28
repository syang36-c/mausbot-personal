// How Claude Code, Codex and Antigravity take up a conversation again in a terminal, with the options they ran with.
import type { TerminalModelChoice } from "../../shared/external-agents.ts";

const quote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

export type ResumableProgram = "claude" | "codex" | "antigravity";
/** `startedAt`: when the program that has it open was started, in ms. */
export interface Conversation { program: ResumableProgram; id: string; cwd: string; args: string[]; startedAt?: number }

/** What an option takes after it: nothing, one word, or every word up to the next option. */
type Takes = 0 | 1 | "many";
interface ResumableCli {
  name: string;
  /** Lists the conversations to pick from. */
  pick: string;
  resume(args: string[], id: string): string[];
  /** The options a resumed conversation keeps. A new prompt, another session or an output format is not among them. */
  keeps: Record<string, Takes>;
  /** Started like this it answers once and ends, so there is no conversation to go back to. */
  oneShot(args: readonly string[]): boolean;
}

export const RESUMABLE: Record<ResumableProgram, ResumableCli> = {
  // claude 2.1
  claude: {
    name: "Claude", pick: "claude --resume",
    resume: (args, id) => ["claude", ...args, "--resume", id],
    keeps: {
      "--dangerously-skip-permissions": 0, "--allow-dangerously-skip-permissions": 0, "--permission-mode": 1,
      "--allowedTools": "many", "--allowed-tools": "many", "--disallowedTools": "many", "--disallowed-tools": "many", "--tools": "many",
      "--add-dir": "many", "--settings": 1, "--setting-sources": 1, "--mcp-config": "many", "--strict-mcp-config": 0,
      "--model": 1, "--effort": 1, "--autocompact": 1, "--agent": 1,
    },
    oneShot: (args) => args.includes("-p") || args.includes("--print"),
  },
  // codex-cli 0.180: a repeated switch is an error, and another folder than the conversation's opens a question.
  codex: {
    name: "Codex", pick: "codex resume",
    resume: (args, id) => ["codex", "resume", ...args, id],
    keeps: {
      "--dangerously-bypass-approvals-and-sandbox": 0, "--yolo": 0, "--approve-for-me": 0, "--dangerously-bypass-hook-trust": 0,
      "-a": 1, "--ask-for-approval": 1, "-s": 1, "--sandbox": 1, "--add-dir": 1, "-c": 1, "--config": 1, "-p": 1, "--profile": 1,
      "-m": 1, "--model": 1, "--oss": 0, "--local-provider": 1, "--enable": 1, "--disable": 1, "--search": 0, "--no-daemon": 0, "--no-alt-screen": 0,
    },
    oneShot: (args) => ["exec", "e", "review"].includes(args[0] ?? ""),
  },
  // agy 1.6
  antigravity: {
    name: "Antigravity", pick: "agy",
    resume: (args, id) => ["agy", ...args, "--conversation", id],
    keeps: {
      "--dangerously-skip-permissions": 0, "--sandbox": 0, "--mode": 1, "--model": 1, "--effort": 1, "--agent": 1,
      "--add-dir": 1, "--settings": 1, "--project": 1, "--server": 0, "--no-server": 0,
    },
    oneShot: (args) => args.some((arg) => /^--?(?:p|print|prompt)(?:=|$)/.test(arg)),
  },
};

/** The options of a program's own command line that it is resumed with, or null when it ran one-shot. */
export function keptArgs(program: ResumableProgram, argv: readonly string[]): string[] | null {
  const { keeps, oneShot } = RESUMABLE[program];
  const args = argv.slice(1);
  if (oneShot(args)) return null;
  const kept: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") break;
    const [flag] = arg.split("=", 1) as [string];
    const takes = Object.hasOwn(keeps, flag) ? keeps[flag] : undefined;
    if (takes === undefined) continue;
    if (arg !== flag) { kept.push(arg); continue; }
    if (takes === 0) { if (!kept.includes(arg)) kept.push(arg); continue; }
    kept.push(arg);
    if (takes === 1) { if (i + 1 < args.length) kept.push(args[++i]!); continue; }
    while (i + 1 < args.length && !args[i + 1]!.startsWith("-")) kept.push(args[++i]!);
  }
  return kept;
}

/** Codex takes `-c key=value` with a TOML value, or plain text where that is none: a string is 'as it stands' or "with escapes". */
function codexSetting(word: string): { key: string; value: string } {
  const at = word.indexOf("="), key = word.slice(0, at).trim(), value = word.slice(at + 1).trim();
  if (value.length > 1 && value.startsWith("'") && value.endsWith("'")) return { key, value: value.slice(1, -1) };
  try { return { key, value: value.startsWith('"') ? String(JSON.parse(value)) : value }; } catch { return { key, value }; }
}
const CODEX_PARTS: Readonly<Record<string, keyof TerminalModelChoice>> = { model: "model", model_reasoning_effort: "effort" };

/** A program's own options without those that say what it runs on, and what they say. */
function splitModel(program: ResumableProgram, args: readonly string[]): { rest: string[] } & TerminalModelChoice {
  const rest: string[] = [], said: TerminalModelChoice = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!, at = arg.startsWith("--") ? arg.indexOf("=") : -1, flag = at < 0 ? arg : arg.slice(0, at);
    const value = at < 0 ? args[i + 1] : arg.slice(at + 1);
    const setting = program === "codex" && (flag === "-c" || flag === "--config") ? codexSetting(value ?? "") : undefined;
    const part = setting ? CODEX_PARTS[setting.key] : flag === "--model" || (program === "codex" && flag === "-m") ? "model"
      : program !== "codex" && flag === "--effort" ? "effort" : undefined;
    if (!part) { rest.push(arg); continue; }
    said[part] = setting ? setting.value : value;
    if (at < 0) i++;
  }
  return { rest, ...said };
}

/** What a program was told to run on when it was started. */
export function argsModel(program: ResumableProgram, args: readonly string[]): TerminalModelChoice {
  const { model, effort } = splitModel(program, args);
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

/** The options with the model a conversation is on now in place of the one it was started with. Without one Claude Code 2.1 goes
 * back to what it last answered with, Codex 0.180 forgets the thinking level, and agy 1.6 takes the default of new conversations. */
export function withModel(program: ResumableProgram, args: readonly string[], { model, effort }: TerminalModelChoice): string[] {
  return [
    ...splitModel(program, args).rest, ...(model ? ["--model", model] : []),
    ...(effort ? program === "codex" ? ["-c", `model_reasoning_effort="${effort}"`] : ["--effort", effort] : []),
  ];
}

/** The line that takes the conversation up again, or null when it cannot be typed safely. `command` keeps the shell's
 * aliases out, which may add permissions the conversation did not have. */
export function resumeLine({ program, id, cwd, args }: Conversation): string | null {
  return /^[\w-]+$/.test(id) ? typedLine(cwd, RESUMABLE[program].resume(args, id)) : null;
}

/** The line that runs a program in a folder, or null when it cannot be typed safely. */
export function typedLine(cwd: string, argv: readonly string[]): string | null {
  const words = [cwd, ...argv];
  // oxlint-disable-next-line no-control-regex -- what is typed never carries a control character, which a terminal would act on
  if (!cwd.startsWith("/") || words.some((word) => /[\u0000-\u001f\u007f]/.test(word))) return null;
  const [folder, ...command] = words.map(quote);
  return `cd ${folder} && command ${command.join(" ")}`;
}
