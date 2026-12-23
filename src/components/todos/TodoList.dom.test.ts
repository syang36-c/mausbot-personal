// @vitest-environment happy-dom
import { act } from "react";
import { expect, it } from "vitest";

import { openPage, row } from "./todo-test";

const earlier = ["a", "b", "c", "d"].map((title, i) => row(title, { planDate: `2026-12-${17 + i}` }));
const menu = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].map((each) => each.textContent);

it("groups by what was agreed and moves all earlier ones at once", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [...earlier, row("call", { planDate: "2026-12-21", planTime: "09:00" }), row("claim", { dueDate: "2026-12-18" })]);
  expect(page.group("overdue")!.textContent).toContain("已过截止日");
  expect(page.line("claim").textContent).toContain("周五 12/18");
  expect(page.group("today")!.textContent).toContain("今天");
  expect(page.host.textContent).toContain("12月21日星期一");
  expect(page.line("call").textContent).toContain("已过 09:00");
  expect(page.group("earlier")!.textContent).toContain("之前的 4 件");
  expect(page.button("全部改到明天")).toBeUndefined();
  expect(page.titles("earlier")).toEqual([]);
  await page.click(page.group("earlier")!.querySelector("button")!);
  expect(page.titles("earlier")).toEqual(["d", "c", "b", "a"]);
  await page.click("全部改到明天");
  expect(page.requests).toHaveLength(1);
  expect(page.ops().map((op) => [op.kind, op.fields])).toEqual(Array(4).fill(["set", { planDate: "2026-12-22" }]));
});

it("reschedules from the end of the row with the day written out", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [
    row("call", { planDate: "2026-12-21", planTime: "09:00" }),
    row("pill", { planDate: "2026-12-21", seriesId: "s1", occurrenceDate: "2026-12-21" }),
  ], { series: [{ id: "s1", rule: { unit: "day", every: 1, basis: "schedule" } }] });
  await page.click(page.line("call").querySelector("[data-todo-when]")!);
  expect(menu()).toEqual(["今天周一 12/21", "明天周二 12/22", "周末周六 12/26", "下周一12/28", "选日子…", "提醒…09:00", "先不定日期"]);
  await page.click(document.querySelectorAll('[role="menuitem"]')[1]!);
  expect(page.ops()).toMatchObject([{ kind: "set", target: { id: "call" } }]);
  expect(page.ops()[0]!.fields).toEqual({ planDate: "2026-12-22" });

  await page.click(page.line("pill").querySelector("[data-todo-when]")!);
  expect(menu()[1]).toContain("跳过这次");
  expect(menu()).not.toContain("先不定日期");
  await page.click(document.querySelectorAll('[role="menuitem"]')[1]!);
  expect(page.ops()[1]).toMatchObject({ kind: "skip", target: { id: "pill" } });
});

it("keeps ticked rows in place for six seconds under one undo, which waits while pointed at", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, ["a", "b", "c", "d"].map((title, i) => row(title, { planDate: "2026-12-21", sort: i })));
  for (const title of ["a", "b", "c"]) await page.click(page.line(title).querySelector('[role="checkbox"]')!);
  expect(page.titles("today")).toEqual(["a", "b", "c", "d"]);
  expect(new Set(page.requests.map((request) => request.batchId)).size).toBe(1);
  const toast = () => [...document.querySelectorAll<HTMLElement>('[role="status"]')].find((each) => each.textContent?.includes("已完成 3 件"));
  expect(toast()).toBeTruthy();
  await act(async () => { toast()!.dispatchEvent(new MouseEvent("mouseenter")); });
  await page.wait(7_000);
  expect(page.titles("today")).toEqual(["d"]);
  expect(toast()).toBeTruthy();
  await act(async () => { toast()!.dispatchEvent(new MouseEvent("mouseleave")); });
  await page.wait(6_000);
  expect(toast()).toBeUndefined();
});

it("shows the time it read, takes words literally on request, offers to split lines, and leaves composing alone", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, []);
  const box = () => page.find("textarea")!;
  await page.type(box(), "明天下午三点开会");
  await page.wait(249);
  expect(page.host.textContent).not.toContain("周二 12/22");
  await page.wait(1);
  expect(page.host.textContent).toContain("明天 周二 12/22 15:00");
  await page.key(box(), "Enter", { isComposing: true });
  expect(page.ops()).toEqual([]);
  await page.key(box(), "Enter");
  expect(page.ops()[0]!.fields).toEqual({ title: "开会", planDate: "2026-12-22", planTime: "15:00" });

  await page.type(box(), "明天下午三点开会");
  await page.wait(250);
  await page.click("按字面记");
  await page.key(box(), "Enter");
  expect(page.ops()[1]!.fields).toEqual({ title: "明天下午三点开会", planDate: "2026-12-21" });

  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(paste, { clipboardData: { getData: () => "1\n2\n3\n4\n5\n6" } });
  await act(async () => { box().dispatchEvent(paste); });
  expect(page.host.textContent).toContain("6 行");
  expect(page.button("记成 1 件")).toBeTruthy();
  await page.click("记成 6 件");
  expect(page.requests.at(-1)!.ops.map((op) => op.fields.title)).toEqual(["1", "2", "3", "4", "5", "6"]);
});

const circle = (page: Awaited<ReturnType<typeof openPage>>, title: string) => page.line(title).querySelector('[role="checkbox"]')!;
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((each) => each.textContent).join("|");

it("changes the rule when this time should hold from now on, and offers that only when a rule can say it", async ({ onTestFinished }) => {
  const weekly = { unit: "week", every: 1, basis: "schedule", weekdays: [1] };
  const page = await openPage(onTestFinished, [
    row("周会", { planDate: "2026-12-21", seriesId: "w" }), row("吃药", { planDate: "2026-12-21", seriesId: "d" }),
  ], { series: [{ id: "w", rule: weekly }, { id: "d", rule: { unit: "month", every: 1, basis: "schedule", nth: { n: 1, weekday: 1 } } }] });
  const move = async (title: string, to: string) => {
    await page.click(page.line(title).querySelector("[data-todo-when]")!);
    await page.click([...document.querySelectorAll('[role="menuitem"]')].find((each) => each.textContent?.startsWith(to))!);
  };
  await move("周会", "周末");
  await page.click("以后都这样");
  expect(page.ops()[1]!.fields).toEqual({ planDate: "2026-12-26", scope: "all", rule: { ...weekly, weekdays: [6] } });
  await move("吃药", "周末");
  expect(toasts()).toContain("已改到");
  expect(page.button("以后都这样")).toBeUndefined();
});

it("counts the ticked rows again when one is unticked", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, ["a", "b", "c"].map((title, i) => row(title, { planDate: "2026-12-21", sort: i })));
  for (const title of ["a", "b", "c"]) await page.click(circle(page, title));
  await page.click(circle(page, "c"));
  expect(toasts()).toContain("已完成 2 件");
  await page.click(circle(page, "b"));
  await page.click(circle(page, "a"));
  expect(toasts()).not.toContain("已完成");
});

it("says once, under the row and with the reason, what was not saved, and explains a change that no longer counts", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("a", { planDate: "2026-12-21" })]);
  page.replies.push({ status: "rejected", code: "not_allowed" });
  await page.click(circle(page, "a"));
  const alerts = [...page.host.querySelectorAll('[role="alert"]')];
  expect(alerts).toHaveLength(1);
  expect(page.line("a").contains(alerts[0]!)).toBe(true);
  expect(alerts[0]!.textContent).toMatch(/^没存上.+重试$/);
  expect(alerts[0]!.textContent).not.toContain("todos.refused");
  page.replies.push({ status: "ignored" });
  await page.click(circle(page, "a"));
  expect(page.host.textContent).toContain("别处后来改过");
  page.replies.push({ status: "gone" });
  await page.click(circle(page, "a"));
  expect(page.host.textContent).toContain("这件事已经不在了");
});

it("offers no undo for nothing, and keeps it for the part of a long change that got through", async ({ onTestFinished }) => {
  const many = Array.from({ length: 60 }, (_, i) => row(`e${i}`, { planDate: "2026-12-18" }));
  const page = await openPage(onTestFinished, many);
  await page.click(page.group("earlier")!.querySelector("button")!);
  page.replies.push({ status: "ignored" });
  page.replies.push({ status: "ignored" });
  await page.click("全部改到明天");
  expect(page.button("撤销")).toBeUndefined();
  page.replies.push("ok", "offline");
  await page.click("全部改到明天");
  expect(toasts()).toContain("改了 50 件");
  expect(page.button("撤销")).toBeTruthy();
});

it("sends the same group again after a lost answer, in the pasted order, and leaves composing its Escape", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, []);
  const box = () => page.find("textarea") as HTMLTextAreaElement;
  const paste = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(paste, { clipboardData: { getData: () => "一\n二\n三" } });
  await act(async () => { box().dispatchEvent(paste); });
  await page.key(box(), "Escape", { isComposing: true });
  expect(box().value).toBe("一\n二\n三");
  page.replies.push("lost");
  await page.click("记成 3 件");
  await page.click("记成 3 件");
  const [first, second] = page.requests.map((request) => request.ops);
  expect(second!.map((op) => op.target!.id)).toEqual(first!.map((op) => op.target!.id));
  const sorts = second!.map((op) => op.fields.sort as number);
  expect(sorts[1]).toBeGreaterThan(sorts[0]!);
  expect(sorts[2]).toBeGreaterThan(sorts[1]!);
});

it("says what a repeating line will do and records the rule, or keeps the words as written", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, []);
  const box = () => page.find("textarea")!;
  await page.type(box(), "每周三下午三点开组会");
  await page.wait(250);
  expect(page.host.textContent).toContain("每周三 15:00，从 12/23 开始");
  await page.key(box(), "Enter");
  expect(page.ops()[0]!.fields).toEqual({ title: "开组会", planDate: "2026-12-23", planTime: "15:00", rule: { unit: "week", every: 1, basis: "schedule", weekdays: [3] } });

  await page.type(box(), "每周三下午三点开组会");
  await page.wait(250);
  await page.click("按字面记");
  await page.key(box(), "Enter");
  expect(page.ops()[1]!.fields).toEqual({ title: "每周三下午三点开组会", planDate: "2026-12-21" });
});

it("says by the person's own clock what rings next, for a todo planned in another zone", async ({ onTestFinished }) => {
  const paper = row("写论文", { planDate: "2026-12-21", planTime: "20:00", planZone: "Asia/Hong_Kong", insist: true });
  const ring = (wall: string) => ({ id: wall, todoId: "写论文", title: "写论文", kind: "plan", wall, zone: "Asia/Hong_Kong", sounds: [0], loud: "full", insist: true, once: false });
  const page = await openPage(onTestFinished, [paper, row("买纸", { planDate: "2026-12-24" })], { rings: [ring("2026-12-21T20:00"), ring("2026-12-22T10:00")] });
  expect(page.line("写论文").textContent).toContain("12:00");
  expect(page.host.textContent).toContain("还剩 1 件 · 下次提醒 12:00");
  expect([...page.find('[data-todo-coming="rings"]')!.querySelectorAll("li")].map((each) => each.textContent)).toEqual(["12:00写论文", "明天 02:00写论文"]);
  expect(page.find('[data-todo-coming="later"]')!.textContent).toContain("买纸");
});

it("a to-do that came from a chat has the way there on its row", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("督学卡", { planDate: "2026-12-21", source: { kind: "chat", thread_id: "t1", message_id: "m1" } }), row("写论文", { planDate: "2026-12-21" })]);
  expect(page.line("督学卡").querySelector("[data-todo-chat]")!.textContent).toBe("打开聊天");
  expect(page.line("写论文").querySelector("[data-todo-chat]")).toBeNull();
});
