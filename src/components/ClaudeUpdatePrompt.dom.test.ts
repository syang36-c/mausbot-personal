// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstanceInfo } from "@/state/store";
import { setLocale } from "@/lib/i18n";

vi.mock("@/state/store-select", async (original) => ({
  ...await original<typeof import("@/state/store-select")>(),
  useStoreActions: () => ({ refreshInstances: vi.fn() }),
}));
const { ClaudeUpdatePrompt } = await import("./ClaudeUpdatePrompt");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const claude = { instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude Code" } as InstanceInfo;

describe("the Claude update a failed turn offers", () => {
  let root: Root, host: HTMLElement;
  const answer = (status: number, body: object) => vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify(body), { status })));
  const labels = () => [...host.querySelectorAll("button")].map((button) => button.textContent?.trim());
  const press = (label: string) => act(async () => [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === label)!.click());

  beforeEach(async () => {
    setLocale("en");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(createElement(ClaudeUpdatePrompt, { instance: claude, onRetry: vi.fn() })));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("offers only the app's own update, never a Terminal command", () => {
    expect(labels()).toEqual(["Update Claude for me"]);
    expect(host.textContent).not.toContain("claude update");
  });

  it("says to wait while Claude is busy, with only Try updating again", async () => {
    answer(409, { error: "wait for running Claude tasks to finish before updating", code: "busy" });
    await press("Update Claude for me");
    expect(host.textContent).toContain("Claude is still working. Try updating again once it finishes.");
    expect(labels()).toEqual(["Try updating again"]);
  });

  it("gives any other refusal its own words, not Claude is still working", async () => {
    answer(409, { error: "Another AI app is updating. Try again when it finishes." });
    await press("Update Claude for me");
    expect(host.textContent).not.toContain("Claude is still working");
    expect(host.querySelector("details")?.textContent).toContain("Another AI app is updating. Try again when it finishes.");
  });

  it("keeps a failure's own words under Details, with only Try updating again and no command", async () => {
    answer(500, { error: "Claude update failed: npm exited 1" });
    await press("Update Claude for me");
    expect(host.textContent).toContain("The update didn't finish.");
    expect(host.querySelector("details")?.textContent).toContain("Claude update failed: npm exited 1");
    expect(host.textContent).not.toContain("claude update");
    expect(labels()).toEqual(["Try updating again"]);
  });

  it("offers Retry for the chat only once the update worked", async () => {
    answer(200, { version: "2.5.0" });
    await press("Update Claude for me");
    expect(labels()).toEqual(["Retry"]);
  });
});
