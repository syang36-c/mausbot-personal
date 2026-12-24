// @vitest-environment happy-dom
import { act } from "react";
import { expect, it } from "vitest";

import { openPage, row } from "./todo-test";

const step = (title: string, sort: number) => row(title, { parentId: "写论文", sort });
const steps = () => [step("列提纲", 10), step("写方法", 20), step("画图", 30), step("通读", 40)];

async function openPaper(onTestFinished: Parameters<typeof openPage>[0], over: Record<string, unknown> = {}) {
  const page = await openPage(onTestFinished, [row("写论文", { planDate: "2026-12-21", ...over }), ...steps()]);
  await page.click(page.line("写论文").querySelector("[data-todo-title]")!);
  const detail = () => page.find("[data-todo-detail]")!;
  const title = (name: string) => detail().querySelector<HTMLInputElement>(`[aria-label="步骤标题：${name}"]`)!;
  return { page, detail, title };
}
const drag = async (element: Element, type: string) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientY: -1, dataTransfer: { setData() {}, effectAllowed: "" } });
  await act(async () => { element.dispatchEvent(event); });
};

it("renames a step on blur and moves it by keyboard or by dragging", async ({ onTestFinished }) => {
  const { page, title } = await openPaper(onTestFinished);
  await page.type(title("画图"), "画图 2");
  await page.blur(title("画图"));
  expect(page.ops()[0]).toMatchObject({ kind: "set", target: { id: "画图" }, fields: { title: "画图 2" } });
  await page.elsewhere("画图", { title: "画图" });

  await act(async () => title("画图").focus());
  await page.key(title("画图"), "ArrowUp", { altKey: true });
  await page.key(title("画图"), "ArrowUp", { altKey: true });
  expect(document.activeElement).toBe(title("画图"));
  expect(page.ops().at(-1)).toMatchObject({ kind: "set", target: { id: "画图" } });
  expect(page.ops().at(-1)!.fields.sort).toBeLessThan(10);
  expect(page.host.textContent).toContain("画图，第 1 位，共 4 件");

  const item = (name: string) => title(name).closest("li")!;
  await drag(item("通读").querySelector("[draggable]")!, "dragstart");
  await drag(item("画图"), "dragover");
  await drag(item("画图"), "drop");
  await page.wait();
  expect(page.ops().at(-1)).toMatchObject({ kind: "set", target: { id: "通读" } });
  expect(page.ops().at(-1)!.fields.sort).toBeLessThan(page.ops().at(-2)!.fields.sort);
});

it("gives a step a day and a clock, and deletes it with an undo", async ({ onTestFinished }) => {
  const { page, detail } = await openPaper(onTestFinished);
  const when = () => detail().querySelector('[aria-label^="改期 画图"]')!;
  const sheet = async (label: string, value: string) => {
    await page.click(when());
    await page.click([...document.querySelectorAll('[role="menuitem"]')].find((each) => each.textContent?.startsWith(label))!);
    await page.type(document.querySelector('[role="menu"] input')!, value);
    await page.click("保存");
  };
  await sheet("选日子", "2026-12-24");
  await sheet("提醒", "15:00");
  expect(page.ops().at(-1)).toMatchObject({ kind: "set", target: { id: "画图" }, fields: { planDate: "2026-12-24", planTime: "15:00" } });
  await page.click(detail().querySelector('[aria-label="更多：画图"]')!);
  await page.click([...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find((each) => each.textContent === "删除")!);
  expect(page.ops().at(-1)).toMatchObject({ kind: "delete", target: { id: "画图" } });
  expect(page.button("撤销")).toBeTruthy();
});

it("writes dates and clocks out until they are pressed", async ({ onTestFinished }) => {
  const { detail } = await openPaper(onTestFinished, { dueDate: "2026-12-26", planTime: "20:00" });
  expect(detail().querySelector('input[type="date"],input[type="time"]')).toBeNull();
  expect(detail().textContent).toContain("周六 12/26");
  expect(detail().textContent).toContain("20:00");
});
