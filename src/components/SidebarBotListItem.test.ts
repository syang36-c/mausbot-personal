import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { initialState, type Bot } from "@/state/store";

vi.mock("./DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({}),
}));
// Advanced mode's rows: Simple mode keeps one conversation per bot, so its rows have no thread controls.
vi.mock("@/lib/interface-mode", async (original) => ({
  ...await original<typeof import("@/lib/interface-mode")>(),
  useAdvancedMode: () => true,
}));

import { ConfirmDialogCard } from "./ConfirmDialog";
import { BotDeleteMenuItem } from "./BotMenuDelete";
import { BotListItem, botConfirmCopy, botRowProps } from "./Sidebar";
import { currentArchivableBot } from "./bot-archive";
import { endCall } from "@/lib/call";
import { configureLiveMedia, resetLiveMedia, startLiveCall } from "@/lib/live-call-media";

const bot = (overrides: Partial<Bot> = {}): Bot => ({
  id: "atlas",
  threadId: "thread-atlas",
  name: "Atlas",
  title: "",
  description: "",
  notifications: true,
  color: "green",
  unread: false,
  modelSelection: { instanceId: "claude", model: "test" },
  messages: [],
  ...overrides,
});

function renderRow(candidate: Bot, density: "comfortable" | "icons" = "comfortable") {
  return renderToStaticMarkup(createElement(BotListItem, botRowProps(initialState, vi.fn(), candidate, { density, query: "", onMenu: vi.fn() })));
}

afterEach(() => {
  resetLiveMedia();
  endCall();
  vi.unstubAllGlobals();
});

describe("BotListItem", () => {
  const marks = (markup: string) => [...markup.matchAll(/data-status-mark="(\w+)"/g)].map((match) => match[1]);

  it("makes a bot waiting for you louder than a preview", () => {
    const waiting = renderRow(bot({ activity: "waiting-on-you" }));
    expect(marks(waiting)).toEqual(["needs"]);
    expect(waiting).toContain('data-status-mark="needs" role="img" aria-label="Waiting for you…" title="Waiting for you…"');
    expect(waiting).toContain('class="flex min-w-0 items-center gap-1.5 truncate text-[13px] leading-[18px] font-semibold text-warning"');
    expect(waiting).toContain('class="min-w-0 overflow-hidden whitespace-nowrap">Waiting for you…</span>');

    expect(marks(renderRow(bot({ activity: "waiting-on-you" }), "icons"))).toEqual(["needs"]);

    const teammate = renderRow(bot({ waitingForTeammates: true }));
    expect(marks(teammate)).toEqual([]);
    expect(teammate).toContain('class="min-w-0 overflow-hidden whitespace-nowrap">Waiting on a teammate…</span>');
    expect(teammate).toContain("truncate text-[13px] leading-[18px] text-ink-secondary");
  });

  it("keeps the title in an icons-only row's name and tooltip", () => {
    const icons = renderRow(bot({ chiefOfStaff: true, title: "  Developer " }), "icons");
    expect(icons).toContain('aria-label="Atlas · Developer · Chief of Staff"');
    expect(icons).toContain('title="Atlas · Developer"');
    const untitled = renderRow(bot(), "icons");
    expect(untitled).toContain('aria-label="Atlas"');
    expect(untitled).toContain('title="Atlas"');
  });

  const titleLine = /<div class="truncate text-\[11px\][^"]*">([^<]*)<\/div>/;
  const roleOf = (markup: string) => /<span data-testid="bot-role"[^>]*><span title="([^"]*)" class="([^"]*)"><span class="sr-only">, <\/span>([^<]*)<\/span>/.exec(markup);

  it("shows the bot's role beside its name as one muted, truncated line, read out after the name", () => {
    const markup = renderRow(bot({ title: "  Developer ", messages: [{ id: "b1", role: "bot", kind: "text", text: "All set.", at: 1 }] as Bot["messages"] }));
    const role = roleOf(markup);
    expect(role?.[1]).toBe("Developer");
    expect(role?.[3]).toBe("Developer");
    expect(role?.[2].split(" ")).toEqual(expect.arrayContaining(["truncate", "text-[13px]", "font-normal", "text-ink-secondary"]));
    expect(markup.indexOf('data-testid="bot-role"')).toBeGreaterThan(markup.indexOf(">Atlas<"));
    expect(markup.indexOf('data-testid="bot-role"')).toBeLessThan(markup.indexOf(">All set.<"));
    expect(titleLine.test(markup)).toBe(false);
    expect(markup).toContain('title="Atlas · Developer"');
    expect(markup).toContain('title="Double-click to rename"');
  });

  it("gives way to the name: the role takes only the room left and steps aside below a word's width", () => {
    const wrapper = /<span data-testid="bot-role" class="([^"]*)"/.exec(renderRow(bot({ title: "Developer" })))?.[1].split(" ");
    expect(wrapper).toEqual(expect.arrayContaining(["@container", "min-w-0", "grow"]));
    expect(roleOf(renderRow(bot({ title: "Developer" })))?.[2]).toContain("@max-[3rem]:sr-only");
  });

  it("draws no role for a bot without one", () => {
    for (const title of ["", "  "]) {
      const markup = renderRow(bot({ title }));
      expect(markup).not.toContain('data-testid="bot-role"');
      expect(markup).not.toContain('class="sr-only">, ');
    }
  });

  it("gives the Chief of Staff the same row as every other bot", () => {
    const portrait = (markup: string) => /width="(\d+)px" height="\d+px"/.exec(markup)?.[1];
    const rowClass = (markup: string) => /data-sidebar-bot-row="atlas" class="([^"]*)"/.exec(markup)?.[1];
    const chief = renderRow(bot({ chiefOfStaff: true, title: "Chief of staff" }));
    const plain = renderRow(bot({ title: "Developer" }));
    expect(portrait(chief)).toBe(portrait(plain));
    expect(rowClass(chief)).toBe(rowClass(plain));
  });

  it("reads the name at 14px medium and the preview at 13px", () => {
    const markup = renderRow(bot({ messages: [{ id: "b1", role: "bot", kind: "text", text: "All set.", at: 1 }] as Bot["messages"] }));
    expect(markup).toMatch(/class="[^"]*text-\[14px\] leading-5 font-medium[^"]*"/);
    expect(markup).toMatch(/class="[^"]*truncate text-\[13px\][^"]*text-ink-secondary[^"]*"/);
  });

  it("previews the last reply as plain text, without its markdown", () => {
    const markup = renderRow(bot({
      messages: [{ id: "b1", role: "bot", kind: "text", text: "I read **[Prudctual/OpenMausBot](https://github.com/Prudctual/OpenMausBot)**. Run `pnpm install` first.", at: 1 }] as Bot["messages"],
    }));
    expect(markup).toContain(">I read Prudctual/OpenMausBot. Run pnpm install first.<");
    expect(markup).not.toContain("**");
    expect(markup).not.toContain("](https://");
  });

  it("says what the bot is doing in place of its preview text while it works, in a line as tall as the preview", () => {
    const markup = renderRow(bot({ busy: true, messages: [{ id: "b1", role: "bot", kind: "text", text: "hello", at: 1 }] as Bot["messages"] }));

    expect(markup).toContain('<span dir="auto" data-sidebar-working-phrase="" class="truncate">Thinking</span>');
    expect(markup).not.toContain(">hello<");
    expect(markup).not.toContain("animate-status-pulse");
  });

  it("marks the avatar with the working ring only while the bot works", () => {
    expect(marks(renderRow(bot({ busy: true })))).toEqual(["working"]);
    expect(marks(renderRow(bot()))).toEqual([]);
    expect(marks(renderRow(bot({ busy: true, activity: "waiting-on-you" })))).toEqual(["needs"]);
  });

  it("marks the bot this window is on a Live call with by a green phone badge", () => {
    expect(renderRow(bot())).not.toContain('data-testid="live-call-badge"');

    vi.stubGlobal("window", { ogb: { speechStop: vi.fn(async () => {}) } });
    configureLiveMedia({ getUserMedia: () => new Promise<MediaStream>(() => {}) });
    void startLiveCall({ botId: "atlas", threadId: "thread-atlas" });

    const markup = renderRow(bot());
    expect(markup).toContain('data-testid="live-call-badge"');
    expect(markup).toContain('aria-label="On a Live call"');
    expect(markup.indexOf('data-testid="live-call-badge"')).toBeGreaterThan(markup.indexOf(">Atlas<"));
    expect(renderRow(bot({ id: "other" }))).not.toContain('data-testid="live-call-badge"');

    const icons = renderRow(bot(), "icons");
    expect(icons).toContain('data-testid="live-call-badge"');
    expect(icons).toContain('aria-label="Atlas · On a Live call"');
  });

  it("gives an idle bot waiting on a teammate no mark, never the work signals", () => {
    const markup = renderRow(bot({ waitingForTeammates: true, busy: false, activity: "idle" }));
    expect(marks(markup)).toEqual([]);
    expect(markup).not.toContain("animate-status-pulse");
    expect(markup).toContain("Waiting on a teammate…");
  });

  it("previews a failed last turn over a teammate wait or a queue, with no mark of its own once read", () => {
    const failedTurn = [
      { id: "u1", role: "user", kind: "text", text: "check the site", at: 1 },
      { id: "e1", role: "bot", kind: "activity", at: 2, tool: { name: "error: The site did not answer.", ok: false } },
    ] as Bot["messages"];
    const failed = renderRow(bot({ messages: failedTurn }));
    expect(marks(failed)).toEqual([]);
    expect(failed).toContain("The site did not answer.");
    expect(failed).not.toContain("bg-warning");
    expect(renderRow(bot({ messages: failedTurn }), "icons")).toContain('aria-label="Atlas · Ran into a problem"');
    // The preview is the failed turn's line, not the teammate wait.
    const teammate = renderRow(bot({ messages: failedTurn, waitingForTeammates: true }));
    expect(marks(teammate)).toEqual([]);
    expect(teammate).not.toContain("Waiting on a teammate");
    expect(teammate).toContain("The site did not answer.");
    // A question for you or a new turn already running wins.
    expect(marks(renderRow(bot({ messages: failedTurn, activity: "waiting-on-you" })))).toEqual(["needs"]);
    expect(marks(renderRow(bot({ messages: failedTurn, busy: true })))).toEqual(["working"]);
    // A message queued behind the failed turn leaves the preview on the failure.
    const queuedState = { ...initialState, pendingQueued: { "thread-atlas": [{ queueId: "q1", text: "try again" }] } };
    const queuedBehind = renderToStaticMarkup(createElement(BotListItem, botRowProps(queuedState, vi.fn(), bot({ messages: failedTurn }), { density: "comfortable", query: "", onMenu: vi.fn() })));
    expect(queuedBehind).toContain("The site did not answer.");
    expect(queuedBehind).not.toContain(">Queued<");
  });

  it("keeps real sibling work visible while another thread waits for a teammate", () => {
    const markup = renderRow(bot({ waitingForTeammates: true, busy: true, activity: "working" }));
    expect(marks(markup)).toEqual(["working"]);
  });

  it("keeps Archive in the Actions menu and reveals quiet row controls on focus as well as hover", () => {
    const markup = renderRow(bot());
    expect(markup).not.toContain('aria-label="Archive Atlas"');
    expect(markup).toContain('aria-label="Actions for Atlas"');
    expect(markup).toContain("group-focus-within:opacity-100");
    expect(markup).toContain("group-hover:pointer-events-auto");
    expect(markup).not.toContain("pr-[92px]");
  });
});

describe("archive / delete confirmation", () => {
  it("rechecks the latest fleet after a confirmation was opened", () => {
    const snapshot = bot();
    const other = bot({ id: "other" });
    const renamed = bot({ name: "New name" });
    expect(currentArchivableBot([renamed, other], snapshot.id)).toBe(renamed);
    expect(currentArchivableBot([bot({ chiefOfStaff: true }), other], snapshot.id)?.chiefOfStaff).toBe(true);
    expect(currentArchivableBot([bot({ defaultBot: {} }), other], snapshot.id)).toBeUndefined();
    expect(currentArchivableBot([bot({ hidden: true }), other], snapshot.id)).toBeUndefined();
    expect(currentArchivableBot([snapshot], snapshot.id)).toBeUndefined();
    expect(currentArchivableBot([other, bot({ id: "third" })], snapshot.id)).toBeUndefined();
  });
  it("archive copy names the bot and says it can be restored", () => {
    const copy = botConfirmCopy("archive", "Juniper");

    expect(copy.title).toContain("Juniper");
    expect(copy.body).toMatch(/restore/i);
    expect(copy.tone).toBe("neutral");
  });

  it("delete copy names the bot and warns about its owned computer", () => {
    const copy = botConfirmCopy("delete", "Willow");

    expect(copy.title).toContain("Willow");
    expect(copy.body).toMatch(/permanently/i);
    expect(copy.body).toMatch(/any desktop it owns/i);
    expect(copy.body).toMatch(/files and browser sign-ins/i);
    expect(copy.body).toMatch(/shared department desktops stay/i);
    expect(copy.tone).toBe("danger");
  });

  it("renders as an alert dialog with Cancel and the action button", () => {
    const markup = renderToStaticMarkup(createElement(ConfirmDialogCard, {
      open: true,
      ...botConfirmCopy("delete", "Willow"),
      onCancel: vi.fn(),
      onConfirm: vi.fn(),
    }));

    expect(markup).toContain('role="alertdialog"');
    expect(markup).toContain("Delete Willow?");
    expect(markup).toContain(">Cancel</button>");
    expect(markup).toContain(">Delete</button>");
    expect(markup).toContain("bg-danger");
  });
});

describe("bot deletion feedback", () => {
  it("disables the destructive action while the bot and its computer are deleted", () => {
    const markup = renderToStaticMarkup(createElement(BotDeleteMenuItem, {
      deleting: true,
      onClick: vi.fn(),
    }));

    expect(markup).toContain("Deleting the bot and its desktop…");
    expect(markup).toContain('title="Deleting this bot and any desktop it owns"');
    expect(markup).toContain('disabled=""');
    expect(markup).toContain('aria-busy="true"');
  });

  it("offers Delete again after the check settles", () => {
    const markup = renderToStaticMarkup(createElement(BotDeleteMenuItem, {
      deleting: false,
      onClick: vi.fn(),
    }));

    expect(markup).toContain(">Delete</button>");
    expect(markup).not.toContain('disabled=""');
  });
});
