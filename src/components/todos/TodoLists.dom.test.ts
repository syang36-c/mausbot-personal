// @vitest-environment happy-dom
import { act } from "react";
import { expect, it } from "vitest";

import { openPage, row } from "./todo-test";

type Page = Awaited<ReturnType<typeof openPage>>;
const choose = async (page: Page, select: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.wait();
};
const filter = () => document.querySelector<HTMLSelectElement>('header select[aria-label="清单"]')!;
const menuItem = async (page: Page, label: string) => {
  await page.click(page.find("[data-todo-page-menu] button")!);
  await page.click([...document.querySelectorAll('[role="menu"] [role^="menuitem"]')].find((each) => each.textContent === label)!);
};
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;

it("says nothing of lists until the first one is made", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("a", { planDate: "2026-12-21" })]);
  await page.click(page.line("a").querySelector("[data-todo-title]")!);
  expect(document.body.innerHTML).not.toContain("清单");
  await menuItem(page, "新建清单…");
  await page.type(dialog().querySelector("input")!, "装修");
  await page.click("保存");
  expect(page.ops()).toMatchObject([{ kind: "list_create", fields: { name: "装修" } }]);
  expect([...filter().options].map((each) => each.textContent)).toEqual(["全部", "装修", "管理清单…"]);
});

it("shows one list in the three views, files what is noted there, and takes a todo out of it", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [
    row("刷墙", { planDate: "2026-12-21", listId: "l" }), row("买药", { planDate: "2026-12-21" }),
    row("选灯", { planDate: "2026-12-23", listId: "l" }), row("体检", { planDate: "2026-12-23" }),
    row("量尺寸", { state: "done", closedAt: Date.parse("2026-12-20T10:00:00Z"), listId: "l" }), row("旧事", { state: "done", closedAt: 1 }),
  ], { lists: [{ id: "l", name: "装修" }] });
  expect(page.line("刷墙").textContent).toContain("装修");
  await choose(page, filter(), "l");
  expect(page.titles("today")).toEqual(["刷墙"]);
  await page.click("以后");
  expect([...page.host.querySelectorAll("[data-todo-title]")].map((each) => each.textContent)).toEqual(["选灯"]);
  await page.click("已完成");
  expect([...page.host.querySelectorAll("[data-todo-title]")].map((each) => each.textContent)).toEqual(["量尺寸"]);
  await page.click("今天");
  await page.type(page.find("textarea")!, "买漆");
  await page.key(page.find("textarea")!, "Enter");
  expect(page.ops()[0]).toMatchObject({ kind: "create", fields: { title: "买漆", listId: "l" } });
  await page.click(page.line("刷墙").querySelector("[data-todo-title]")!);
  await choose(page, page.find('[data-todo-detail] select[aria-label="清单"]') as HTMLSelectElement, "");
  expect(page.ops()[1]).toMatchObject({ kind: "set", target: { id: "刷墙" } });
  expect(page.ops()[1]!.fields).toEqual({ listId: null });
});

it("renames and deletes a list, and gives the todos back on undo", async ({ onTestFinished }) => {
  const filed = Array.from({ length: 8 }, (_, i) => row(`f${i}`, { planDate: "2026-12-21", listId: "l" }));
  const page = await openPage(onTestFinished, filed, { lists: [{ id: "l", name: "装修" }] });
  await choose(page, filter(), "manage");
  const name = () => dialog().querySelector("input")!;
  await page.type(name(), "翻新");
  await page.blur(name());
  expect(page.ops()).toMatchObject([{ kind: "list_rename", target: { id: "l" }, fields: { name: "翻新" } }]);
  await page.click("删除清单「翻新」");
  expect(page.ops()[1]).toMatchObject({ kind: "list_delete", target: { id: "l" } });
  expect(document.body.textContent).toContain("已删除清单「翻新」，8 件还在");
  expect(page.titles("today")).toHaveLength(8);
  await page.click("撤销");
  for (const todo of filed) expect(page.line(todo.title).textContent).toContain("翻新");
});

it("keeps a name that was not saved, in a dialog that stays through a lost connection and owns the keys", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("a", { planDate: "2026-12-21", listId: "l" })], { lists: [{ id: "l", name: "装修" }] });
  await choose(page, filter(), "manage");
  const name = () => dialog().querySelector("input")!;
  await page.key(document.body, "2");
  expect(page.line("a")).toBeTruthy();
  page.replies.push({ status: "rejected", code: "invalid" });
  await page.type(name(), "翻新");
  await page.blur(name());
  expect(name().value).toBe("翻新");
  expect(dialog().querySelector('[role="alert"]')!.textContent).toContain("内容不合法");
  await page.connect(false);
  expect(name().value).toBe("翻新");
  expect(name().matches(":disabled") || name().closest("fieldset")!.disabled).toBe(true);
  await page.connect(true);
  // The press on the backdrop takes the focus from the box first; only the click closes.
  await act(async () => { dialog().parentElement!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); });
  expect(dialog()).toBeTruthy();
  await page.click(dialog().parentElement!);
  expect(dialog()).toBeNull();
});
