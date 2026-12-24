// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";

import { loadLocale, setLocale } from "@/lib/i18n";
import { openPage, row } from "./todo-test";
import { ruleText } from "./TodoRow";

type Page = Awaited<ReturnType<typeof openPage>>;
const monday = { unit: "week", every: 1, basis: "schedule", weekdays: [1] };
const weekly = (title: string) => row(title, { planDate: "2026-12-21", seriesId: title, occurrenceDate: "2026-12-21" });
const toasts = () => [...document.querySelectorAll('[role="status"]')].map((each) => each.textContent).join("|");
const items = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
const item = (page: Page, start: string) => page.click(items().find((each) => each.textContent?.startsWith(start))!);
const choose = async (page: Page, label: string, value: string) => {
  const select = page.find(`[data-todo-detail] select[aria-label="${label}"]`) as HTMLSelectElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.wait();
};

it("names the next time when a repeat is done or skipped, and stops the one that was made", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [weekly("浇花"), weekly("拖地"), row("大事", { planDate: "2026-12-21" }), row("一", { parentId: "大事" }), row("二", { parentId: "大事" })],
    { series: [{ id: "浇花", rule: monday }, { id: "拖地", rule: monday }] });
  await page.click(page.line("浇花").querySelector('[role="checkbox"]')!);
  expect(toasts()).toContain("已完成，下一次 周一 12/28");
  expect(page.button("撤销")).toBeTruthy();

  await page.click(page.line("拖地").querySelector("[data-todo-more] button")!);
  await item(page, "不做了");
  expect(page.ops()[1]).toMatchObject({ kind: "skip", target: { id: "拖地" } });
  expect(toasts()).toContain("已跳过这次，下一次 周一 12/28");
  expect(page.button("撤销")).toBeTruthy();
  await page.click("以后都停");
  expect(page.ops()[2]).toMatchObject({ kind: "stop", target: { id: "拖地+" } });

  await page.wait(7_000);
  await page.click(page.line("大事").querySelector('[role="checkbox"]')!);
  expect(toasts()).toContain("已完成，另收起 2 个步骤");
});

it("offers from now on after a move, and skips instead when the next one is tomorrow", async ({ onTestFinished }) => {
  const friday = { unit: "month", every: 1, basis: "schedule", nth: { n: -1, weekday: 5 } };
  const page = await openPage(onTestFinished, [weekly("周会"), row("月报", { planDate: "2026-12-24", seriesId: "月报", occurrenceDate: "2026-11-27" })],
    { series: [{ id: "周会", rule: monday }, { id: "月报", rule: friday }] });
  await page.click(page.line("周会").querySelector("[data-todo-when]")!);
  expect(page.find('[role="menu"]')!.textContent).toMatch(/只改这次$/);
  await item(page, "明天");
  await page.click("以后都这样");
  expect(page.ops()[1]).toMatchObject({ kind: "set", target: { id: "周会" }, fields: { planDate: "2026-12-22", scope: "all" } });

  vi.setSystemTime(new Date("2026-12-24T10:00:00Z"));
  await page.elsewhere("月报", {});
  await page.click(page.line("月报").querySelector("[data-todo-when]")!);
  expect(items().map((each) => each.textContent)).toContain("跳过这次周五 12/25");
  expect(items().some((each) => each.textContent?.startsWith("明天"))).toBe(false);
});

it("lets a repeat of one's own be picked, and will not save an interval of nothing", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [row("浇花", { planDate: "2026-12-21" })]);
  const detail = () => page.find("[data-todo-detail]")!;
  await page.click(page.line("浇花").querySelector("[data-todo-title]")!);
  await choose(page, "重复", "custom");
  await choose(page, "单位", "week");
  await page.type(detail().querySelector('[aria-label="间隔"]')!, "0");
  expect(page.button("保存", detail())!.disabled).toBe(true);
  await page.type(detail().querySelector('[aria-label="间隔"]')!, "2");
  for (const day of ["周一", "周二", "周四"]) await page.click(page.button(day, detail())!);
  await page.click(page.button("保存", detail())!);
  expect(page.ops()[0]!.fields).toEqual({ rule: { unit: "week", every: 2, weekdays: [2, 4], basis: "schedule" } });

  await choose(page, "重复", "custom");
  await choose(page, "单位", "month");
  await page.type(detail().querySelector('[aria-label="间隔"]')!, "1");
  await choose(page, "按", "nth");
  await choose(page, "第几个", "-1");
  await choose(page, "星期几", "5");
  await page.click(page.button("保存", detail())!);
  expect(page.ops()[1]!.fields).toEqual({ scope: "all", rule: { unit: "month", every: 1, basis: "schedule", nth: { n: -1, weekday: 5 } } });
  // The new rule made a new occurrence: the detail goes on to it.
  expect(detail().querySelector('[role="checkbox"]')!.getAttribute("aria-checked")).toBe("false");
  expect(detail().textContent).toContain("周五 12/25");
  expect((detail().querySelector('select[aria-label="重复"]') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("每月最后一个周五");
});

it("stops being a repeat everywhere once 不重复 is picked", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [weekly("浇花")], { series: [{ id: "浇花", rule: monday }] });
  await page.click(page.line("浇花").querySelector("[data-todo-title]")!);
  await choose(page, "重复", "0");
  expect((page.find('[data-todo-detail] select[aria-label="重复"]') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("不重复");
  expect(page.line("浇花").textContent).not.toContain("每周一");
  await page.click(page.line("浇花").querySelector("[data-todo-when]")!);
  expect(items().map((each) => each.textContent)).toContain("先不定日期");
  expect(page.find('[role="menu"]')!.textContent).not.toContain("只改这次");
});

it("opens an old occurrence from the finished ones without leaving it", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [weekly("浇花"), { ...weekly("浇花"), id: "old", title: "上周浇花", state: "cancelled", closedAt: 1 }], { series: [{ id: "浇花", rule: monday }] });
  await page.click("已完成");
  await page.click(page.line("上周浇花").querySelector("[data-todo-title]")!);
  expect((page.find('[data-todo-detail] [aria-label="标题"]') as HTMLInputElement).value).toBe("上周浇花");
});

it("offers no day for a repeat that would reach the next one", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [weekly("浇花")], { series: [{ id: "浇花", rule: monday }] });
  await page.click(page.line("浇花").querySelector("[data-todo-when]")!);
  expect(items().map((each) => each.textContent)).not.toContain("下周一12/28");
  expect(items().map((each) => each.textContent)).toContain("周末周六 12/26");
  await item(page, "选日子");
  const box = page.find('[role="menu"] input') as HTMLInputElement;
  expect(box.max).toBe("2026-12-27");
  await page.type(box, "2026-12-28");
  expect(page.button("保存")!.disabled).toBe(true);
});

const rule = (unit: string, every: number, more: Record<string, unknown> = {}) => ({ unit, every, basis: "schedule", ...more }) as Parameters<typeof ruleText>[0];
it.each([
  [rule("day", 1), "每天", "Daily"],
  [rule("day", 2), "每 2 天", "Every 2 days"],
  [rule("week", 1, { weekdays: [1, 2, 3, 4, 5] }), "工作日", "Weekdays"],
  [rule("week", 1, { weekdays: [3] }), "每周三", "Every Wed"],
  [rule("week", 1, { weekdays: [1, 3, 5] }), "每周一、周三、周五", "Every Mon, Wed, Fri"],
  [rule("week", 2, { weekdays: [2, 4] }), "每 2 周的周二、周四", "Every 2 weeks on Tue, Thu"],
  [rule("month", 1, { day: 21 }), "每月 21 日", "Monthly on day 21"],
  [rule("month", 1, { day: "last" }), "每月最后一天", "Monthly on the last day"],
  [rule("month", 1, { nth: { n: -1, weekday: 5 } }), "每月最后一个周五", "Monthly on the last Fri"],
  [rule("month", 3, { day: 21 }), "每 3 个月的 21 日", "Every 3 months on day 21"],
  [rule("year", 1), "每年", "Yearly"],
  [rule("day", 2, { basis: "done" }), "做完后每 2 天", "Every 2 days after done"],
])("writes the rule %j out in full", async (value, zh, en) => {
  await loadLocale("zh");
  expect(ruleText(value)).toBe(zh);
  setLocale("en");
  expect(ruleText(value)).toBe(en);
});

const turn = (date: string, state: string, over: Record<string, unknown> = {}) =>
  row("浇花", { id: date, state, planDate: date, seriesId: "s", occurrenceDate: date, closedAt: state === "open" ? null : Date.parse(date), ...over });
const flowers = { series: [{ id: "s", rule: monday }] };

it("says the last time was missed and makes it up in one press", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [turn("2026-12-07", "missed"), turn("2026-12-14", "missed"), turn("2026-12-21", "open")], flowers);
  expect(page.line("浇花").textContent).toContain("上次 12/14 没做");
  expect(page.line("浇花").textContent).not.toContain("12/7");
  const makeUp = page.button("补记", page.line("浇花"))!;
  expect(makeUp.tabIndex).toBe(-1);
  await page.click(makeUp);
  expect(page.ops()).toMatchObject([{ kind: "done", target: { id: "2026-12-14" } }]);
  expect(page.line("浇花").textContent).not.toContain("没做");
  expect(page.button("撤销")).toBeTruthy();
});

it("does not speak of a missed time once a later one was done", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [turn("2026-12-07", "missed"), turn("2026-12-14", "done"), turn("2026-12-21", "open")], flowers);
  expect(page.line("浇花").textContent).not.toContain("没做");
});

it("offers to mark as not done an old turn that cannot be opened again", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [turn("2026-12-07", "done"), turn("2026-12-14", "done"), turn("2026-12-21", "open")], flowers);
  await page.click("已完成");
  const old = () => page.find('[data-todo-row="2026-12-07"]')!;
  await page.click(old().querySelector("[data-todo-more] button")!);
  expect(items().map((each) => each.textContent)).toContain("记为没做");
  await page.key(document.body, "Escape");
  page.replies.push({ status: "ignored" });
  await page.click(old().querySelector('[role="checkbox"]')!);
  expect(page.ops()[0]).toMatchObject({ kind: "reopen", target: { id: "2026-12-07" } });
  expect(old().querySelector('[role="alert"]')!.textContent).toContain("下一次已经做完，不能重开");
  expect(page.host.textContent).not.toContain("别处后来改过");
  await page.click(page.button("记为没做", old())!);
  expect(page.ops()[1]).toMatchObject({ kind: "unmark", target: { id: "2026-12-07" } });
  expect(page.find('[data-todo-row="2026-12-07"]')).toBeNull();

});

it("offers no such thing while the next one is still open", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [turn("2026-12-14", "done"), turn("2026-12-21", "open")], flowers);
  await page.click("已完成");
  await page.click(page.find('[data-todo-row="2026-12-14"] [data-todo-more] button')!);
  expect(items().map((each) => each.textContent)).not.toContain("记为没做");
});

it("offers to undo after from now on", async ({ onTestFinished }) => {
  const page = await openPage(onTestFinished, [weekly("周会")], { series: [{ id: "周会", rule: monday }] });
  await page.click(page.line("周会").querySelector("[data-todo-when]")!);
  await item(page, "明天");
  await page.click("以后都这样");
  expect(document.body.textContent).toContain("以后都这样了");
  await page.click("撤销");
  expect(page.requests[2]!.ops).toMatchObject([{ kind: "undo", fields: { batchId: page.requests[1]!.batchId } }]);
});
