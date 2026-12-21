// @vitest-environment happy-dom
// The first run: straight into MausBot's chat, unless no AI works yet, when one screen asks for one first. What it saves,
// where it lands, and that someone new gets no What's new.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freeAiPicked, introStaged, pickFreeAi, stageIntro } from "@/lib/default-bot";
import { setLocale } from "@/lib/i18n";
import { WHATS_NEW_COVERS, WHATS_NEW_NOTICE } from "@/lib/notices";
import { EMPTY_ONBOARDING, MET_CHIEF_HINT, WELCOME_VERSION } from "@/lib/onboarding";
import type { InstanceInfo } from "@/state/store";

const f = vi.hoisted(() => ({ state: {} as Record<string, unknown>, dispatch: vi.fn(), api: vi.fn(), onDone: vi.fn(), track: vi.fn(),
  refreshInstances: vi.fn(), checks: [] as string[] }));
vi.mock("@/state/store", () => ({ useStore: () => ({ state: f.state, dispatch: f.dispatch, refreshInstances: f.refreshInstances }), api: f.api }));
vi.mock("@/state/api", () => ({ api: f.api }));
vi.mock("@/lib/analytics", () => ({ track: f.track, setEmailGateDone: vi.fn(), emailGateDone: () => false }));
vi.mock("@/components/Avatar", () => ({ BotAvatar: () => null, MausAvatar: () => null }));
vi.mock("@/components/EngineSetup", async (original) => {
  const { createElement: h } = await import("react");
  return { ...(await original<typeof import("@/components/EngineSetup")>()),
    EngineSetup: ({ instance }: { instance: InstanceInfo }) => h("div", { "data-engine-setup": instance.instanceId }) };
});
vi.mock("@/lib/default-bot", async (original) => ({ ...(await original<typeof import("@/lib/default-bot")>()), useViewerEmail: () => null }));
const { WelcomeFlow } = await import("./WelcomeFlow");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const claude = (ready: boolean, aiTest?: InstanceInfo["aiTest"]): InstanceInfo => ({
  instanceId: "claude", driverKind: "claudeAgent", displayName: "Claude", install: { docsUrl: "https://example.test" },
  snapshot: { state: ready ? "available" : "unavailable", authenticated: ready }, models: { default: "m", options: [] }, ...(aiTest ? { aiTest } : {}),
});
const freeOpenCode: InstanceInfo = {
  instanceId: "opencodeGo", driverKind: "opencodeGo", displayName: "OpenCode", install: { docsUrl: "https://example.test" },
  snapshot: { state: "available", authenticated: true, freeFallback: true }, models: { default: "opencode/big-pickle", options: [] }, aiTest: "passed",
};
const notInstalledOpenCode = { ...freeOpenCode, snapshot: { state: "unavailable" }, aiTest: undefined,
  install: { docsUrl: "https://example.test", server: { standalone: { version: "1", downloadBytes: 1 } } } } as InstanceInfo;
const signIn = (): InstanceInfo => ({ ...claude(false), snapshot: { state: "available", authenticated: false }, authentication: { method: "paste-code" } } as InstanceInfo);
const maus = { id: "maus", threadId: "t", name: "MausBot", title: "", description: "", notifications: true, color: "chrome", unread: false,
  modelSelection: { instanceId: "claude", model: "m" }, messages: [], defaultBot: {}, chiefOfStaff: true };
const whatsNew = [WHATS_NEW_NOTICE, ...WHATS_NEW_COVERS];

let host: HTMLDivElement, root: Root;
const text = () => host.textContent ?? "";
const button = (label: string) => [...host.querySelectorAll("button")].find((node) => node.textContent === label);
const press = async (label: string) => { await act(async () => { button(label)!.click(); }); };
const key = async (name: string) => {
  const screen = host.querySelector<HTMLElement>("[data-welcome]")!;
  await act(async () => { screen.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })); });
};
const show = async (extra: Record<string, unknown> = {}) => {
  await act(async () => { root.render(createElement(WelcomeFlow, { onDone: f.onDone, ...extra })); });
};
const saved = () => f.api.mock.calls.filter(([path, init]) => path === "/api/config" && init?.method === "PUT").map(([, init]) => JSON.parse(init.body));
const completed = () => f.track.mock.calls.filter(([event]) => event === "onboarding_completed").map(([, props]) => props);

beforeEach(() => {
  setLocale("en");
  localStorage.clear();
  sessionStorage.clear();
  f.dispatch.mockReset();
  f.onDone.mockReset();
  f.track.mockReset();
  f.api.mockReset();
  f.checks = [];
  f.api.mockImplementation(async (path: string, init?: { body?: string }) => {
    if (path.endsWith("/check")) { f.checks.push(path); return { ok: true }; }
    return path === "/api/instances" ? { instances: f.state.instances } : JSON.parse(init?.body ?? "{}");
  });
  f.state = { instances: [claude(true)], config: { onboarding: EMPTY_ONBOARDING, profile: { name: "" } }, bots: [maus], groups: [], hydrated: true, cloudAdd: null };
  stageIntro(null);
  pickFreeAi(false);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("a new install with an AI working", () => {
  it("lands straight in MausBot's chat: no screens, no test message, the greeting arriving part by part", async () => {
    await show();
    for (const gone of ["Meet MausBot", "Next", "Introducing your Chief of Staff", "Create Chief of Staff", "Hand off any task"]) expect(text()).not.toContain(gone);
    expect(host.querySelector("h1, [role=dialog], [data-demo-composer]")).toBeNull();
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
    expect(f.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "maus", patch: { welcomed: true } });
    expect(introStaged("maus"), "its first messages arrive one at a time").toBe(true);
    expect(f.checks, "nothing is sent to the AI").toEqual([]);
    expect(completed()).toEqual([{ reason: "completed", at: "chat", replay: false }]);
    await act(async () => {});
    expect(saved()).toEqual([{ onboarding: expect.objectContaining({ version: WELCOME_VERSION, hintsSeen: [MET_CHIEF_HINT, ...whatsNew] }) }]);
  });

  it("makes MausBot the Chief where there is none, and puts it back in the sidebar", async () => {
    f.state = { ...f.state, bots: [{ ...maus, chiefOfStaff: false, sidebarHidden: true }] };
    await show();
    expect(f.dispatch).toHaveBeenCalledWith({ type: "updateBot", botId: "maus", patch: { welcomed: true, sidebarHidden: false, chiefOfStaff: true } });
  });

  it("waits for the bots, the AIs and who is signed in before it decides anything", async () => {
    f.state = { ...f.state, hydrated: false };
    await show();
    f.state = { ...f.state, hydrated: true, instances: [] };
    await show();
    expect(f.onDone).not.toHaveBeenCalled();
    expect(host.querySelector("[data-welcome]")?.getAttribute("data-welcome"), "an empty cover while it waits").toBe("waiting");
    f.state = { ...f.state, instances: [claude(true)] };
    await show();
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
  });

  it("opens the chat that is there where MausBot met the person already, another bot is the Chief, or there is no MausBot", async () => {
    for (const bots of [[{ ...maus, welcomed: true }], [{ ...maus, chiefOfStaff: false }, { ...maus, id: "research", defaultBot: undefined, chiefOfStaff: true }], []]) {
      f.onDone.mockReset();
      f.dispatch.mockReset();
      f.state = { ...f.state, bots };
      await act(async () => root.unmount());
      root = createRoot(host);
      await show();
      expect(f.onDone).toHaveBeenCalledExactlyOnceWith(null);
      expect(f.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "updateBot" }));
    }
  });
});

describe("What's new", () => {
  it("counts as seen for someone new, here, in this browser and on this desktop: the first reply is theirs", async () => {
    const seen = vi.fn(async (_id: string) => {});
    vi.stubGlobal("ogb", { remoteClient: { active: false }, desktopNotices: { seen } });
    await show();
    await act(async () => {});
    expect(saved()[0].onboarding.hintsSeen).toEqual([MET_CHIEF_HINT, ...whatsNew]);
    expect(whatsNew.map((id) => localStorage.getItem(id))).toEqual(whatsNew.map(() => "1"));
    expect(seen.mock.calls.map(([id]) => id)).toEqual(whatsNew);
  });

  it("stays for someone who used an earlier version: a welcome finished before, or a reply had already", async () => {
    f.state = { ...f.state, config: { onboarding: { ...EMPTY_ONBOARDING, completedAt: "2026-09-01T00:00:00.000Z", version: WELCOME_VERSION - 1 } } };
    await show();
    await act(async () => {});
    expect(saved()[0].onboarding.hintsSeen).toEqual([MET_CHIEF_HINT]);
    expect(localStorage.getItem(WHATS_NEW_NOTICE)).toBeNull();

    f.api.mockClear();
    f.state = { ...f.state, config: { onboarding: EMPTY_ONBOARDING }, bots: [{ ...maus, tasks: [{ threadId: "t", title: "", createdAt: 1, usage: { turns: 2 } }] }] };
    await act(async () => root.unmount());
    root = createRoot(host);
    await show();
    await act(async () => {});
    expect(saved()[0].onboarding.hintsSeen).toEqual([MET_CHIEF_HINT]);
    expect(localStorage.getItem(WHATS_NEW_NOTICE)).toBeNull();
  });
});

describe("with no AI working yet", () => {
  it("Set up ChatGPT opens Connect an AI on ChatGPT's own setup, the other AIs left under it", async () => {
    const codex = { ...claude(false), instanceId: "codex", driverKind: "codex", displayName: "Codex" } as InstanceInfo;
    f.state = { ...f.state, instances: [claude(false), codex, notInstalledOpenCode] };
    await show();
    const chatgpt = [...host.querySelectorAll<HTMLButtonElement>("[data-sign-in]")].find((node) => node.textContent?.includes("ChatGPT"))!;
    await act(async () => { chatgpt.click(); });
    expect([...host.querySelectorAll("[data-connect-ai] [data-ai-recommended]")].map((node) => node.getAttribute("data-ai-recommended"))).toEqual(["codex"]);
    await press("OpenCode");
    await act(async () => { host.querySelector<HTMLElement>("[data-engine-setup=opencodeGo]")!.click(); });
    f.state = { ...f.state, instances: [claude(false), codex, { ...freeOpenCode, aiTest: undefined }] };
    await show();
    expect(f.checks).toEqual(["/api/instances/opencodeGo/check"]);
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
  });

  it("shows one screen with the sign-ins and nothing that looks like it works but doesn't", async () => {
    f.state = { ...f.state, instances: [signIn()] };
    await show();
    expect(host.querySelector("h1")?.textContent).toBe("Welcome to MausBot");
    expect(text()).toContain("Connect an AI to start.");
    expect(host.querySelector("[data-demo-composer]")).toBeNull();
    expect(button("Next")).toBeUndefined();
    expect(button("Sign in with Claude")).toBeDefined();
    expect(button("Other ways to connect")).toBeDefined();
    expect(host.querySelector("[data-engine-setup]"), "no setup card on the screen itself").toBeNull();
    expect(f.onDone).not.toHaveBeenCalled();
    expect(f.track).toHaveBeenCalledWith("onboarding_step", { step: "meet", replay: false });
  });

  it("Set up later lands in MausBot's chat as well", async () => {
    f.state = { ...f.state, instances: [signIn()] };
    await show();
    await press("Set up later");
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
    expect(introStaged("maus")).toBe(true);
    expect(completed()).toEqual([{ reason: "skipped", at: "meet", replay: false }]);
  });

  it("lands in the chat once a newly connected AI has answered its one test message", async () => {
    f.state = { ...f.state, instances: [claude(false)] };
    await show();
    expect(f.checks).toEqual([]);
    f.state = { ...f.state, instances: [claude(true)] };
    await show();
    await act(async () => {});
    expect(f.checks).toEqual(["/api/instances/claude/check"]);
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
    expect(completed()).toEqual([{ reason: "completed", at: "meet", replay: false }]);
  });

  it("asks for an AI whose test message got no answer, and says why", async () => {
    f.state = { ...f.state, instances: [freeOpenCode, claude(true, "failed")] };
    await show();
    expect(f.onDone).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")?.textContent).toContain("Claude");
    await press("Other ways to connect");
    expect(host.querySelector("[data-connect-ai] [data-ai-silent]")).not.toBeNull();
  });

  it("keeps the AI under test in its own place, waiting under its own name, and checks it again from there when it got no answer", async () => {
    const chatgpt = { instanceId: "chatgpt", driverKind: "codex", displayName: "ChatGPT plan", install: { docsUrl: "https://example.test" },
      snapshot: { state: "available", authenticated: true }, authentication: { method: "browser-pkce" }, models: { default: "m", options: [] } } as InstanceInfo;
    let answer = (_value: unknown) => {};
    f.api.mockImplementation(async (path: string, init?: { body?: string }) => {
      if (path.endsWith("/check")) { f.checks.push(path); return new Promise((resolve) => { answer = resolve; }); }
      return path === "/api/instances" ? { instances: f.state.instances } : JSON.parse(init?.body ?? "{}");
    });
    f.state = { ...f.state, instances: [signIn(), { ...chatgpt, snapshot: { state: "available", authenticated: false } }] };
    await show();
    f.state = { ...f.state, instances: [signIn(), chatgpt] };
    await show();
    await act(async () => {});
    const pills = () => [...host.querySelectorAll("[data-first-ais] button")].map((node) => node.textContent);
    expect(pills()).toEqual(["Sign in with Claude", "Waiting for ChatGPT…"]);
    await act(async () => answer({ ok: false, error: "Your ChatGPT plan has run out." }));
    expect(host.querySelector("[role=alert]")?.textContent).toContain("run out");
    expect(pills()).toEqual(["Sign in with Claude", "Connect ChatGPT"]);
    await press("Connect ChatGPT");
    await act(async () => {});
    expect(f.checks).toEqual(["/api/instances/chatgpt/check", "/api/instances/chatgpt/check"]);
    expect(pills()).toEqual(["Sign in with Claude", "Waiting for ChatGPT…"]);
  });

  it("retries the chosen OpenCode and shows its own failure when Claude also failed", async () => {
    f.state = { ...f.state, instances: [claude(true, "failed"), { ...freeOpenCode, aiTest: "failed" }] };
    await show();
    const openCode = () => [...host.querySelectorAll<HTMLButtonElement>("[data-sign-in]")].find((node) => node.textContent?.includes("OpenCode"))!;
    expect(openCode().hasAttribute("data-primary")).toBe(false);
    expect(openCode().textContent).toContain("Check again");
    f.api.mockImplementationOnce(async (path: string) => { f.checks.push(path); return { ok: false, error: "OpenCode timed out" }; });
    await act(async () => { openCode().click(); });
    expect(f.checks).toEqual(["/api/instances/opencodeGo/check"]);
    expect(host.querySelector("[role=alert]")?.textContent).toBe("OpenCode timed out");
    expect(openCode().textContent).toContain("Check again");
    await act(async () => { openCode().click(); });
    expect(f.checks).toEqual(["/api/instances/opencodeGo/check", "/api/instances/opencodeGo/check"]);
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
  });

  it("offers Claude, ChatGPT and OpenCode as equal pills, Claude first and the one Enter presses", async () => {
    const plan = { instanceId: "chatgpt", driverKind: "codex", displayName: "ChatGPT plan", install: { docsUrl: "https://example.test" },
      snapshot: { state: "available", authenticated: false }, authentication: { method: "browser-pkce" }, models: { default: "m", options: [] } } as InstanceInfo;
    f.state = { ...f.state, instances: [signIn(), plan, notInstalledOpenCode] };
    await show();
    const pills = [...host.querySelectorAll("[data-first-ais] button")].map((node) => node.textContent);
    expect(pills).toEqual(["Sign in with Claude", "Sign in with ChatGPT", "Install OpenCode"]);
    expect([...host.querySelectorAll("[data-primary]")].map((node) => node.textContent), "one primary pill").toEqual(["Sign in with Claude"]);
  });

  it("installs OpenCode from its pill and lands once its free model answered, since the person picked it", async () => {
    f.state = { ...f.state, instances: [signIn(), notInstalledOpenCode] };
    await show();
    await press("Install OpenCode");
    expect(f.api).toHaveBeenCalledWith("/api/instances/opencodeGo/install", { method: "POST" });
    f.state = { ...f.state, instances: [signIn(), { ...freeOpenCode, snapshot: { state: "available", authenticated: true }, models: { default: "", options: [] }, aiTest: undefined }] };
    await show();
    expect(button("Waiting for OpenCode…")).toBeDefined();
    expect(f.checks).toEqual([]);
    f.state = { ...f.state, instances: [signIn(), { ...freeOpenCode, aiTest: undefined }] };
    await show();
    await act(async () => {});
    expect(f.checks).toEqual(["/api/instances/opencodeGo/check"]);
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
  });

  it("leads with an OpenCode that already works, free and with no account, and uses it only once its pill is pressed", async () => {
    f.state = { ...f.state, instances: [freeOpenCode, claude(false)] };
    await show();
    expect(f.onDone).not.toHaveBeenCalled();
    expect([...host.querySelectorAll("[data-primary]")].map((node) => node.textContent)).toEqual(["Start free with OpenCode, no account needed"]);
    expect([...host.querySelectorAll("[data-first-ais] button")].map((node) => node.textContent)[0]).toBe("Start free with OpenCode, no account needed");
    expect(freeAiPicked()).toBe(false);
    await press("Start free with OpenCode, no account needed");
    await act(async () => {});
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
    expect(freeAiPicked(), "the first chat counts it as the person's own AI").toBe(true);
  });

  it("Escape sets up later, and Enter presses the first pill, never past an AI still to connect", async () => {
    f.state = { ...f.state, instances: [claude(false)] };
    await show();
    await key("Enter");
    expect(host.querySelector("[data-connect-ai]"), "Enter pressed Connect Claude").not.toBeNull();
    expect(f.onDone).not.toHaveBeenCalled();
    await act(async () => { host.querySelector("[data-connect-ai]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(f.onDone, "Escape closed the dialog only").not.toHaveBeenCalled();
    await key("Escape");
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith("maus");
  });
});

describe("a hosted place's admin", () => {
  it("goes straight to the team's chat: the organization provides the AI and the Chief, and nothing is tested", async () => {
    f.state = { ...f.state, instances: [] };
    await show({ hosted: true });
    expect(f.onDone).toHaveBeenCalledExactlyOnceWith(null);
    expect(f.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: "updateBot" }));
    expect(f.checks).toEqual([]);
  });
});

it("distinguishes a pending probe from no AI, reports retry failure and lets Escape finish", async () => {
  f.state = { ...f.state, instances: [], instancesLoaded: false };
  await show();
  expect(host.querySelector("[role=status]")?.textContent).toContain("Checking for available AI");
  expect(button("Set up later")).toBeUndefined();
  f.state = { ...f.state, instancesLoaded: true };
  await show();
  f.refreshInstances.mockRejectedValueOnce(new Error("offline"));
  await press("Check again");
  expect(f.refreshInstances).toHaveBeenCalledWith({ reportErrors: true });
  expect(host.querySelector("[role=alert]")?.textContent).toContain("Try again");
  expect(button("Set up later")).toBeDefined();
  await key("Escape");
  expect(f.onDone).toHaveBeenCalledOnce();
});

it("ignores composing and handled shortcuts on both AI setup screens without skipping setup", async () => {
  f.state = { ...f.state, instances: [signIn()] };
  await show();
  const screen = host.querySelector<HTMLElement>("[data-welcome]")!;
  const primary = vi.spyOn(screen.querySelector<HTMLButtonElement>("[data-primary]")!, "click");
  const send = async (target: Element, key: string, code = 0) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: !code });
    Object.defineProperty(event, "keyCode", { value: code });
    if (code === 27) event.preventDefault();
    await act(async () => { target.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(code === 27);
  };
  await send(screen, "Enter", 229);
  expect(primary).not.toHaveBeenCalled();
  await send(screen, "Escape");
  await send(screen, "Escape", 27);
  await press("Other ways to connect");
  const dialog = host.querySelector<HTMLElement>("[data-connect-ai]")!;
  const input = dialog.appendChild(document.createElement("input"));
  const outer = vi.fn();
  window.addEventListener("keydown", outer);
  await send(input, "Escape", 229);
  await send(input, "Tab");
  window.removeEventListener("keydown", outer);
  expect(outer).not.toHaveBeenCalled();
  expect(dialog.isConnected).toBe(true);
  expect(f.onDone).not.toHaveBeenCalled();
  expect(saved()).toEqual([]);
});

it("traps reverse Tab inside Connect an AI and returns focus to the opener on Escape", async () => {
  f.state = { ...f.state, instances: [claude(false), { ...claude(false), instanceId: "codex", driverKind: "codex", displayName: "Codex" }, notInstalledOpenCode] };
  await show();
  const opener = [...host.querySelectorAll<HTMLButtonElement>("[data-sign-in]")].find((item) => item.textContent?.includes("ChatGPT"))!;
  opener.focus();
  await act(async () => opener.click());
  const modal = host.querySelector<HTMLElement>("[data-connect-ai]")!;
  const buttons = [...modal.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
  expect(buttons.length).toBeGreaterThan(1);
  for (const item of buttons) item.getClientRects = () => [item.getBoundingClientRect()] as unknown as DOMRectList;
  expect(document.activeElement).toBe(buttons[0]);
  await act(async () => { buttons[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })); });
  expect(document.activeElement).toBe(buttons.at(-1));
  await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(host.querySelector("[data-connect-ai]")).toBeNull();
  expect(f.onDone).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(opener);
});
