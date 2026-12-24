// @vitest-environment happy-dom
import { act } from "react";
import { expect, it } from "vitest";

import { openPage, row } from "./todo-test";

const today = (title: string, over: Record<string, unknown> = {}) => row(title, { planDate: "2026-12-21", ...over });
type Page = Awaited<ReturnType<typeof openPage>>;
const search = (page: Page) => page.find('input[type="search"]') as HTMLInputElement;

it("searches titles and notes from the keyboard and leaves the trash out", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("交单子", { note: "设备报销" }), today("买药"), today("报销旧票", { deletedAt: 1 })]);
  await page.key(document.body, "/");
  expect(document.activeElement).toBe(search(page));
  await page.type(search(page), "报销");
  expect(page.titles("search-open")).toEqual(["交单子"]);
  await page.type(search(page), "没有的");
  expect(page.host.textContent).toContain("没找到「没有的」");
  expect(page.button("记一条")).toBeTruthy();
});

it("moves several to tomorrow as one change, says which repeat stayed, and undoes all at once", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a"), today("b"), today("c"), today("吃药", { seriesId: "s1" })], { series: [{ id: "s1", rule: { unit: "day", every: 1, basis: "schedule" } }] });
  for (const title of ["a", "b", "c", "吃药"]) await page.click(page.line(title), { ctrlKey: true });
  expect(page.host.textContent).toContain("已选 4 件");
  await page.click("改期");
  await page.click([...document.querySelectorAll('[role="menuitem"]')].find((each) => each.textContent?.startsWith("明天"))!);
  expect(page.requests).toHaveLength(1);
  expect(page.ops().map((op) => op.target!.id)).toEqual(["a", "b", "c"]);
  expect(document.body.textContent).toContain("改了 3 件。「吃药」是重复的，没动");
  await page.click("撤销");
  expect(page.requests[1]!.ops).toMatchObject([{ kind: "undo", fields: { batchId: page.requests[0]!.batchId } }]);
});

it("reorders with Alt and the arrows and reads the new place out", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, ["写论文", "b", "c", "d", "e"].map((title, i) => today(title, { sort: (i + 1) * 10 })));
  await page.key(page.line("写论文"), "ArrowDown", { altKey: true });
  expect(page.ops()).toMatchObject([{ kind: "set", target: { id: "写论文" } }]);
  const { sort } = page.ops()[0]!.fields;
  expect(sort).toBeGreaterThan(20);
  expect(sort).toBeLessThan(30);
  expect(page.host.textContent).toContain("写论文，第 2 位，共 5 件");
});

it("restores from the trash and warns before erasing", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("旧事", { deletedAt: Date.parse("2026-12-14T10:00:00Z") })]);
  await page.click("已完成");
  await page.click("回收站");
  expect(page.line("旧事").textContent).toContain("还剩 23 天");
  await page.click("永久删除");
  expect(page.host.textContent).toContain("以前的备份里仍有");
  expect(page.ops()).toEqual([]);
  await page.click("恢复");
  expect(page.ops()).toMatchObject([{ kind: "restore", target: { id: "旧事" } }]);
});

it("hides content from the page menu and shows how to undo that", async ({ onTestFinished }) => {
  const extra: Record<string, unknown> = {};
  const page = await openPage(onTestFinished, [today("a")], extra);
  await page.click(page.find('[data-todo-page-menu] button')!);
  await page.click([...document.querySelectorAll('[role^="menuitem"]')].find((each) => each.textContent?.includes("今天不露内容"))!);
  expect(page.ops()).toMatchObject([{ kind: "meta_set", fields: { hideContentUntil: "2026-12-22T00:00" } }]);
  expect(page.host.textContent).toContain("今天的弹窗不露内容");
  await page.click("恢复");
  expect(page.ops()[1]).toMatchObject({ kind: "meta_set", fields: { hideContentUntil: null } });
});

it("offers to turn reminders back on after a restored backup", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a")], { alerts: { halted: { reason: "restored", count: 1, backupAt: Date.parse("2026-12-18T00:00:00Z") } } });
  await page.click("开启提醒");
  expect(page.ops()).toMatchObject([{ kind: "alerts_enable" }]);
});

it("says when paused reminders come back and can bring them back now", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a")], { ringsHalted: { reason: "paused", until: "2026-12-28T00:00" } });
  expect(page.host.textContent).toContain("提醒停着，周一 12/28 恢复");
  await page.click("现在恢复");
  expect(page.ops()).toMatchObject([{ kind: "meta_set", fields: { ringsPausedUntil: null } }]);
});

it("selects nothing unseen in the trash and leaves composing its Escape", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a", { state: "done", closedAt: 1 }), today("旧事", { deletedAt: 1 })]);
  await page.key(document.body, "/");
  await page.key(search(page), "Escape", { isComposing: true });
  expect(search(page)).toBeTruthy();
  await page.key(search(page), "Escape");
  await page.click("已完成");
  await page.click("回收站");
  await page.key(document.body, "a", { ctrlKey: true });
  expect(page.host.textContent).not.toContain("已选");
});

it("moves among equal places, leaves steps out, and reads the place only once saved", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a"), today("b"), today("c"), today("步", { parentId: "gone" })]);
  page.replies.push("offline");
  await page.key(page.line("a"), "ArrowDown", { altKey: true });
  expect(page.host.textContent).not.toContain("第 2 位");
  await page.key(page.line("a"), "ArrowDown", { altKey: true });
  expect(page.titles("today").filter((title) => title !== "步")).toEqual(["b", "a", "c"]);
  expect(page.host.textContent).toContain("a，第 2 位，共 3 件");
});

it("has one Tab stop, enters a row sideways, and keeps the focus in the list when a row leaves", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a", { sort: 1 }), today("b", { sort: 2 })]);
  const stops = [...document.querySelectorAll<HTMLElement>("[data-todo-row], [data-todo-row] button")].filter((each) => each.tabIndex >= 0);
  expect(stops).toEqual([page.line("a")]);
  await act(async () => page.line("a").focus());
  await page.key(page.line("a"), "ArrowRight");
  expect(document.activeElement).toBe(page.line("a").querySelector('[role="checkbox"]'));
  await page.key(document.activeElement!, "ArrowLeft");
  expect(document.activeElement).toBe(page.line("a"));
  await page.key(page.line("a"), "Delete");
  await page.elsewhere("a", { deletedAt: 1 });
  expect(document.activeElement).toBe(page.line("b"));
  await page.elsewhere("b", { planDate: "2026-12-25" });
  expect(document.activeElement).toBe(page.find("textarea"));
});

it("reaches the title with F2 while the detail is open, and leaves the arrows to a date box", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a")]);
  await page.key(page.line("a"), "Enter");
  await page.key(page.line("a"), "F2");
  expect(document.activeElement).toBe(page.find('[data-todo-detail] [aria-label="标题"]'));
  await page.click(page.line("a").querySelector("[data-todo-when]")!);
  await page.click([...document.querySelectorAll('[role="menuitem"]')].find((each) => each.textContent === "选日子…")!);
  const event = new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true });
  await act(async () => { document.querySelector('[role="menu"] input')!.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(false);
});

it("stops every change while the server is out of reach", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("a")]);
  await page.key(page.line("a"), "Enter");
  await page.connect(false);
  expect(page.host.textContent).toContain("连上后再改");
  expect(page.find("textarea")!.hasAttribute("disabled")).toBe(true);
  for (const inside of ['[role="checkbox"]', "[data-todo-when]", "[data-todo-more] button"]) expect(page.line("a").querySelector(inside)!.closest("fieldset")!.disabled).toBe(true);
  expect(page.find('[data-todo-detail] [aria-label="标题"]')!.closest("fieldset")!.disabled).toBe(true);
  await page.key(page.line("a"), " ");
  await page.key(page.line("a"), "Delete");
  await page.key(page.line("a"), "x", { ctrlKey: true });
  expect(page.ops()).toEqual([]);
  expect(page.line("a").querySelector('[role="alert"]')).toBeNull();
});

it("finds a todo by the name of its list", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("买药", { listId: "l1" }), today("别的")], { lists: [{ id: "l1", name: "家里" }] });
  await page.key(document.body, "/");
  await page.type(search(page), "家里");
  expect(page.titles("search-open")).toEqual(["买药"]);
});

it("says what an undo did not put back", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [today("周报"), today("月报")]);
  const undoNext = async (title: string, reply: { kept: string[]; keptCount?: number }) => {
    await page.click(page.line(title).querySelector('[role="checkbox"]')!);
    page.replies.push({ status: "applied", ...reply });
    await page.click("撤销");
  };
  await undoNext("周报", { kept: ["周报"] });
  expect(page.host.textContent).toContain("「周报」后来又改过，没有还原");
  expect(page.host.textContent).not.toContain("另有");
  await undoNext("月报", { kept: ["周报", "月报"], keptCount: 3 });
  expect(page.host.textContent).toContain("「周报」后来又改过，没有还原，另有 2 件");
});
