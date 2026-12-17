import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ThreadCleanupSettings } from "./ThreadCleanupSettings";

const fixture = vi.hoisted(() => ({
  threads: undefined as { maxConcurrentPerBot: number; eventLogMaxBytes?: number; eventLogRetentionDays?: number } | undefined,
}));
vi.mock("@/state/store", () => ({
  api: vi.fn(),
  useStore: () => ({ state: { config: fixture.threads === undefined ? {} : { threads: fixture.threads } }, dispatch: vi.fn() }),
}));

describe("ThreadCleanupSettings", () => {
  const switchOf = (markup: string, id: string) => markup.match(new RegExp(`<button[^>]*id="${id}"[^>]*>`))![0];

  it("keeps retention off by default and leaves size limits to the server", () => {
    fixture.threads = undefined;
    const markup = renderToStaticMarkup(createElement(ThreadCleanupSettings));
    expect(switchOf(markup, "thread-log-retention-enabled")).toContain('aria-checked="false"');
    expect(markup).not.toContain("thread-log-cap-enabled");
    expect(markup).not.toContain('id="thread-log-retention-days"');
    expect(markup).not.toContain('type="checkbox"');
    expect(markup.match(/Threads stay\./g)).toHaveLength(1);
  });

  it("only offers retention even with a configured byte cap", () => {
    fixture.threads = { maxConcurrentPerBot: 3, eventLogRetentionDays: 14, eventLogMaxBytes: 52428800 };
    const markup = renderToStaticMarkup(createElement(ThreadCleanupSettings));
    expect(switchOf(markup, "thread-log-retention-enabled")).toContain('aria-checked="true"');
    expect(markup).not.toContain("thread-log-cap-enabled");
    expect(markup).toContain('value="14"');
    expect(markup).not.toContain('value="50"');
  });

  it("names the retention input", () => {
    fixture.threads = { maxConcurrentPerBot: 3, eventLogRetentionDays: 7, eventLogMaxBytes: 1048576 };
    const markup = renderToStaticMarkup(createElement(ThreadCleanupSettings));
    expect(markup).toMatch(/id="thread-log-retention-days"[^>]*aria-label="Delete event logs of finished threads after"|aria-label="Delete event logs of finished threads after"[^>]*id="thread-log-retention-days"/);
    expect(markup).not.toContain('id="thread-log-cap-mib"');
  });
});
