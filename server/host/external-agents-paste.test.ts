import { writeFile } from "node:fs/promises";
import { win32 } from "node:path";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { createExternalAgentsHost } from "./external-agents-host.ts";

vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(),
  existsSync: () => false,
  readdirSync: () => ["docker-desktop", "Debian"],
}));
vi.mock("node:fs/promises", async (original) => ({
  ...await original<typeof import("node:fs/promises")>(),
  mkdir: async () => {}, writeFile: vi.fn(), readdir: async () => [],
}));

const host = createExternalAgentsHost({ platform: "win32" });
afterAll(() => host.close());
afterEach(() => { vi.unstubAllEnvs(); });

const image = { mimeType: "image/png", dataBase64: "YWJj" };

it.each(["claude-standalone:a", "codex-standalone:wsl:b", "herdr:wsl:t1"])("stages a paste for %s in the detected WSL distribution", async (id) => {
  vi.stubEnv("OMB_WSL_DISTRO", undefined);
  const { path } = await host.pasteImage(id, image);
  expect(path).toMatch(/^\/tmp\/openmausbot-clipboard\/paste-.*\.png$/);
  expect(writeFile).toHaveBeenLastCalledWith(win32.join("\\\\wsl.localhost\\Debian", path), Buffer.from("abc"));
});

it("keeps a Windows Codex paste local and honors a configured WSL distribution", async () => {
  vi.stubEnv("OMB_WSL_DISTRO", "Fedora");
  const local = await host.pasteImage("codex-standalone:win32:c", image);
  expect(local.path).toMatch(/\\openmausbot-clipboard\\paste-.*\.png$/);
  expect(writeFile).toHaveBeenLastCalledWith(local.path, Buffer.from("abc"));
  const { path } = await host.pasteImage("herdr:wsl:t2", image);
  expect(writeFile).toHaveBeenLastCalledWith(win32.join("\\\\wsl.localhost\\Fedora", path), Buffer.from("abc"));
});
