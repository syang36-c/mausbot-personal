import { describe, expect, it } from "vitest";

import { OutboundRequestService } from "./outbound-requests.ts";

const open = (service: OutboundRequestService, timeoutMs = 60_000) =>
  service.open({ botId: "b1", threadId: "t1", tool: "GMAIL_SEND_EMAIL", timeoutMs });

describe("OutboundRequestService", () => {
  it("settles the waiter with the person's answer, and claims the request exactly once", async () => {
    const service = new OutboundRequestService();
    const held = open(service);
    expect(service.pending("t1")).toEqual([held.requestId]);

    expect(service.resolve({ threadId: "t1", requestId: held.requestId, behavior: "allow" })).toEqual({
      claimed: true,
      state: "allowed",
    });
    await expect(held.answer).resolves.toBe("allow");
    expect(service.pending("t1")).toEqual([]);

    expect(service.resolve({ threadId: "t1", requestId: held.requestId, behavior: "deny" })).toEqual({
      claimed: true,
      state: "already_settled",
      behavior: "allow",
    });
  });

  it("does not claim a request it never opened, or one in another thread", () => {
    const service = new OutboundRequestService();
    const held = open(service);
    expect(service.resolve({ threadId: "t1", requestId: "nope", behavior: "allow" })).toEqual({ claimed: false });
    expect(service.resolve({ threadId: "t2", requestId: held.requestId, behavior: "allow" })).toEqual({ claimed: false });
  });

  it("denies when the person says no", async () => {
    const service = new OutboundRequestService();
    const held = open(service);
    expect(service.resolve({ threadId: "t1", requestId: held.requestId, behavior: "deny" })).toEqual({
      claimed: true,
      state: "denied",
    });
    await expect(held.answer).resolves.toBe("deny");
  });

  it("times out as a denial rather than waiting forever", async () => {
    const service = new OutboundRequestService();
    const held = open(service, 20);
    await expect(held.answer).resolves.toBe("timeout");
    expect(service.pending("t1")).toEqual([]);
    expect(service.resolve({ threadId: "t1", requestId: held.requestId, behavior: "allow" })).toEqual({
      claimed: true,
      state: "already_settled",
      behavior: "timeout",
    });
  });
});

describe("outboundCard", () => {
  it("keeps recipients and subjects after long bodies on each send", async () => {
    const { outboundCard } = await import("./outbound-requests.ts");
    const { calls } = outboundCard([{
      slug: "GMAIL_SEND_EMAIL",
      arguments: { body: "x".repeat(800), recipient_email: "a@test.net", extra_recipients: ["b@test.net"], subject: "Plan", cc: "c@test.net", bcc: ["d@test.net"] },
      files: [{ name: "plan.pdf", path: "/work/plan.pdf", bytes: 100 }],
    }, {
      slug: "EMAIL_SEND_MESSAGE",
      arguments: { text: "x".repeat(800), to: ["e@test.net"], subject: "Report", attachments: ["/work/report.pdf"] },
    }]);
    expect(calls).toMatchObject([
      { review: { to: "a@test.net, b@test.net", cc: "c@test.net", bcc: "d@test.net", subject: "Plan", attachments: "plan.pdf" } },
      { review: { to: "e@test.net", subject: "Report", attachments: "report.pdf" } },
    ]);
  });

  it("lists every file a send uploads before its arguments are cut", async () => {
    const { outboundCard } = await import("./outbound-requests.ts");
    const card = outboundCard([{
      slug: "GMAIL_SEND_EMAIL",
      arguments: { to: "a@example.com", body: "x".repeat(800), attachment: "/Users/sam/.private/plans.pdf" },
      files: [{ name: "plans.pdf", path: "/Users/sam/.private/plans.pdf", bytes: 2_500_000 }],
    }]);
    expect(card.summary).toContain("Uploads plans.pdf (/Users/sam/.private/plans.pdf, 2.4 MB)");
    expect(card.summary.indexOf("plans.pdf")).toBeLessThan(card.summary.indexOf("[arguments truncated]"));
    expect(outboundCard([{ slug: "GMAIL_SEND_EMAIL", arguments: { to: "a@example.com" } }]).summary).not.toContain("Uploads");
  });
});
