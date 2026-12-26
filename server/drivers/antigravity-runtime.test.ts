import { describe, expect, it } from "vitest";

import "../server-line-packs.ts";
import { setConversationLanguage } from "../server-lines.ts";
import { retryOnWindowsFileLock, transientWindowsFileError, wslAntigravityRuntime } from "./antigravity-runtime.ts";

const withCode = (code: string) => Object.assign(new Error(code), { code });

describe("installing the Antigravity runtime on Windows", () => {
  it("knows the refusals Windows gives for a file something still holds open", () => {
    for (const code of ["EPERM", "EBUSY", "EACCES", "ENOTEMPTY"]) expect(transientWindowsFileError(withCode(code)), code).toBe(true);
    expect(transientWindowsFileError(withCode("ENOENT"))).toBe(false);
    expect(transientWindowsFileError(new Error("plain"))).toBe(false);
    expect(transientWindowsFileError(null)).toBe(false);
  });

  it("retries a rename that Windows refuses while the runtime is still exiting, with growing delays", async () => {
    const delays: number[] = [];
    let calls = 0;
    const result = await retryOnWindowsFileLock(
      async () => {
        calls += 1;
        if (calls < 3) throw withCode("EPERM");
        return "renamed";
      },
      { sleep: async (ms) => { delays.push(ms); } },
    );
    expect(result).toBe("renamed");
    expect(calls).toBe(3);
    expect(delays).toEqual([250, 500]);
  });

  it("gives up after the attempts with the original error, and never retries other errors", async () => {
    let calls = 0;
    await expect(retryOnWindowsFileLock(async () => {
      calls += 1;
      throw withCode("EBUSY");
    }, { attempts: 4, sleep: async () => {} })).rejects.toMatchObject({ code: "EBUSY" });
    expect(calls).toBe(4);

    calls = 0;
    await expect(retryOnWindowsFileLock(async () => {
      calls += 1;
      throw withCode("ENOENT");
    }, { sleep: async () => {} })).rejects.toMatchObject({ code: "ENOENT" });
    expect(calls).toBe(1);
  });

  it("caps the delay at two seconds so a long lock does not turn into a long wait per attempt", async () => {
    const delays: number[] = [];
    await expect(retryOnWindowsFileLock(async () => {
      throw withCode("EPERM");
    }, { attempts: 8, sleep: async (ms) => { delays.push(ms); } })).rejects.toMatchObject({ code: "EPERM" });
    expect(delays).toEqual([250, 500, 1000, 2000, 2000, 2000, 2000]);
  });

});

describe("the person's own Antigravity CLI inside WSL", () => {
  it("runs the WSL command as the native CLI at the version it reports, asking once", async () => {
    const asked: Array<[string, string[]]> = [];
    const probe = async (cli: string, args: string[]) => { asked.push([cli, args]); return "1.5.25\n"; };
    const cli = "wsl.exe -d Ubuntu-24.04 --exec agy";
    expect(await wslAntigravityRuntime(cli, {}, probe)).toEqual({ executablePath: cli, harnessPath: null, source: "override", version: "1.5.25", wsl: true });
    await wslAntigravityRuntime(cli, {}, probe);
    expect(asked).toEqual([[cli, ["--version"]]]);
  });

  it("says in the person's language whether WSL did not answer, has no CLI or has one too old, and asks again next time", async () => {
    let answer: string | null = "";
    const probe = async () => answer;
    const cli = "wsl.exe -d Ubuntu --exec agy-missing";
    const refused = () => wslAntigravityRuntime(cli, {}, probe).then(() => "", (error: Error) => error.message);
    expect(await refused()).toMatch(/^WSL on this computer did not answer/u);
    setConversationLanguage(() => "zh");
    try {
      expect(await refused()).toBe("电脑上的 WSL 没有回应，Antigravity 没能启动，下次运行会再试。");
      answer = "1.4.9";
      expect(await refused()).toBe("电脑上 WSL 里的 Antigravity 是 1.4.9，版本太旧，请更新到 1.5.1 或更新的版本。");
      answer = null;
      expect(await refused()).toBe("电脑上的 WSL 里没有安装 Antigravity，请在那里安装 1.5.1 或更新的版本。");
    } finally { setConversationLanguage(() => undefined); }
    answer = "agy 1.5.30";
    expect((await wslAntigravityRuntime(cli, {}, probe)).version).toBe("1.5.30");
  });
});
