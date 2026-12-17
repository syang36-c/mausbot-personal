// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { ThreadCleanupSettings } from "./ThreadCleanupSettings";

const fixture = vi.hoisted(() => ({ api: vi.fn(), cap: 52428800 as number | null }));
vi.mock("@/state/store", () => ({
  api: fixture.api,
  useStore: () => ({ state: { config: { threads: { maxConcurrentPerBot: 3, eventLogRetentionDays: 14, eventLogMaxBytes: fixture.cap } } }, dispatch: vi.fn() }),
}));

let host: HTMLDivElement;
let root: Root;
const type = (id: string, value: string) => {
  const field = host.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  flushSync(() => field.dispatchEvent(new Event("input", { bubbles: true })));
  flushSync(() => field.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
};
const rowOfAlert = () => {
  const row = host.querySelector('[role="alert"]')?.closest('[role="group"]');
  return row ? document.getElementById(row.getAttribute("aria-labelledby")!)?.textContent : null;
};

beforeEach(() => {
  vi.clearAllMocks();
  fixture.cap = 52428800;
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(ThreadCleanupSettings)));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

describe("ThreadCleanupSettings errors", () => {
  it("shows automatic 256 MiB rotation and lets the owner override it", () => {
    fixture.cap = null;
    flushSync(() => root.render(createElement(ThreadCleanupSettings)));
    expect(host.querySelector("#thread-log-cap-enabled")).toBeNull();
    expect(host.textContent).toContain("Automatic");
    expect(host.querySelector<HTMLInputElement>("#thread-log-cap-mib")?.value).toBe("256");
    type("thread-log-cap-mib", "100");
    expect(fixture.api).toHaveBeenCalledWith("/api/config", expect.objectContaining({ body: JSON.stringify({ threads: { eventLogMaxBytes: 100 * 1024 * 1024 } }) }));
  });

  it("shows an invalid retention under the retention row", () => {
    type("thread-log-retention-days", "0");
    expect(rowOfAlert()).toBe("Delete old event logs");
  });

  it("shows a failed retention save under the retention row", async () => {
    fixture.api.mockRejectedValue(new Error("Disk is read-only"));
    type("thread-log-retention-days", "30");
    await vi.waitFor(() => expect(host.querySelector('[role="alert"]')?.textContent).toBe("Disk is read-only"));
    expect(rowOfAlert()).toBe("Delete old event logs");
  });
});
