// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ calls: [] as Array<{ path: string; body: Record<string, unknown> }> }));
vi.mock("@/state/api", () => ({
  api: async (path: string, init: { body: string }) => {
    sent.calls.push({ path, body: JSON.parse(init.body) });
    return { ok: true, found: false };
  },
}));
import { ChatMarkdown } from "../ChatMarkdown";
import { pathCandidateExists, WorkspaceFileContext } from "./UniversalFilePreview";

let container: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  sent.calls = [];
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it("sends the session's threadId when a ~/ link in chat is clicked plainly", async () => {
  await act(async () => root.render(createElement(WorkspaceFileContext, { value: { threadId: "t1" } },
    createElement(ChatMarkdown, { text: "[脚本](~/p/a.md)", message: { threadId: "t1", messageId: "m1" } }))));
  const link = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("脚本"));
  expect(link).toBeTruthy();
  await act(async () => link!.click());
  expect(sent.calls).toEqual([{ path: "/api/external-agents/fs/resolve", body: { rawRef: "~/p/a.md", threadId: "t1" } }]);
});

it("asks again for the same ~/ path under another session", async () => {
  await pathCandidateExists("~/x", { threadId: "t1" });
  await pathCandidateExists("~/x", { threadId: "t2" });
  expect(sent.calls.map((c) => c.body.threadId)).toEqual(["t1", "t2"]);
});
