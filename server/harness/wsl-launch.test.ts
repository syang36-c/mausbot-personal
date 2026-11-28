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
  WSL_NETWORKING_ENV,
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
