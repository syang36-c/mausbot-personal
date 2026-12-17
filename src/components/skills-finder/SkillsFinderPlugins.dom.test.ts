// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { PluginReview, WorkspaceSkillItem } from "../../../shared/workspace-skills";
import type { FinderInspector as Inspector } from "./FinderInspector";

vi.mock("@/state/store-select", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store-select")>(),
  useStoreDispatch: () => vi.fn(),
  useStoreSelector: <T,>(select: (state: object) => T) => select({ bots: [{ id: "scout", name: "Scout" }], sections: [] }),
}));

const { FinderInspector } = await import("./FinderInspector");
const { SkillsFinderPage } = await import("./SkillsFinderPage");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SKILL: WorkspaceSkillItem = {
  id: "ws:changelog", name: "changelog", description: "Writes it", origin: "workspace", source: "release-kit", sourceKind: "local",
  enabled: true, scope: { allBots: true, departments: [], bots: [] }, botOff: [], editable: true, readOnly: false, warnings: [], files: ["SKILL.md"],
  importedAt: "2026-12-11T00:00:00.000Z", plugin: { name: "release-kit" },
};
const REVIEW: PluginReview = {
  name: "other-kit", description: "", digest: "d", installed: false, notAdded: [], commands: [],
  skills: [{ name: "tagger", description: "Tags", scripts: 0, warnings: [] }],
};

let host: HTMLDivElement;
let root: Root;
let requests: string[];
let skills: WorkspaceSkillItem[];

beforeEach(() => {
  requests = [];
  skills = [SKILL];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const { pathname } = new URL(input, "http://x");
    const method = init?.method ?? "GET";
    requests.push(`${method} ${pathname}`);
    if (pathname.endsWith("/copy-external")) return Response.json({ skill: SKILL });
    if (pathname.endsWith("/create")) {
      const { name } = JSON.parse(String(init?.body));
      const created = { ...SKILL, id: `ws:${name}`, name, plugin: undefined };
      skills.push(created);
      return Response.json({ skill: created });
    }
    if (pathname.endsWith("/file") && method === "GET") return Response.json({ content: "Saved" });
    const body = pathname.endsWith("/import") ? { skills: [], plugin: REVIEW } : { skills, computerLocations: [], linkedFolders: [], localAvailable: false };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setLocale("en");
  vi.unstubAllGlobals();
});

const settle = () => act(async () => { for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
const press = async (key: string, init: KeyboardEventInit = {}) => {
  act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init })); });
  await settle();
};

describe("shortcuts", () => {
  const removals = () => requests.filter((request) => request.startsWith("DELETE"));
  const scoutOnly = { ...SKILL, scope: { allBots: false, departments: [], bots: ["scout"] }, files: ["SKILL.md", "notes.md"] };
  const row = (id: string) => host.querySelector<HTMLElement>(`[data-finder-row="${id}"]`)!;
  const fill = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const search = () => host.querySelector<HTMLInputElement>('[placeholder="Search skills"]')!;

  const openMenu = (id = SKILL.id) => {
    act(() => { row(id).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })); });
    return document.querySelector<HTMLElement>("[data-finder-context-menu]")!;
  };

  it("shows the Chinese command name as the page heading with a localized search field", async () => {
    setLocale("zh-CN");
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    expect(host.querySelector("h1")!.textContent).toBe("技能管理");
    expect(host.querySelector('[placeholder="搜索技能"]')).toBeTruthy();
    expect(host.textContent).toContain("所有机器人");
  });

  it("reserves the drawer inset and wraps search below the narrow toolbar", async () => {
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    const header = host.querySelector("header")!;
    expect(header.classList).toContain("pl-12");
    expect(header.querySelector('[title="Forward"]')!.parentElement!.classList).toContain("hidden");
    expect(header.querySelector("input")!.closest("label")!.classList).toContain("w-full");
  });

  it("leaves Ctrl+N to the app and shows Windows shortcuts on the skill menu", async () => {
    vi.stubGlobal("navigator", { userAgent: "Windows" });
    const newBot = vi.fn((event: KeyboardEvent) => event.preventDefault());
    window.addEventListener("keydown", newBot, { once: true });
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    const event = new KeyboardEvent("keydown", { key: "n", ctrlKey: true, cancelable: true });
    act(() => { window.dispatchEvent(event); });
    expect(newBot).toHaveBeenCalledOnce();
    expect.soft(document.body.textContent).not.toContain("New skill");
    const menu = openMenu();
    expect(menu.textContent).toContain("Ctrl+C");
    act(() => host.querySelector<HTMLButtonElement>("[data-finder-add]")!.click());
    expect(menu.textContent).toContain("New skill…");
    expect(menu.textContent).not.toContain("⌘N");
  });

  it.each(["c", "x"])("replaces a prior cut with the open skill on Ctrl+%s", async (key) => {
    skills = ["a", "b"].map((name) => ({
      ...SKILL, id: `bot:scout:${name}`, name, origin: "bot", containerId: "scout", plugin: undefined,
    }));
    act(() => root.render(createElement(SkillsFinderPage, { initialBotId: "scout" })));
    await settle();
    act(() => row("bot:scout:a").click());
    await press("x", { ctrlKey: true });
    act(() => { row("bot:scout:b").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    await press(key, { ctrlKey: true });
    act(() => host.querySelector<HTMLElement>('[data-finder-nav="all-bots"]')!.click());
    await press("v", { ctrlKey: true });
    const transfers = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith("/copy-external"));
    expect(transfers.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { sourceId: "bot:scout:b", scope: SKILL.scope, move: key === "x" },
    ]);
  });

  it.each([
    { from: "list", query: "change", remaining: "" },
    { from: "skill", query: "e", remaining: "e" },
  ])("edits only the newly created skill from a filtered $from", async ({ from, query, remaining }) => {
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    fill(search(), query);
    if (from === "skill") act(() => { row(SKILL.id).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
    act(() => host.querySelector<HTMLElement>("[data-finder-add]")!.click());
    const create = [...document.querySelectorAll<HTMLButtonElement>("[data-finder-context-menu] button")]
      .find((button) => button.textContent === "New skill…")!;
    act(() => create.click());
    fill(document.querySelector<HTMLInputElement>('[role="dialog"] form input')!, "other");
    act(() => document.querySelector<HTMLButtonElement>('[role="dialog"] [type="submit"]')!.click());
    await settle();
    expect.soft(search().value).toBe(remaining);
    expect.soft(host.querySelector('[data-finder-inspector="ws:other"] textarea[aria-label="SKILL.md"]')).toBeTruthy();
    fill(search(), "");
    act(() => row(SKILL.id).click());
    await settle();
    expect(host.querySelector('[data-finder-inspector="ws:changelog"] pre')?.textContent).toBe("Saved");
  });

  it("keeps drafts by skill and file through search until save or cancel", async () => {
    skills = [{ ...SKILL, files: ["SKILL.md", "notes.md"] }, { ...SKILL, id: "ws:other", name: "other" }];
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    const select = async (element: HTMLElement) => {
      act(() => element.click());
      await settle();
    };
    const notes = () => host.querySelector<HTMLElement>('[data-finder-inspector] [data-finder-tree-file="notes.md"]')!;
    const edit = (text: string) => {
      act(() => host.querySelector<HTMLElement>("[data-finder-edit]")!.click());
      fill(host.querySelector("textarea")!, text);
    };
    await select(row(SKILL.id));
    edit("new instructions");
    fill(search(), "change");
    expect(host.querySelector("[data-finder-inspector]")).toBeNull();
    await select(row(SKILL.id));
    expect(host.querySelector("textarea")?.value).toBe("new instructions");
    await select(notes());
    expect(host.querySelector("textarea")).toBeNull();
    edit("new notes");
    fill(search(), "");
    await select(row("ws:other"));
    expect(host.querySelector("textarea")).toBeNull();
    await select(row(SKILL.id));
    expect(host.querySelector("textarea")?.value).toBe("new instructions");
    const saving = Promise.withResolvers<Response>();
    vi.mocked(fetch).mockReturnValueOnce(saving.promise);
    await select(host.querySelector("[data-finder-save]")!);
    await select(notes());
    await act(async () => saving.resolve(Response.json({ skill: SKILL })));
    await settle();
    expect(host.querySelector("textarea")?.value).toBe("new notes");
    await select([...host.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!);
    await select(row(SKILL.id));
    expect(host.querySelector("textarea")).toBeNull();
    await select(notes());
    expect(host.querySelector("textarea")).toBeNull();
  });

  it("lets Scout delete its own workspace skill, files and plugin", async () => {
    skills = [scoutOnly, { ...scoutOnly, id: "ws:tagger", name: "tagger" }];
    act(() => root.render(createElement(SkillsFinderPage, { initialBotId: "scout" })));
    await settle();
    act(() => row(SKILL.id).click());
    await settle();
    expect.soft(host.querySelector('[aria-label="Delete notes.md"]')).toBeTruthy();
    expect.soft(host.textContent).toContain("Delete from shared library");
    expect(host.textContent).toContain("Remove plugin");
    expect(openMenu().textContent).toContain("Delete from shared library");
    await press("Delete");
    expect(removals()).toEqual(["DELETE /api/workspace-skills/item/ws%3Achangelog"]);
  });

  it("checks even hidden members before offering to remove a plugin from Scout", async () => {
    skills = [scoutOnly, { ...scoutOnly, id: "ws:tagger", name: "tagger", scope: { ...scoutOnly.scope, bots: ["other"] } }];
    act(() => root.render(createElement(SkillsFinderPage, { initialBotId: "scout" })));
    await settle();
    act(() => row(SKILL.id).click());
    await settle();
    expect(row("ws:tagger")).toBeNull();
    expect(host.textContent).toContain("Delete from shared library");
    expect(host.textContent).not.toContain("Remove plugin");
  });

  it("manages a skill assigned to multiple individual bots from All folders", async () => {
    skills = [{ ...scoutOnly, scope: { ...scoutOnly.scope, bots: ["scout", "other"] } }];
    act(() => root.render(createElement(SkillsFinderPage, { initialBotId: "scout" })));
    await settle();
    act(() => row(SKILL.id).click());
    expect(host.textContent).not.toMatch(/Remove plugin|Delete from shared library/);
    await press("Delete");
    expect(removals()).toEqual([]);
    act(() => host.querySelector<HTMLElement>('[data-finder-nav="root"]')!.click());
    expect(row(SKILL.id)).toBeTruthy();
    act(() => row(SKILL.id).click());
    expect(host.textContent).toContain("Remove plugin");
    await press("Delete");
    expect(removals()).toEqual(["DELETE /api/workspace-skills/item/ws%3Achangelog"]);
    expect(requests.some((request) => request.startsWith("PATCH"))).toBe(false);
  });

  it.each<[string, WorkspaceSkillItem]>([
    ["all bots", { ...scoutOnly, scope: SKILL.scope }],
    ["a department", { ...scoutOnly, scope: { ...scoutOnly.scope, departments: ["Sales"] } }],
    ["a device", { ...scoutOnly, scope: { ...scoutOnly.scope, devices: ["local"] } }],
    ["a read-only entry", { ...scoutOnly, readOnly: true }],
  ])("keeps shared skill and plugin removal out of a bot for %s", async (_label, skill) => {
    skills = [skill];
    act(() => root.render(createElement(SkillsFinderPage, { initialBotId: "scout" })));
    await settle();
    await press("a", { ctrlKey: true });
    expect(host.querySelector('[role=switch][aria-label="Use this plugin with this bot"]')).toBeTruthy();
    expect(host.querySelector('[data-finder-tree-file="notes.md"]')).toBeTruthy();
    expect.soft(host.querySelector('[aria-label="Delete notes.md"]')).toBeNull();
    expect.soft(host.textContent).not.toMatch(/Remove skill|Remove plugin|Delete from shared library/);
    expect.soft(openMenu().textContent).not.toMatch(/Remove skill|Delete from shared library/);
    await press("Delete");
    expect(removals()).toEqual([]);
  });

  const deleteFromMenu = async (id: string) => {
    const remove = [...openMenu(id).querySelectorAll("button")].find((b) => b.textContent?.includes("Delete from shared library"))!;
    act(() => remove.click());
    await settle();
  };

  it("deletes only the right-clicked skill when both visible skills are selected", async () => {
    skills.push({ ...SKILL, id: "ws:tagger", name: "tagger" });
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    await press("a", { ctrlKey: true });
    expect(host.querySelectorAll("[data-finder-row]")).toHaveLength(2);
    expect(host.textContent).toContain("2 selected");
    await deleteFromMenu("ws:tagger");
    expect(removals()).toEqual(["DELETE /api/workspace-skills/item/ws%3Atagger"]);
  });

  it("clears filtered selections and only deletes the right-clicked workspace skill", async () => {
    skills.push({ ...SKILL, id: "ws:tagger", name: "tagger" });
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    await press("a", { ctrlKey: true });
    await press("Backspace");
    expect.soft(removals()).toEqual([]);
    await press("a", { ctrlKey: true });
    fill(search(), "changelog");
    expect(host.querySelector('[data-finder-row="ws:tagger"]')).toBeNull();
    expect.soft(host.textContent).not.toContain("2 selected");
    await deleteFromMenu(SKILL.id);
    expect(removals()).toEqual([expect.stringContaining("changelog")]);
  });

  it("remove the selected skill, but not while a plugin review is open over it", async () => {
    act(() => root.render(createElement(SkillsFinderPage, {})));
    await settle();
    await press("a", { ctrlKey: true });
    const picker = host.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(picker, "files", { value: [new File(["PK"], "other-kit.zip")] });
    act(() => { picker.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle();
    expect(document.body.textContent).toContain("other-kit");

    await press("Delete");
    expect(removals()).toEqual([]);

    const cancel = [...document.querySelectorAll("button")].find((button) => button.textContent === "Cancel")!;
    act(() => cancel.click());
    await press("Delete");
    expect(removals()).toHaveLength(1);
  });
});

describe("a plugin's switch for one bot", () => {
  const show = async (...pluginSkills: WorkspaceSkillItem[]) => {
    const nothing = vi.fn();
    const props = {
      skill: pluginSkills[0]!, pluginSkills, locationLabel: "", selectedFile: "SKILL.md", drafts: new Map(), botContextId: "scout", busy: false,
      onSelectFile: nothing, onToggleEnabled: nothing, onSaveFile: nothing, onCreateFile: nothing, onDeleteFile: nothing, onDuplicate: nothing,
      onCopyToWorkspace: nothing, onRemove: nothing, onTogglePlugin: nothing, onRemovePlugin: nothing, onClose: nothing,
    } as ComponentProps<typeof Inspector>;
    act(() => root.render(createElement(FinderInspector, props)));
    await settle();
    const toggle = host.querySelector<HTMLButtonElement>('[role=switch][aria-label="Use this plugin with this bot"]')!;
    return { on: toggle.getAttribute("aria-checked"), disabled: toggle.disabled };
  };
  const off = { ...SKILL, id: "ws:tagger", name: "tagger", enabled: false };

  it("is off and says why when none of its skills is on", async () => {
    expect(await show(off)).toEqual({ on: "false", disabled: true });
    expect(host.textContent).toContain("All its skills are off.");
  });

  it("follows the skills that are on", async () => {
    expect(await show(off, SKILL)).toEqual({ on: "true", disabled: false });
    expect(await show(off, { ...SKILL, botOff: ["scout"] })).toEqual({ on: "false", disabled: false });
  });
});
