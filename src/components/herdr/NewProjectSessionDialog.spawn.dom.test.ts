// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import * as requests from "@/state/api";
import { NewProjectSessionDialog } from "./NewProjectSessionDialog";

vi.mock("@/state/store-select", () => ({
  useStoreDispatch: () => vi.fn(),
  useStoreSelector: () => [],
}));

async function launch(kind: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const spawns: unknown[] = [];
  vi.spyOn(requests, "api").mockImplementation(async (path, init) => {
    if (path === "/api/external-agents/spawn") spawns.push(JSON.parse(String(init?.body)));
    if (path.startsWith("/api/external-agents/project-context?")) return { cwd: "C:\\repo", machine: "win32", contextFiles: [], hasMcpJson: false, instructionText: "", skills: [] };
    return {};
  });
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => { act(() => root.unmount()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  await act(async () => root.render(createElement(NewProjectSessionDialog, { initialCwd: "C:\\repo", initialMachine: "win32", onClose: vi.fn() })));
  const form = document.querySelector("form")!;
  await act(async () => [...form.querySelectorAll("button")].find((button) => button.textContent === kind)!.click());
  return { form, submit: async () => { await act(async () => form.requestSubmit()); return spawns; } };
}

it("opens a Windows Antigravity project launch as a terminal in the folder, not a desktop conversation", async () => {
  const { submit } = await launch("Antigravity");
  expect(await submit()).toEqual([expect.objectContaining({ source: "herdr", machine: "win32", program: "agy", cwd: "C:\\repo" })]);
});

it("offers no first task for a shell, which cannot take one", async () => {
  const { form, submit } = await launch("Shell");
  expect(form.querySelector("textarea")).toBeNull();
  expect(await submit()).toEqual([expect.not.objectContaining({ task: expect.anything() })]);
});
