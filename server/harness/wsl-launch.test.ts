import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { removeTempDir } from "../testing/cleanup.ts";
import {
  isWslMirroredNetworking,
  launchesThroughWsl,
  parseWslNetworkingMode,
  probeWslMirroredLoopback,
  translateWorkspacePath,
  windowsToWslPath,
  withWslLoopbackEnv,
  withWslNotice,
  WSL_ENGINE_WARNING,
  WSL_LOGIN_LAUNCH,
  WSL_NETWORKING_ENV,
  engineFolder,
  engineHostPath,
  wslAcpStdioServers,
  wslCliFinder,
  wslExecArgs,
  wslLaunchEnv,
  parseWslClis,
  wslSpawn,
  wslStdioServer,
  wslToWindowsPath,
} from "./wsl-launch.ts";

describe("launchesThroughWsl", () => {
  it.each([
    "wsl hermes",
    "wsl.exe -d Ubuntu -- hermes",
    "WSL.EXE hermes",
    "C:\\Windows\\System32\\wsl.exe hermes",
    "\"C:\\Windows\\System32\\wsl.exe\" -e hermes",
    "C:/Windows/System32/wsl.exe hermes",
    "C:\\Windows\\System32\\bash.exe -c hermes",
    "C:\\Windows\\Sysnative\\bash.exe -c hermes",
  ])("counts %s on Windows", (cli) => {
    expect(launchesThroughWsl(cli, "win32")).toBe(true);
  });

  it.each([
    undefined,
    "",
    "hermes",
    "C:\\Users\\me\\AppData\\Local\\hermes\\hermes.exe",
    "\"C:\\Program Files\\Git\\bin\\bash.exe\" -c hermes",
    "bash -c hermes",
    "C:\\tools\\wslhermes.exe",
    "hermes --profile wsl",
  ])("does not count %s on Windows", (cli) => {
    expect(launchesThroughWsl(cli, "win32")).toBe(false);
  });

  it.each(["linux", "darwin"] as const)("never counts anything on %s", (platform) => {
    expect(launchesThroughWsl("wsl hermes", platform)).toBe(false);
    expect(launchesThroughWsl("/usr/bin/wsl", platform)).toBe(false);
  });
});

describe("parseWslNetworkingMode and isWslMirroredNetworking", () => {
  it("parses .wslconfig [wsl2] networkingMode ignoring comments and other sections", () => {
    const cfg = [
      "# comment",
      "[wsl2]",
      "memory=40GB",
      "networkingMode=mirrored # shared loopback",
      "[experimental]",
      "networkingMode=nat",
    ].join("\r\n");
    expect(parseWslNetworkingMode(cfg)).toBe("mirrored");
    expect(parseWslNetworkingMode("[wsl2]\nnetworkingMode = NAT\n")).toBe("nat");
    expect(parseWslNetworkingMode("[experimental]\nnetworkingMode=mirrored\n")).toBeUndefined();
  });

  it("detects mirrored mode from Windows .wslconfig, Linux wslinfo, or env override", async () => {
    const tempHome = mkdtempSync(join(tmpdir(), "omb-wslcfg-"));
    try {
      expect(isWslMirroredNetworking({ platform: "win32", homeDir: tempHome, env: {} })).toBe(false);
      writeFileSync(join(tempHome, ".wslconfig"), "[wsl2]\nnetworkingMode=mirrored\n", "utf8");
      expect(isWslMirroredNetworking({ platform: "win32", homeDir: tempHome, env: {} })).toBe(true);
      expect(isWslMirroredNetworking({ platform: "win32", homeDir: tempHome, env: { [WSL_NETWORKING_ENV]: "nat" } })).toBe(false);
      expect(isWslMirroredNetworking({ platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu-24.04" }, wslInfo: () => "mirrored\n" })).toBe(true);
      expect(isWslMirroredNetworking({ platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu-24.04" }, wslInfo: () => "nat\n" })).toBe(false);
    } finally {
      await removeTempDir(tempHome);
    }
  });
});

describe("WSL <-> Windows path and env helpers", () => {
  it("translates drive and UNC paths between Windows and WSL", () => {
    expect(windowsToWslPath("C:\\Users\\admin\\project\\demo")).toBe("/mnt/c/Users/admin/project/demo");
    expect(windowsToWslPath("\\\\?\\D:\\data\\set")).toBe("/mnt/d/data/set");
    expect(windowsToWslPath("\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\project\\OpenMausBot"))
      .toBe("/home/yangshuo/project/OpenMausBot");
    expect(windowsToWslPath("\\\\?\\UNC\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo")).toBe("/home/yangshuo");

    expect(wslToWindowsPath("/mnt/c/Users/admin/.gemini/antigravity")).toBe("C:\\Users\\admin\\.gemini\\antigravity");
    expect(wslToWindowsPath("/mnt/c")).toBe("C:\\");
    expect(wslToWindowsPath("/home/yangshuo/project/OpenMausBot", "Ubuntu-24.04"))
      .toBe("\\\\wsl.localhost\\Ubuntu-24.04\\home\\yangshuo\\project\\OpenMausBot");
    expect(translateWorkspacePath("C:\\Users\\admin\\repo", "wsl")).toBe("/mnt/c/Users/admin/repo");
    expect(translateWorkspacePath("/mnt/c/Users/admin/repo", "win32")).toBe("C:\\Users\\admin\\repo");
  });

  it("populates NO_PROXY, no_proxy and deduplicated WSLENV entries", () => {
    const env: Record<string, string | undefined> = {
      NO_PROXY: "corp.local",
      WSLENV: "FOO/u:NO_PROXY/u",
    };
    withWslLoopbackEnv(env, ["OMB_HOOK_URL/u", "OMB_HOOK_TOKEN_FILE/p"]);
    expect(env.NO_PROXY).toBe("corp.local,127.0.0.1,localhost,::1");
    expect(env.no_proxy).toBe("corp.local,127.0.0.1,localhost,::1");
    expect(env.WSLENV).toBe("FOO/u:NO_PROXY/u:no_proxy/u:OMB_HOOK_URL/u:OMB_HOOK_TOKEN_FILE/p");
  });

  it("probes local loopback directly even when HTTP_PROXY points to a dead proxy", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200);
      res.end("ok");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as { port: number }).port;
    try {
      expect(await probeWslMirroredLoopback(`http://127.0.0.1:${port}`, 800)).toBe(true);
      expect(await probeWslMirroredLoopback("http://127.0.0.1:1", 200)).toBe(false);
    } finally {
      server.close();
    }
  });
});

describe("withWslNotice", () => {
  const wsl = "wsl.exe -d Ubuntu -- hermes";

  it("adds the WSL notice on Windows in NAT mode and suppresses it when mirrored networking is active", () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    try {
      expect(withWslNotice({ state: "available", authenticated: true, version: "1.2.3" }, wsl, { mirrored: false }))
        .toEqual({ state: "available", authenticated: true, version: "1.2.3", warning: WSL_ENGINE_WARNING });
      expect(withWslNotice({ state: "available", authenticated: true, version: "1.2.3" }, wsl, { mirrored: true }))
        .toEqual({ state: "available", authenticated: true, version: "1.2.3" });
      const own = { title: "Check ChatGPT connection", message: "plan" };
      expect(withWslNotice({ state: "available", warning: own }, wsl, { mirrored: false }).warning).toEqual(own);
      expect(withWslNotice({ state: "available" }, "hermes", { mirrored: false })).toEqual({ state: "available" });
      expect(withWslNotice({ state: "unavailable", reason: "no distro" }, wsl, { mirrored: false })).not.toHaveProperty("warning");
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });
});

describe("starting an engine inside WSL", () => {
  it("starts the program in the person's WSL environment, with Windows paths in its arguments as WSL paths", () => {
    const login = ["sh", "-c", WSL_LOGIN_LAUNCH, "sh"];
    expect(wslExecArgs(["-d", "Ubuntu", "--", "/bin/claude", "--settings", "C:\\Users\\a\\Temp\\omb-mcp-1\\auth-settings.json",
      "--add-dir", "\\\\wsl.localhost\\Ubuntu\\home\\u\\skills", "--settings", '{"a":"b c"}'])).toEqual(
      ["-d", "Ubuntu", "--exec", ...login, "/bin/claude", "--settings", "/mnt/c/Users/a/Temp/omb-mcp-1/auth-settings.json",
        "--add-dir", "/home/u/skills", "--settings", '{"a":"b c"}']);
    expect(wslExecArgs(["claude", "--version"])).toEqual(["--exec", ...login, "claude", "--version"]);
    expect(wslExecArgs(["-d", "Ubuntu", "-e", "claude"])).toEqual(["-d", "Ubuntu", "--exec", ...login, "claude"]);
    expect(wslExecArgs(["--list", "--quiet"])).toEqual(["--list", "--quiet"]);
  });

  it("hands into WSL every variable the app set, and none of Windows' own or the engine homes", () => {
    const env = { PATH: "C:\\bin;D:\\bin", SAME: "1", OMB_MCP_TOKEN_DATA: "t", OMB_HOOK_URL: "http://127.0.0.1:1/h", CODEX_HOME: "C:\\x",
      GIT_CONFIG_PARAMETERS: "'credential.helper=x'", WSLENV: "NO_PROXY/u:OMB_HOOK_URL/u" };
    expect(wslLaunchEnv(env, { PATH: "C:\\bin", SAME: "1" })).toBe("NO_PROXY/u:OMB_HOOK_URL/u:OMB_MCP_TOKEN_DATA");
  });

  it("sets a separate Claude home after the WSL login shell for all account calls", () => {
    const cli = "wsl.exe -d Ubuntu --exec claude";
    for (const args of [["auth", "login"], ["auth", "logout"], ["-p"]]) {
      const command = wslSpawn({ command: "wsl.exe", args: ["-d", "Ubuntu", "--exec", "claude", ...args] }, cli,
        { CLAUDE_CONFIG_DIR: "C:\\Accounts\\Work" }, "win32");
      expect(command.args.slice(7)).toEqual(["env", "CLAUDE_CONFIG_DIR=/mnt/c/Accounts/Work", "claude", ...args]);
    }
  });

  it("translates the injected home for a selected WSL distribution", () => {
    const resolved = { command: "wsl.exe", args: ["-d", "Work", "--", "qwen"], env: {} as NodeJS.ProcessEnv };
    const env = { QWEN_HOME: "C:\\Private Models\\qwen", WSLENV: "QWEN_HOME:KEEP/u" };
    const spawned = wslSpawn(resolved, "wsl.exe -d Work -- qwen", env, "win32", "QWEN_HOME");
    expect(spawned.args.slice(0, 3)).toEqual(["-d", "Work", "--exec"]);
    expect(spawned.env.WSLENV).toBe("QWEN_HOME/p:KEEP/u");
    expect(wslSpawn(resolved, "wsl.exe -d Work -- qwen", { QWEN_HOME: env.QWEN_HOME }, "win32", "QWEN_HOME").env.WSLENV).toBe("QWEN_HOME/p");
  });

  it("changes only a launch through wsl.exe on Windows", () => {
    const resolved: { command: string; args: string[]; env?: NodeJS.ProcessEnv } = { command: "C:\\Windows\\System32\\wsl.exe", args: ["-d", "Ubuntu", "--", "/bin/claude", "-p"] };
    const env = { ...process.env, OMB_COMMS_TOKEN: "t" };
    expect(wslSpawn(resolved, "wsl.exe -d Ubuntu -- /bin/claude", env, "linux")).toBe(resolved);
    expect(wslSpawn({ command: "C:\\bin\\claude.exe", args: ["-p"] }, "claude", env, "win32")).toEqual({ command: "C:\\bin\\claude.exe", args: ["-p"] });
    const spawned = wslSpawn(resolved, "wsl.exe -d Ubuntu -- /bin/claude", env, "win32");
    expect(spawned.args).toEqual(["-d", "Ubuntu", "--exec", "sh", "-c", WSL_LOGIN_LAUNCH, "sh", "/bin/claude", "-p"]);
    expect(spawned.env?.WSLENV?.split(":")).toContain("OMB_COMMS_TOKEN");
  });

  it("starts a Windows tool server from WSL by its WSL path, with its settings named in WSLENV", () => {
    const server = { command: "C:\\Program Files\\OpenMausBot\\OpenMausBot.exe", args: ["C:\\app\\perm-proxy.js", "\\\\.\\pipe\\omb-1"],
      env: { ELECTRON_RUN_AS_NODE: "1", OMB_PERMISSION_TOOL_SCOPE: "[]" }, alwaysLoad: true };
    expect(wslStdioServer(server)).toEqual({ ...server, command: "/mnt/c/Program Files/OpenMausBot/OpenMausBot.exe",
      env: { ...server.env, WSLENV: "ELECTRON_RUN_AS_NODE:OMB_PERMISSION_TOOL_SCOPE" } });
    const byUrl = { type: "http", url: "http://127.0.0.1:8799/mcp/data" };
    expect(wslStdioServer(byUrl)).toBe(byUrl);
    const inside = { command: "npx", args: ["some-server"], env: {} };
    expect(wslStdioServer(inside)).toBe(inside);
  });

  it("names a folder to an engine inside WSL by its WSL path, and to any other engine as it is", () => {
    expect(engineFolder("wsl.exe -d Ubuntu --exec /bin/codex", "C:\\Users\\a\\task", "win32")).toBe("/mnt/c/Users/a/task");
    expect(engineFolder("codex", "C:\\Users\\a\\task", "win32")).toBe("C:\\Users\\a\\task");
    expect(engineFolder("wsl.exe -d Ubuntu --exec /bin/codex", "/home/a/task", "linux")).toBe("/home/a/task");
  });

  it("starts a Windows tool server an ACP engine inside WSL is given by its WSL path, with its settings named in WSLENV", () => {
    const server = { name: "computer", command: "C:\\App\\OpenMausBot.exe", args: ["C:\\App\\proxy.js"], env: [{ name: "OMB_TOKEN", value: "t" }, { name: "WSLENV", value: "OLD" }] };
    const byUrl = { type: "http", name: "agents", url: "http://127.0.0.1:8799/mcp", headers: [] };
    const inside = { name: "local", command: "npx", args: [], env: [] };
    expect(wslAcpStdioServers("wsl.exe -d Ubuntu --exec agy", [server, byUrl, inside], "win32")).toEqual([
      { name: "computer", command: "/mnt/c/App/OpenMausBot.exe", args: ["C:\\App\\proxy.js"], env: [{ name: "OMB_TOKEN", value: "t" }, { name: "WSLENV", value: "OLD:OMB_TOKEN" }] },
      byUrl,
      inside,
    ]);
    expect(wslAcpStdioServers("agy", [server], "win32")).toEqual([server]);
  });

  it("names a path an engine inside WSL sent by the Windows path that opens it, in that engine's own distribution", () => {
    expect(engineHostPath("wsl.exe -d Ubuntu-24.04 --exec agy", "/mnt/c/Users/a/task/x.txt", "win32")).toBe("C:\\Users\\a\\task\\x.txt");
    expect(engineHostPath("wsl.exe -d Debian --exec agy", "/home/u/p/a.md", "win32")).toBe("\\\\wsl.localhost\\Debian\\home\\u\\p\\a.md");
    expect(engineHostPath("wsl.exe --distribution Debian --exec agy", "/home/u", "win32")).toBe("\\\\wsl.localhost\\Debian\\home\\u");
    expect(engineHostPath("agy", "/mnt/c/Users/a", "win32")).toBe("/mnt/c/Users/a");
    expect(engineHostPath("wsl.exe -d Debian --exec agy", "/home/u", "linux")).toBe("/home/u");
  });

  it("reads each CLI found inside WSL from the finder's output, past a shell's own lines, as a command by its name", () => {
    const out = ["bash: no job control in this shell", "omb-wsl\tdistro\tUbuntu-24.04", "omb-wsl\tcli\tclaude", "omb-wsl\tcli\tcodex",
      "omb-wsl\tcli\tbad name", ""].join("\r\n");
    expect(parseWslClis(out)).toEqual(new Map([
      ["claude", "wsl.exe -d Ubuntu-24.04 --exec claude"],
      ["codex", "wsl.exe -d Ubuntu-24.04 --exec codex"],
    ]));
    expect(parseWslClis("omb-wsl\tcli\tclaude\n")).toEqual(new Map());
  });

  it("looks inside WSL once for every name until the look is old", async () => {
    const runs: string[][] = [];
    const find = wslCliFinder(["claude", "codex"], async (args) => {
      runs.push(args);
      return "omb-wsl\tdistro\tUbuntu\nomb-wsl\tcli\tclaude\n";
    });
    expect(await find("claude")).toBe("wsl.exe -d Ubuntu --exec claude");
    expect(await find("codex")).toBeNull();
    expect(runs).toHaveLength(1);
    expect(runs[0]!.slice(0, 3)).toEqual(["--exec", "bash", "-lic"]);
    expect(runs[0]!.slice(-3)).toEqual(["omb-wsl", "claude", "codex"]);
  });
});
