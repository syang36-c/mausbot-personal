// What a tool call reads, judged from its raw name and arguments: the todo gate asks before a bot acts on outside text.
import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR } from "./config.ts";
import type { RuntimeEvent } from "./contracts.ts";
import { bridgedCallTarget, FIND_TOOL, USE_TOOL } from "./drivers/agents-bridge.ts";
import { windowsToWslPath, wslToWindowsPath } from "./harness/wsl-launch.ts";

export type ToolReads = NonNullable<Extract<RuntimeEvent, { type: "item.started" }>["reads"]>;

const SHELL = new Set(["bash", "shell", "powershell", "shell_command", "exec_command", "run_command", "execute", "execute_command", "run_terminal_cmd", "run_shell_command", "terminal", "usershell", "commandexecution"]);
const BACKGROUND = new Set(["bashoutput", "killshell", "killbash", "taskstop"]);
const FILES = new Set(["read", "write", "edit", "multiedit", "notebookedit", "notebookread", "grep", "glob", "ls", "find", "read_file", "write_file", "edit_file", "list_dir", "list_directory", "list_files", "search_files", "replace", "view", "apply_patch", "filechange"]);
const OWN = new Set(["todowrite", "todoread", "toolsearch", "skill", "update_plan", "taskcreate", "taskupdate", "taskget", "tasklist", "enterplanmode", "exitplanmode", "askuserquestion", "ask_user"]);
/** File tools that stay in the workspace when they name no path. */
const NEEDS_NO_PATH = new Set(["grep", "glob", "ls", "find", "list_dir", "list_directory", "list_files", "search_files"]);
/** OpenMausBot's own `agents` tools that answer with this machine's records only. */
const LOCAL_AGENT_TOOLS = new Set([FIND_TOOL, "person_todos", "leave_card", "check_back", "trigger", "delete_trigger", "wait_until", "list_waits", "cancel_wait", "memory_update", "list_bots", "list_rooms", "list_models", "show_widget", "pin_widget", "unpin_widget", "create_options_card", "attach_file"]);
export const PATH_KEYS = ["path", "file_path", "filePath", "target_file", "file", "uri", "filename", "notebook_path", "Path", "paths", "directory", "dir", "directory_path", "absolute_path", "AbsolutePath", "DirectoryPath", "SearchPath", "SearchDirectory", "TargetFile"];

const NETWORK = new Set(["curl", "wget", "gh", "ssh", "scp", "sftp", "rsync", "ftp", "nc", "ncat", "telnet", "http", "https", "xh", "aria2c", "ping", "dig", "nslookup", "invoke-webrequest", "iwr", "invoke-restmethod", "irm", "start-bitstransfer"]);
const NETWORK_SUBCOMMANDS: Record<string, ReadonlySet<string>> = {
  git: new Set(["fetch", "pull", "clone", "ls-remote", "push", "submodule"]),
  npm: new Set(["install", "i", "ci", "add", "view", "exec"]), pnpm: new Set(["install", "i", "add", "view", "dlx"]),
  yarn: new Set(["install", "add", "dlx"]), pip: new Set(["install", "download"]), pip3: new Set(["install", "download"]),
};
const WRAPPERS = new Set(["sudo", "env", "time", "nohup", "nice", "command", "exec", "xargs", "timeout", "&"]);
const EXPRESSION_FIRST = new Set(["grep", "rg", "sed"]);
const INNER_SHELLS = new Set(["sh", "bash", "zsh", "dash", "powershell", "pwsh", "cmd"]);

/** Files that say what the turn was told already: the tool descriptions agy writes out to read before a call (its home
 * is the distribution's when it runs in WSL), and the bot's own folders and instructions. */
function alreadyTold(path: string, cwd: string): boolean {
  const at = posix.resolve(windowsToWslPath(cwd), windowsToWslPath(path)), under = (folder: string, of = at) => posix.relative(windowsToWslPath(folder), of);
  // Security: only the folder the call runs in says which bot this is; with none, nobody's folder is its own.
  const bot = /^(?:task-)?workspaces\/([^/]+)(?:\/|$)/.exec(under(DATA_DIR, posix.normalize(windowsToWslPath(cwd))))?.[1];
  const mine = under(DATA_DIR);
  return /^\/(home\/[^/]+|root)\/\.gemini\/antigravity-cli\/mcp\/[^/]+\/[^/]+\.json$/.test(at)
    || /^\.gemini\/antigravity-cli\/mcp\/[^/]+\/[^/]+\.json$/.test(under(homedir()))
    || /^providers\/antigravity\/[^/]+\/antigravity-acp\/mcp\/[^/]+\/[^/]+\.json$/.test(mine)
    || (bot !== undefined && ([`workspaces/${bot}`, `task-workspaces/${bot}`].some((own) => mine === own || mine.startsWith(`${own}/`)) || mine === `bots/${bot}/SOUL.md`));
}

/** The path a `file://` URL names, decoded, in the writing of the system it names; null when it names none. */
function filePath(url: string): string | null {
  try {
    const path = fileURLToPath(url, { windows: /^file:\/\/(\/[a-z](:|%3a)|[^/])/i.test(url) });
    // Of the shares a URL can name, only the distribution's own files are this computer's.
    return !path.startsWith("\\\\") ? path : /^\\\\wsl(\.localhost|\$)\\/i.test(path) ? windowsToWslPath(path) : null;
  } catch {
    return null;
  }
}

function leaves(given: string, cwd: string | undefined): boolean {
  if (!cwd) return true;
  const named = /^file:\/\//i.test(given) ? filePath(given) : given;
  if (named === null) return true;
  // An engine inside WSL names files its own way over a Windows workspace.
  const path = /^[A-Za-z]:[\\/]/.test(cwd) && named.startsWith("/") ? wslToWindowsPath(named) : named;
  if (/^(~|\$HOME|\$\{HOME\}|%USERPROFILE%|\$env:)/i.test(path)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return true;
  if (alreadyTold(named, cwd)) return false;
  const paths = /^[A-Za-z]:[\\/]/.test(cwd) ? win32 : posix;
  const away = paths.relative(cwd, paths.resolve(cwd, path));
  return away === ".." || away.startsWith(`..${paths.sep}`) || paths.isAbsolute(away);
}

/** Commands split into their words; null for anything this small reader cannot take apart. */
function segments(command: string): string[][] | null {
  const out: string[][] = [[]];
  let word = "", quoted = false, quote = "";
  const end = () => { if (word || quoted) out.at(-1)!.push(word); word = ""; quoted = false; };
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!;
    if (quote) {
      if (c === quote) quote = "";
      else if (quote === '"' && (c === "`" || (c === "$" && command[i + 1] === "("))) return null;
      else word += c;
    } else if (c === '"' || c === "'") { quote = c; quoted = true; }
    else if (c === "`" || (c === "$" && command[i + 1] === "(") || (c === "<" && (command[i + 1] === "<" || command[i + 1] === "("))) return null;
    else if (c === "&" && (command[i - 1] === ">" || command[i + 1] === ">")) word += c;
    else if (c === ";" || c === "|" || c === "&" || c === "\n" || c === "(" || c === ")") { end(); out.push([]); }
    else if (c === " " || c === "\t" || c === "\r" || c === "<" || c === ">") end();
    else word += c;
  }
  if (quote) return null;
  end();
  return out.filter((words) => words.length);
}

/** Whether a shell command shows a sign of reaching the network or reading outside the workspace. A script that
 * connects without saying so is not seen. */
export function best_effort_command_reads_network(command: string, cwd: string | undefined): boolean {
  if (!command.trim() || /[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(command)) return true;
  const parts = segments(command);
  if (!parts?.length) return true;
  return parts.some((words) => {
    let at = 0;
    while (at < words.length && (/^[A-Za-z_]\w*=/.test(words[at]!) || WRAPPERS.has(words[at]!) || (at > 0 && /^(-|\d)/.test(words[at]!)))) at++;
    const program = (words[at] ?? "").split(/[\\/]/).at(-1)!.toLowerCase().replace(/\.exe$/, "");
    const rest = words.slice(at + 1);
    if (NETWORK.has(program)) return true;
    if (NETWORK_SUBCOMMANDS[program]?.has(rest.find((word, i) => !word.startsWith("-") && !/^-[Cc]$/.test(rest[i - 1] ?? "")) ?? "")) return true;
    if (INNER_SHELLS.has(program)) {
      const flag = rest.findIndex((word) => /^(-[a-z]*c|-command|\/c)$/i.test(word));
      if (flag >= 0) return best_effort_command_reads_network(rest.slice(flag + 1).join(" "), cwd);
    }
    const expression = EXPRESSION_FIRST.has(program) && !rest.some((word) => /^(-[a-zA-Z]*[ef]|--(regexp|file|expression))/.test(word))
      ? rest.findIndex((word) => !word.startsWith("-")) : -1;
    return rest.some((word, i) => {
      if (i === expression) return false;
      const value = word.replace(/^-[^=]*=/, "");
      return value !== "/dev/null" && /^([\\/~]|[A-Za-z]:[\\/]|\$HOME|\$\{HOME\}|%USERPROFILE%|\$env:)|(^|[\\/])\.\.([\\/]|$)/i.test(value) && leaves(value, cwd);
    });
  });
}

export function classifyRead(call: { tool: string; args?: unknown; cwd?: string; server?: string }): ToolReads {
  const mounted = call.server === undefined ? /^(?:mcp__(.+?)__|(agents)__?)(.+)$/.exec(call.tool) : null;
  const server = mounted ? mounted[1] ?? mounted[2] : call.server?.replace(/^openmausbot_/, "");
  let tool = mounted ? mounted[3]! : call.tool;
  if (server === "agents") {
    const target = bridgedCallTarget(tool, call.args);
    // With arguments that name no tool the server only refuses the call, so nothing runs.
    if (tool === USE_TOOL && !target && Object.keys(call.args ?? {}).length && !(call.args as { name?: unknown }).name) return "none";
    tool = target ?? (tool === USE_TOOL ? "" : tool);
  }
  if (server !== undefined) return ((server === "data" || server === "ogb") && !tool.includes("__")) || (server === "agents" && LOCAL_AGENT_TOOLS.has(tool)) ? "none" : "outside";
  const name = tool.toLowerCase();
  const args = (call.args && typeof call.args === "object" ? call.args : {}) as Record<string, unknown>;
  if (OWN.has(name)) return "none";
  if (BACKGROUND.has(name)) return "local";
  if (SHELL.has(name)) {
    const from = args.cwd ?? args.Cwd ?? args.workdir;
    if (typeof from === "string" && leaves(from, call.cwd)) return "outside";
    const command = args.command ?? args.cmd ?? args.CommandLine;
    const text = Array.isArray(command) ? command.join(" ") : typeof command === "string" ? command : "";
    return best_effort_command_reads_network(text, call.cwd) ? "outside" : "local";
  }
  if (!FILES.has(name) || !call.cwd) return "outside";
  const changed = [args.changes].flat().map((change) => (change as { path?: unknown } | undefined)?.path);
  const named = [...changed, ...PATH_KEYS.flatMap((key) => [args[key]].flat())].filter((value): value is string => typeof value === "string");
  if (name === "glob" && typeof args.pattern === "string") named.push(args.pattern);
  if (!named.length) return NEEDS_NO_PATH.has(name) ? "none" : "outside";
  return named.some((path) => leaves(path, call.cwd)) ? "outside" : "none";
}
