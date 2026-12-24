// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";

import { openPage, row } from "./todo-test";

const paper = (over: Record<string, unknown> = {}) => row("写论文", { planDate: "2026-12-21", ...over });
type Page = Awaited<ReturnType<typeof openPage>>;
const open = (page: Page, title = "写论文") => page.click(page.line(title).querySelector("[data-todo-title]")!);
const detail = (page: Page) => page.find("[data-todo-detail]")!;
const field = (page: Page, name: string) => detail(page).querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
/** A date or a clock is words until it is pressed. */
const pick = (page: Page, name: string) => page.click(field(page, name));
const choose = async (page: Page, select: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.wait();
};

it("saves the title on blur, drops it on Escape, and keeps what is being typed when it changes elsewhere", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper()]);
  await open(page);
  await page.type(field(page, "标题"), "写论文初稿");
  await page.blur(field(page, "标题"));
  expect(page.ops()).toMatchObject([{ kind: "set", target: { id: "写论文" }, fields: { title: "写论文初稿" } }]);

  await page.type(field(page, "标题"), "放弃的");
  await page.key(field(page, "标题"), "Escape");
  expect(page.ops()).toHaveLength(1);
  expect(field(page, "标题").value).toBe("写论文初稿");

  await page.type(field(page, "标题"), "我正在打");
  await page.elsewhere("写论文", { title: "别处的标题" });
  expect(field(page, "标题").value).toBe("我正在打");
  expect(detail(page).textContent).toContain("别处的标题");
  expect(page.button("换回")).toBeTruthy();
});

it("offers ringing only with a clock, and stops at five reminders", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper()]);
  await open(page);
  expect(detail(page).textContent).not.toContain("响法");
  expect(detail(page).textContent).not.toContain("一直提醒");
  await pick(page, "提醒 没有");
  await page.type(field(page, "提醒"), "20:00");
  await page.blur(field(page, "提醒"));
  expect(page.ops()[0]!.fields).toMatchObject({ planTime: "20:00" });
  expect(detail(page).textContent).toContain("响法");
  expect(detail(page).textContent).not.toContain("两小时内响 5 次");
  await page.click(detail(page).querySelector('[role="switch"]')!);
  expect(page.ops()[1]!.fields).toEqual({ insist: true });
  expect(detail(page).textContent).toContain("两小时内响 5 次，没处理明天再响");

  expect(page.button("加一个提醒")!.disabled).toBe(false);
  await page.elsewhere("写论文", { reminders: [0, 5, 10, 30, 60].map((minutes) => ({ base: "plan", minutes })) });
  expect(page.button("加一个提醒")!.disabled).toBe(true);
});

it("puts back an earlier date from the history and offers to finish once every step is done", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [
    paper(),
    row("列提纲", { parentId: "写论文", state: "done", sort: 1 }),
    row("画图", { parentId: "写论文", sort: 2 }),
  ]);
  page.history["写论文"] = [{ seq: 2, at: Date.parse("2026-12-21T09:10:00Z"), actor: "you", kind: "set", before: { planDate: "2026-12-18" }, after: { planDate: "2026-12-21" }, batchId: "b" }];
  await open(page);
  expect(detail(page).textContent).toContain("1/2");
  await page.click([...detail(page).querySelectorAll("button")].find((each) => each.textContent?.startsWith("历史"))!);
  expect(detail(page).textContent).toContain("你改到 周一 12/21，原来 周五 12/18");
  await page.click("恢复成这样");
  expect(page.ops()[0]).toMatchObject({ kind: "set", target: { id: "写论文" }, fields: { planDate: "2026-12-18" } });

  expect(detail(page).textContent).not.toContain("步骤都做完了");
  await page.click(detail(page).querySelector('[aria-label="完成：画图"]')!);
  expect(detail(page).textContent).toContain("步骤都做完了");
  expect(page.button("完成这件事")).toBeTruthy();
  expect(page.ops().filter((op) => op.kind === "done").map((op) => op.target!.id)).toEqual(["画图"]);
});

it("keeps the words that were not saved, and says why for this todo only", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper(), row("别的", { planDate: "2026-12-21" })]);
  page.replies.push({ status: "rejected", code: "too_many_open" });
  await page.click(page.line("别的").querySelector('[role="checkbox"]')!);
  await open(page);
  expect(detail(page).querySelector('[role="alert"]')).toBeNull();
  page.replies.push({ status: "rejected", code: "too_long" });
  await page.type(field(page, "标题"), "很长的标题");
  await page.blur(field(page, "标题"));
  expect(field(page, "标题").value).toBe("很长的标题");
  expect(detail(page).querySelector('[role="alert"]')!.textContent).toContain("太长了");
  await act(async () => field(page, "标题").focus());
  await page.blur(field(page, "标题"));
  expect(page.ops().at(-1)!.fields).toEqual({ title: "很长的标题" });
});

it("shows dates and clocks as words until pressed", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper(), row("体检", { dueDate: "2026-12-26", planDate: "2026-12-26", planTime: "20:00" })]);
  await open(page);
  expect(detail(page).querySelector('input[type="date"],input[type="time"]')).toBeNull();
  expect(field(page, "提醒 没有").textContent).toBe("没有");
  expect(field(page, "截止 没有").textContent).toBe("没有");
  await page.click("以后");
  await open(page, "体检");
  expect(field(page, "提醒 20:00").textContent).toBe("20:00");
  expect(field(page, "截止 周六 12/26").textContent).toBe("周六 12/26");
  await pick(page, "截止 周六 12/26");
  expect(field(page, "截止").type).toBe("date");
  expect(document.activeElement).toBe(field(page, "截止"));
});

it("tells in the history what was skipped, stopped, put down as not done and undone", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper()]);
  const at = Date.parse("2026-12-21T09:10:00Z");
  page.history["写论文"] = ["undo", "unmark", "stop", "skip_to", "skip"].map((kind, index) => ({ seq: 9 - index, at, actor: "you", kind, before: {}, after: { state: "open" }, batchId: "b" }));
  await open(page);
  await page.click([...detail(page).querySelectorAll("button")].find((each) => each.textContent?.startsWith("历史"))!);
  for (const words of ["你撤销了上一步", "你记为没做", "你把以后的都停了", "你跳过了这次"]) expect(detail(page).textContent).toContain(words);
  expect(detail(page).textContent).toContain("5 条");
});

it("gives an undated todo a day when it repeats, and a step no repeat and a plain reschedule", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("浇花"), row("步", { parentId: "浇花" }), row("带日子的步", { parentId: "浇花", planDate: "2026-12-21" })]);
  await page.click("以后");
  await open(page, "浇花");
  expect(page.button("改期 步", detail(page))!.textContent).toBe("选日子…");
  await choose(page, detail(page).querySelector<HTMLSelectElement>('select[aria-label="重复"]')!, "1");
  expect(page.ops()[0]!.fields).toEqual({ planDate: "2026-12-21", rule: { unit: "day", every: 1, basis: "schedule" } });
  await page.click("今天");
  await open(page, "带日子的步");
  expect(detail(page).querySelector('select[aria-label="重复"]')).toBeNull();
});

it("sets a clock on today when the planned day has gone by", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper({ planDate: "2026-12-18" })]);
  await page.click(page.group("earlier")!.querySelector("[data-todo-title]")!);
  await pick(page, "提醒 没有");
  await page.type(field(page, "提醒"), "20:00");
  await page.blur(field(page, "提醒"));
  expect(page.ops()[0]!.fields).toEqual({ planDate: "2026-12-21", planTime: "20:00" });
  await page.elsewhere("写论文", { planDate: "2026-12-18" });
  await page.click(page.line("写论文").querySelector("[data-todo-when]")!);
  await page.click([...document.querySelectorAll('[role="menuitem"]')].find((each) => each.textContent?.startsWith("提醒"))!);
  await page.type(document.querySelector('[role="menu"] input')!, "21:00");
  await page.click("保存");
  expect(page.ops()[1]!.fields).toEqual({ planDate: "2026-12-21", planTime: "21:00" });
});

it("leaves a repeat's bookkeeping out of the history, and closes on a click outside a narrow window", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper(), row("别的", { planDate: "2026-12-21" })]);
  page.history["写论文"] = [{ seq: 2, at: 0, actor: "you", kind: "set", before: { seriesId: null }, after: { seriesId: "s1" }, batchId: "b" }];
  await open(page);
  await page.click([...detail(page).querySelectorAll("button")].find((each) => each.textContent?.startsWith("历史"))!);
  expect(detail(page).textContent).toContain("0 条");
  const windowIs = (matches: boolean) => vi.spyOn(window, "matchMedia").mockReturnValue({ matches, addEventListener() {}, removeEventListener() {} } as unknown as MediaQueryList);
  windowIs(false);
  await page.click(page.host.querySelector("h1")!);
  expect(detail(page)).toBeTruthy();
  windowIs(true);
  await page.click(detail(page));
  expect(detail(page)).toBeTruthy();
  await page.click(page.host.querySelector("h1")!);
  expect(detail(page)).toBeNull();
  vi.restoreAllMocks();
});

it("offers repeats on the due day, which is the day the rule sets", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper({ planDate: "2026-12-25", dueDate: "2026-12-28" })]);
  await page.click("以后");
  await open(page);
  const options = [...detail(page).querySelectorAll('select[aria-label="重复"] option')].map((each) => each.textContent);
  expect(options).toContain("每周一");
  expect(options).toContain("每月 28 日");
});

it("keeps the server's default ring, an hour before a due clock, when a reminder is added", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper({ planDate: null, dueDate: "2026-12-21", dueTime: "17:00" })]);
  await open(page);
  await page.click("加一个提醒");
  await page.click(page.button("前 1 天 09:00", detail(page))!);
  expect(page.ops()[0]!.fields).toEqual({ reminders: [{ base: "due", minutes: 60 }, { base: "due", days: 1, time: "09:00" }] });
});

it("leaves an entry of internal fields only out of the history", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper()]);
  page.history["写论文"] = [{ seq: 2, at: 0, actor: "you", kind: "set", before: { seriesId: null, occurrenceDate: null }, after: { seriesId: "s1", occurrenceDate: "2026-12-21" }, batchId: "b" }];
  await open(page);
  await page.click([...detail(page).querySelectorAll("button")].find((each) => each.textContent?.startsWith("历史"))!);
  expect(detail(page).textContent).toContain("0 条");
});

it("opens the todo a banner or the palette asked for, in the view that holds it, again when asked again", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [paper(), row("看牙", { planDate: "2026-12-28" }), row("旧事", { state: "done", closedAt: Date.parse("2026-12-20T10:00:00Z") })]);
  await page.ask("看牙");
  expect(detail(page).getAttribute("aria-label")).toBe("看牙");
  expect(page.line("看牙")).toBeTruthy();
  await page.key(document.body, "Escape");
  expect(page.find("[data-todo-detail]")).toBeNull();
  await page.ask("看牙");
  expect(detail(page).getAttribute("aria-label")).toBe("看牙");
  await page.ask("旧事");
  expect(detail(page).getAttribute("aria-label")).toBe("旧事");
  await page.ask("没了");
  expect(page.host.textContent).toContain("找不到这件事");
});
