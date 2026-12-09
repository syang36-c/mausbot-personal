/** Which program a herdr terminal runs: from OSC 7501 `app` or the foreground argv (herdr-client.ts lists terminals). */
const SHELL_NAMES = new Set(["zsh", "bash", "fish", "sh", "dash", "nu", "pwsh", "powershell", "cmd", "elvish", "xonsh", "tcsh", "csh", "ksh", "ion"]);
const INTERPRETER_NAMES = new Set(["node", "bun", "bunx", "deno", "python", "python3", "npx", "pnpm", "yarn", "uv", "uvx", "ruby", "bundle", "env", "sudo", "nice", "time"]);
export const PROGRAM_ALIASES: Readonly<Record<string, string>> = {
  claude: "claude", "claude-code": "claude", codex: "codex", agy: "antigravity", antigravity: "antigravity",
  pi: "pi", pig: "pig", opencode: "opencode", cursor: "cursor", "cursor-agent": "cursor", agent: "cursor",
  copilot: "copilot", "github-copilot": "copilot", amp: "amp", grok: "grok", "grok-build": "grok",
  goose: "goose", gemini: "gemini", kimi: "kimi", "kimi-code": "kimi", kimicodecli: "kimi",
  kiro: "kiro", "kiro-cli": "kiro", hermes: "hermes", crush: "crush", omp: "omp", "oh-my-pi": "omp", qoder: "qoder", qodercli: "qoder",
};
const PS_QUOTES = new Set(["'", "\u2018", "\u2019", "\u201A", "\u201B"]);

export function executableStem(raw: string): string {
  const trimmed = (raw.split(/[/\\]/).pop() ?? raw).replace(/^-+/, "");
  return trimmed.toLowerCase().endsWith(".exe") ? trimmed.slice(0, -4) : trimmed;
}

function parsePowerShellWords(line: string): string[] | null {
  if (!line.startsWith("& ")) return null;
  const words: string[] = [];
  for (let i = 2; i < line.length; ) {
    if (line[i] === " ") { i += 1; continue; }
    if (!PS_QUOTES.has(line[i]!)) return null;
    i += 1;
    let word = "";
    while (i < line.length) {
      const cur = line[i++]!;
      if (PS_QUOTES.has(cur)) {
        if (i < line.length && PS_QUOTES.has(line[i]!)) { word += line[i++]!; continue; }
        break;
      }
      word += cur;
    }
    words.push(word);
  }
  return words;
}

/** Classifies a terminal's active program from OSC 7501 `app` or foreground `argv`. */
export function classifyHerdrProgram(statusApp: string | null | undefined, argv: ReadonlyArray<string>): string {
  const cleanApp = statusApp?.trim().toLowerCase();
  if (cleanApp) return PROGRAM_ALIASES[cleanApp] ?? cleanApp;
  if (argv.length === 0) return "shell";
  const firstLower = executableStem(argv[0]!).toLowerCase();
  if (
    argv.length > 4 && SHELL_NAMES.has(firstLower) && argv[1]!.startsWith("-") && argv[1]!.endsWith("c") &&
    (argv[2]!.includes('"$@"') || argv[2]!.startsWith("command $argv[2..]"))
  ) {
    return classifyHerdrProgram(null, argv.slice(4));
  }
  if (argv.length === 4 && SHELL_NAMES.has(firstLower) && argv[1] === "-NoExit" && argv[2] === "-Command") {
    const inner = parsePowerShellWords(argv[3]!);
    return inner?.length ? classifyHerdrProgram(null, inner) : "shell";
  }
  if (INTERPRETER_NAMES.has(firstLower)) {
    for (const arg of argv.slice(1)) {
      if (arg.startsWith("-")) continue;
      const stem = executableStem(arg).replace(/\.(c?js|mjs|ts|py|rb)$/i, "").toLowerCase();
      const matched = PROGRAM_ALIASES[stem];
      if (matched && !INTERPRETER_NAMES.has(matched)) return matched;
    }
  }
  return PROGRAM_ALIASES[firstLower] ?? (SHELL_NAMES.has(firstLower) ? "shell" : (firstLower || "program"));
}
