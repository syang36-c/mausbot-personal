// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RunMessage } from "../../../shared/skill-burger/layers";
import type { SavedWorkflow } from "@/lib/skill-burger";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SKILL: SavedWorkflow = {
  name: "sales-report",
  summary: "Email sales report",
  sha256: "a".repeat(64),
  savedAt: "2026-12-01T00:00:00.000Z",
  layers: [{ kind: "app", app: "gmail", label: "Send email" }],
  args: [],
  canChange: true,
};

const fixture = vi.hoisted(() => ({
  api: vi.fn(),
  renameBurger: vi.fn(),
  dispatch: vi.fn(),
  skills: [] as SavedWorkflow[],
}));

vi.mock("@/state/api", () => ({ api: (...args: unknown[]) => fixture.api(...args) }));
vi.mock("@/state/store-select", () => ({
  useStoreDispatch: () => fixture.dispatch,
  useStoreSelector: (select: (state: { bots: unknown[]; groups: unknown[]; config: Record<string, unknown> }) => unknown) =>
    select({ bots: [], groups: [], config: {} }),
}));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true }));
vi.mock("@/lib/skill-burger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/skill-burger")>();
  return {
    ...actual,
    renameBurger: (...args: unknown[]) => fixture.renameBurger(...args),
    useSavedBurgers: () => ({ skills: fixture.skills, error: "", refresh: vi.fn() }),
  };
});

const { SkillBurgerSlot } = await import("./SkillBurgerSlot");
const { DraftInputs } = await import("./DraftSteps");
const { SkillBurgersPage } = await import("./SkillBurgersPage");

let host: HTMLDivElement;
let root: Root;

function composingKeyEvent(key: string, opts: { isComposing?: boolean; keyCode?: number }): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    isComposing: opts.isComposing ?? false,
  });
  if (opts.keyCode !== undefined) {
    Object.defineProperty(ev, "keyCode", { value: opts.keyCode });
  }
  return ev;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const ask: RunMessage = { id: "u1", role: "user", kind: "text", text: "Email the sales sheet to Priya" };
const step = (id: string, slug: string): RunMessage => ({
  id,
  role: "bot",
  kind: "activity",
  tool: { name: "mcp__composio__COMPOSIO_MULTI_EXECUTE_TOOL", ok: true, input: JSON.stringify({ tools: [{ tool_slug: slug, arguments: { a: 1 } }] }) },
});

beforeEach(() => {
  fixture.api.mockReset();
  fixture.api.mockResolvedValue({});
  fixture.renameBurger.mockReset();
  fixture.renameBurger.mockResolvedValue(SKILL);
  fixture.dispatch.mockReset();
  fixture.skills = [SKILL];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("skill-burger IME composition guards", () => {
  it("keeps the SkillBurger summary input open during IME Enter/Escape, stops composing Escape propagation, and commits on plain Enter", async () => {
    const documentKeydown = vi.fn();
    document.addEventListener("keydown", documentKeydown);
    try {
      await act(async () => {
        root.render(createElement(SkillBurgerSlot, {
          botId: "scout",
          threadId: "t1",
          busy: false,
          canWrite: true,
          messages: [ask, step("m1", "GOOGLESHEETS_BATCH_GET"), step("m2", "GMAIL_SEND_EMAIL")],
          liveTools: new Set<string>(),
          transcriptKey: "scout:t1",
        }));
      });
      const summaryButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Email the sales sheet to Priya"))!;
      await act(async () => summaryButton.click());
      const input = host.querySelector<HTMLInputElement>('input[aria-label="Edit what this skill does"]')!;

      for (const ev of [
        composingKeyEvent("Enter", { isComposing: true }),
        composingKeyEvent("Enter", { keyCode: 229 }),
        composingKeyEvent("Escape", { isComposing: true }),
        composingKeyEvent("Escape", { keyCode: 229 }),
      ]) {
        await act(async () => {
          input.dispatchEvent(ev);
        });
        expect(ev.defaultPrevented).toBe(false);
        expect(host.querySelector('input[aria-label="Edit what this skill does"]')).not.toBeNull();
      }
      expect(documentKeydown).toHaveBeenCalledTimes(2);

      await act(async () => {
        setInputValue(input, "Updated sales email");
      });
      const commitEv = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      await act(async () => {
        input.dispatchEvent(commitEv);
      });
      expect(commitEv.defaultPrevented).toBe(true);
      expect(host.querySelector('input[aria-label="Edit what this skill does"]')).toBeNull();
      expect(host.textContent).toContain("Updated sales email");
    } finally {
      document.removeEventListener("keydown", documentKeydown);
    }
  });

  it("keeps DraftInputs open during IME Enter/Escape and closes on plain Enter", async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(createElement(DraftInputs, {
        inputs: [{ name: "site", value: "example.com" }],
        choices: {},
        onChange,
        disabled: false,
      }));
    });
    const chip = host.querySelector<HTMLButtonElement>("[data-burger-inputs] button")!;
    await act(async () => chip.click());
    const valueInput = host.querySelector<HTMLInputElement>('input[aria-label="Saved value"]')!;

    for (const ev of [
      composingKeyEvent("Enter", { isComposing: true }),
      composingKeyEvent("Escape", { keyCode: 229 }),
    ]) {
      await act(async () => {
        valueInput.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
      expect(host.querySelector('input[aria-label="Saved value"]')).not.toBeNull();
    }

    const plainEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      valueInput.dispatchEvent(plainEnter);
    });
    expect(plainEnter.defaultPrevented).toBe(true);
    expect(host.querySelector('input[aria-label="Saved value"]')).toBeNull();
  });

  it("ignores IME Enter/Escape on SkillBurgersPage card rename and renames on plain Enter", async () => {
    await act(async () => {
      root.render(createElement(SkillBurgersPage));
    });
    const menuTrigger = [...host.querySelectorAll("button")].find((node) => node.getAttribute("aria-label")?.includes("sales-report"))!;
    await act(async () => menuTrigger.click());
    const renameItem = [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((node) => node.textContent?.includes("Rename"))!;
    await act(async () => renameItem.click());

    const card = host.querySelector<HTMLElement>(`[data-skill-burger-card="${SKILL.name}"]`)!;
    const renameInput = card.querySelector<HTMLInputElement>("input")!;

    for (const ev of [
      composingKeyEvent("Enter", { isComposing: true }),
      composingKeyEvent("Enter", { keyCode: 229 }),
      composingKeyEvent("Escape", { isComposing: true }),
      composingKeyEvent("Escape", { keyCode: 229 }),
    ]) {
      await act(async () => {
        renameInput.dispatchEvent(ev);
      });
      expect(ev.defaultPrevented).toBe(false);
      expect(fixture.renameBurger).not.toHaveBeenCalled();
      expect(card.querySelector("input")).not.toBeNull();
    }

    await act(async () => {
      setInputValue(renameInput, "weekly-sales");
    });
    const plainEnter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    await act(async () => {
      renameInput.dispatchEvent(plainEnter);
    });
    expect(plainEnter.defaultPrevented).toBe(true);
    expect(fixture.renameBurger).toHaveBeenCalledTimes(1);
    expect(fixture.renameBurger).toHaveBeenCalledWith(SKILL, "weekly-sales");
  });
});

describe("desktop command names and saved runs", () => {
  const show = (id: string, busy = false) => act(async () => root.render(createElement(SkillBurgerSlot, {
    botId: "scout", threadId: id, busy, canWrite: true,
    messages: [ask, step("m1", "GOOGLESHEETS_BATCH_GET"), step("m2", "GMAIL_SEND_EMAIL")],
    liveTools: new Set<string>(), transcriptKey: `scout:${id}`,
  })));
  const save = () => host.querySelector<HTMLButtonElement>('[aria-label="Save as skill"]');
  const pill = () => host.querySelector<HTMLElement>("[data-burger-pill]")!;
  const action = () => pill().querySelector<HTMLButtonElement>(".burger-action")!;

  it("preserves Chinese IME text, validates the command name and saves the description verbatim", async () => {
    fixture.api.mockResolvedValue({ skill: SKILL });
    await show("name", true);
    expect(pill().textContent).toContain("Running · 2 steps");
    expect(save()?.disabled).toBe(true);
    await show("name");
    expect(save()?.title).toBe("Save as skill");
    await act(async () => pill().querySelector("button")!.click());
    await act(async () => host.querySelector<HTMLButtonElement>(".burger-bun-top button")!.click());
    const summary = host.querySelector<HTMLInputElement>('[aria-label="Edit what this skill does"]')!;
    const name = host.querySelector<HTMLInputElement>('[aria-label="Command name (optional)"]')!;
    await act(async () => setInputValue(summary, "每周整理报告"));
    await act(async () => {
      name.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      setInputValue(name, "每周整理");
      name.dispatchEvent(composingKeyEvent("Enter", { isComposing: true }));
    });
    expect(name.value).toBe("每周整理");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => { name.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toContain("weekly-review");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(save()?.disabled).toBe(true);
    await act(async () => { name.dispatchEvent(composingKeyEvent("Enter", {})); save()!.click(); });
    expect(name.isConnected).toBe(true);
    expect(fixture.api.mock.calls.some(([path]) => path === "/api/skill-burgers")).toBe(false);
    await act(async () => setInputValue(name, "weekly-review"));
    expect(name.hasAttribute("aria-invalid")).toBe(false);
    await act(async () => save()!.click());
    expect(fixture.api).toHaveBeenCalledWith("/api/skill-burgers", {
      method: "POST", body: JSON.stringify({ botId: "scout", threadId: "name", summary: "每周整理报告", name: "weekly-review" }),
    });
  });

  it("keeps a folded save during undo, across remount and through a failed delete until retry succeeds", async () => {
    const pending = Promise.withResolvers<unknown>();
    fixture.api.mockImplementation(async (_path, init) => init?.method === "DELETE" ? pending.promise : { skill: SKILL });
    await show("undo");
    await act(async () => save()!.click());
    expect(pill().textContent).toContain("Saved · Undo");
    await act(async () => action().click());
    expect(action().disabled).toBe(true);
    await act(async () => root.render(null));
    await show("undo");
    expect(action().disabled).toBe(true);
    await act(async () => action().click());
    expect(fixture.api.mock.calls.filter(([, init]) => init?.method === "DELETE")).toHaveLength(1);
    await act(async () => pending.reject(new Error("offline")));
    expect(save()).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("Undo failed. Your skill is still saved.");
    expect(action().textContent).toBe("Retry undo");
    expect(host.querySelector('[data-skill-burger="saved"]')).not.toBeNull();
    fixture.api.mockResolvedValue({ removed: true });
    await act(async () => action().click());
    expect(fixture.api).toHaveBeenLastCalledWith(`/api/skill-burgers/${SKILL.name}?sha256=${SKILL.sha256}`, { method: "DELETE" });
    expect(host.querySelector('[data-skill-burger="saved"]')).toBeNull();
    expect(save()?.disabled).toBe(false);
  });
});
