// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const reload = async () => { vi.resetModules(); return import("./terminal-composer"); };
const read = async (composer: typeof import("./terminal-composer"), id: string) => {
  let now: import("./terminal-composer").TerminalComposer | undefined;
  composer.updateTerminalComposer(id, (held) => { now = held; return {}; });
  return now!;
};
const picture = (path: string, more = {}) => ({ kind: "image" as const, id: path, path, name: "a.png", size: 3, mime: "image/png", previewUrl: "blob:gone", ...more });
beforeEach(() => localStorage.clear());
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

it("still holds the words and pictures not sent when the app starts again, each in its own terminal", async () => {
  const fresh = `/tmp/openmausbot-clipboard/paste-${Date.now()}-a1b2c3d4.png`;
  let composer = await reload();
  composer.updateTerminalComposer("t1", () => ({ text: "帮我看看首页", images: [picture(fresh), picture("", { id: "up", uploading: true })] }));
  composer.updateTerminalComposer("t2", () => ({ text: "发过了" }));
  composer.updateTerminalComposer("t2", () => ({ text: "", sent: [{ id: 1, text: "发过了", at: "", after: 0 }] }));
  composer = await reload();
  const { text, images, sent } = await read(composer, "t1");
  expect([text, sent]).toEqual(["帮我看看首页", []]);
  expect(images).toEqual([{ kind: "image", id: fresh, path: fresh, name: "a.png", size: 3, mime: "image/png" }]);
  expect(await read(composer, "t2")).toEqual({ text: "", images: [], sent: [] });
});

it("lets go of a picture whose file is no longer kept, and of a draft it cannot read", async () => {
  const old = `/tmp/openmausbot-clipboard/paste-${Date.now() - 25 * 3_600_000}-a1b2c3d4.png`;
  let composer = await reload();
  composer.updateTerminalComposer("t1", () => ({ text: "字还在", images: [picture(old)] }));
  composer = await reload();
  expect(await read(composer, "t1")).toEqual({ text: "字还在", images: [], sent: [] });
  localStorage.setItem("omb-terminal-drafts", "{");
  expect(await read(await reload(), "t1")).toEqual({ text: "", images: [], sent: [] });
});
