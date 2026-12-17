import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import { ComposerFailedSends } from "./ComposerFailedSends";

const show = (failed: Parameters<typeof ComposerFailedSends>[0]["failedSends"][number]) =>
  renderToStaticMarkup(createElement(ComposerFailedSends, { draftId: "bot:b:t", failedSends: [failed], onRetry: vi.fn() }));
const base = { id: "f1", sendId: "s1", text: "Hello", requestText: "Hello", threadId: "t" };

beforeEach(() => setLocale("en"));

describe("a message that did not send, beside its own message box", () => {
  it("says why in plain words, with Retry when only the row holds it", () => {
    const html = show({ ...base, reason: "Failed to fetch" });
    expect(html).toContain("Not sent: “Hello”");
    expect(html).toContain("Couldn&#x27;t reach");
    expect(html).toContain("Retry");
  });

  it("says why without a Retry when its text is back in the message box, where Send sends it", () => {
    const html = show({ ...base, reason: "the server could not take it", inBox: true });
    expect(html).toContain("Not sent: “Hello”");
    expect(html).toContain("the server could not take it");
    expect(html).not.toContain("Retry");
  });
});
