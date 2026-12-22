import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { createPresenting } from "./presenting.mjs";
import { createTodoAlertsPanel } from "./todo-alerts.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const said = (state, slideshow = false) => async () => `${JSON.stringify({ state, slideshow })}\r\n`;

test("presentation settings or a visible slide show count as presenting, nothing else", async () => {
  for (const [run, expected] of [[said(4), true], [said(5, true), true], [said(2), false], [said(3), false], [said(5), false], [async () => { throw new Error("no powershell"); }, false]]) {
    assert.equal(await createPresenting({ run, platform: "win32" }).check(), expected);
  }
  assert.equal(await createPresenting({ run: said(4), platform: "darwin" }).check(), false);
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let answer = null;
    createPresenting({ run: () => new Promise(() => {}), platform: "win32" }).check().then((value) => { answer = value; });
    mock.timers.tick(1501);
    await tick();
    assert.equal(answer, false);
  } finally { mock.timers.reset(); }
});

function world() {
  const at = { now: 0, busy: true, checks: 0 }, timers = new Set(), drawn = [], sent = [], beeps = [], toast = { up: null };
  let view = null;
  const panel = createTodoAlertsPanel({
    overlay: { sync: (next) => { view = next; if (next) drawn.push(next); } }, t: (key) => key, now: () => at.now,
    setTimer: (run, ms) => { const timer = { run, due: at.now + ms }; timers.add(timer); return timer; }, clearTimer: (timer) => timers.delete(timer),
    beep: () => beeps.push(at.now), banner: () => ({}), prefs: { todoHaltedEpoch: () => null, setTodoHaltedEpoch() {} },
    toast: { show: (text, options) => { toast.up = { text, ...options }; }, close: () => { toast.up = null; } },
    presenting: { check: async () => { at.checks++; return at.busy; } },
    request: async (body) => { sent.push(...body.ops); return { results: body.ops.map(() => ({ status: "applied" })) }; },
  });
  const advance = async (ms) => {
    const end = at.now + ms;
    for (;;) {
      await tick();
      const next = [...timers].filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      timers.delete(next);
      at.now = next.due;
      next.run();
    }
    at.now = end;
    await tick();
  };
  const ring = () => panel.receive({ type: "todo.alerts", data: { epoch: "e", seq: 1, hideContent: false, older: 0, notices: [], alerts: [{ id: "r1", attempt: 1, todoId: "t1", title: "给妈妈打电话", dueAt: 0, when: "15:00", loud: "full", shownBefore: false, buttons: [], open: { todoId: "t1" } }] } });
  const popup = () => { view?.drawn(view.rows.map((row) => row.key)); return view; };
  return { panel, at, advance, ring, popup, drawn, sent, beeps, toast };
}

test("while presenting it sounds once into a small box, and pops up silently when that ends", async () => {
  const w = world();
  w.ring();
  await tick();
  assert.equal(w.beeps.length, 1);
  assert.deepEqual([w.toast.up.text, w.toast.up.sticky, w.drawn.length, w.sent.length], ["native.todo.locked", true, 0, 0]);
  w.at.busy = false;
  await w.advance(14_999);
  assert.equal(w.drawn.length, 0);
  await w.advance(1);
  assert.equal(w.popup().rows[0].title, "给妈妈打电话");
  await tick();
  assert.deepEqual([w.beeps.length, w.toast.up, w.sent.map((op) => op.kind)], [1, null, ["shown"]]);
});

test("past half an hour the box stays and is still checked; a press pops it up at once", async () => {
  const w = world();
  w.ring();
  await w.advance(31 * 60_000);
  const checks = w.at.checks;
  assert.ok(w.toast.up);
  await w.advance(15_000);
  assert.equal(w.at.checks, checks + 1);
  await w.advance(9 * 60_000 - 15_000);
  w.at.busy = false;
  await w.advance(15_000);
  assert.deepEqual([w.popup().rows.length, w.beeps.length, w.toast.up], [1, 1, null]);

  const pressed = world();
  pressed.ring();
  await tick();
  pressed.toast.up.run();
  assert.equal(pressed.popup().rows.length, 1);
  const after = pressed.at.checks;
  await pressed.advance(60_000);
  assert.equal(pressed.at.checks, after);
});
