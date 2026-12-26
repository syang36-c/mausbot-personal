import { randomUUID } from "node:crypto";

const LOCAL = "local";
const RETRY_MS = [1_000, 2_000, 4_000];
const PRESENTING_POLL_MS = 15_000;
const OPERATING_MAX_MS = 2 * 60_000, LATE_MS = 2 * 60_000;
/** `MAX_OPS` of `POST /api/todos/ops`. */
const BATCH_OPS = 50;
const SAVING_AFTER_MS = 300, SLOW_AFTER_MS = 3_000, GIVE_UP_MS = 30_000;
/** What a button's action sends (1-model.md §13.2). */
export const COMMANDS = { done: ["done"], backfill: ["done"], snooze10: ["snooze", { minutes: 10 }], snooze60: ["snooze", { minutes: 60 }], tomorrow: ["tomorrow"], skip: ["skip"], close: ["close"] };

const soundKey = (source, alert) => `${source.key} ${source.epoch} ${alert.id} ${alert.attempt}`;
const chunks = (list) => Array.from({ length: Math.ceil(list.length / BATCH_OPS) }, (_, i) => list.slice(i * BATCH_OPS, (i + 1) * BATCH_OPS));
const target = (alert) => ({ id: alert.todoId, seriesId: alert.seriesId, occurrenceDate: alert.occurrenceDate, ringId: alert.id, attempt: alert.attempt });

/**
 * Everything ringing now, from this computer's server and any other source, on the reminder overlay: what sounds, what is
 * answered, and the retries of an answer (same opId each time; a source that restarts its `epoch` drops them).
 * `request(body)`: `POST /api/todos/ops` on this computer. `send(message)`: to its server. `banner` returns the shown one.
 */
export function createTodoAlertsPanel({
  overlay, request, beep, banner, toast, t, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  send = () => {}, idleMs = () => 0, open = () => {}, prefs, presenting, operating, holdBox = toast,
}) {
  const sources = new Map(), timers = new Set();
  const sounded = new Set(), reported = new Set(), gone = new Set(), noticed = new Set(), shownLeftovers = new Set();
  /** The banners up, by what they are for: one goes when that no longer rings. */
  const banners = new Map();
  let rows = [], locked = false, sound = true;
  /** Whether the count of what was missed long ago may be drawn, and whether it was. */
  let olderReleased = false, olderDrawn = false;
  /** While the person presents, or a bot works this computer: new rows are held back behind a small box. */
  let holding = null;

  const wait = (run, ms) => { const timer = setTimer(() => { timers.delete(timer); run(); }, ms); timers.add(timer); return timer; };
  const stop = (timer) => { timers.delete(timer); clearTimer(timer); };
  const lower = (key) => { banners.get(key)?.close(); banners.delete(key); };
  const raise = (key, note) => { lower(key); banners.set(key, banner(note)); };
  const olderCount = () => [...sources.values()].reduce((sum, source) => sum + source.older, 0);

  /** The person saw the count: it is not asked again until there are new ones. */
  function dismissOlder() {
    if (!olderDrawn) return;
    olderDrawn = false;
    for (const source of sources.values()) if (source.older) {
      Object.assign(source, { older: 0, olderDone: true });
      deliver(source, [op("older_seen")]);
    }
  }
  /** After the last row was dealt with, the count under it was too. */
  const settle = () => { if (!rows.some((row) => row.released)) dismissOlder(); };

  function letGo() {
    if (!holding) return;
    if (holding.boxed) holdBox.close();
    stop(holding.timer);
    holding = null;
    for (const row of rows) row.released = true;
    olderReleased = true;
    paint();
  }

  async function poll(hold) {
    const showing = presenting ? await presenting.check() : false;
    if (holding !== hold) return;
    // A bot could press "done" itself, but it does not keep the person waiting for long.
    const busy = !showing && operating && now() - hold.since < OPERATING_MAX_MS ? await operating() : false;
    if (holding !== hold) return;
    if (!showing && !busy) return letGo();
    hold.presenting = showing;
    if (!hold.boxed) holdBox.show(t("native.todo.locked"), { sticky: true, run: letGo });
    hold.boxed = true;
    hold.timer = wait(() => void poll(hold), PRESENTING_POLL_MS);
  }

  /** New rows reach the screen at once, unless something holds them back. */
  function release() {
    if (!olderCount()) olderReleased = false;
    if ((!presenting && !operating) || !(rows.some((row) => !row.released) || (olderCount() && !olderReleased))) {
      for (const row of rows) row.released = true;
      olderReleased = olderCount() > 0;
      if (holding) return letGo();
    } else if (!holding) void poll((holding = { since: now() }));
    paint();
  }

  function paint() {
    const visible = locked ? [] : rows.filter((row) => row.released);
    for (const row of visible) row.late ??= !row.alert.shownBefore && now() - row.alert.dueAt > LATE_MS;
    const asking = locked || visible.length ? null : [...sources.values()].find((source) => source.halted);
    const older = locked || asking || !(olderReleased || visible.length) ? 0 : olderCount(), hideContent = visible.some((row) => row.source.hideContent);
    olderDrawn = older > 0 && !hideContent;
    overlay.sync(visible.length || asking || older ? {
      rows: visible.map((row) => ({ ...row.alert, key: row.key, status: row.status, late: row.late })), hideContent, older, halted: asking?.halted,
      act, drawn, gaveUp: () => raise("gaveUp", { title: t("native.todo.locked"), body: "", open: () => open({}) }),
    } : null);
  }

  /** One command per op, sent until it is answered, the source restarts, or 30 seconds pass. */
  function deliver(source, ops, { batchId = randomUUID(), applied = () => {}, status = () => {} } = {}) {
    const epoch = source.epoch;
    let over = false, tries = 0, retry = null;
    const marks = [wait(() => status("saving"), SAVING_AFTER_MS), wait(() => status("slow"), SLOW_AFTER_MS), wait(() => end(() => status("failed")), GIVE_UP_MS)];
    const end = (then) => { over = true; marks.forEach(stop); stop(retry); then?.(); };
    const attempt = async () => {
      if (over) return;
      if (source.epoch !== epoch) return end();
      let results;
      try {
        ({ results } = await source.request({ batchId, sentAt: now(), ops }));
        if (!Array.isArray(results)) throw new Error("no results");
      } catch {
        if (!over) retry = wait(attempt, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
        return;
      }
      if (!over && source.epoch === epoch) end(() => applied(results, batchId));
    };
    void attempt();
  }

  const post = (source, ops) => { for (const batch of chunks(ops)) deliver(source, batch); };

  const op = (kind, extra) => ({ opId: randomUUID(), at: now(), kind, ...extra });

  function drawn(keys) {
    const bySource = new Map();
    for (const row of rows) if (keys.includes(row.key) && !row.alert.leftover) report(row.source, row.alert, bySource);
    for (const [source, ops] of bySource) post(source, ops);
  }
  function report(source, alert, bySource) {
    if (alert.shownBefore || reported.has(soundKey(source, alert))) return;
    reported.add(soundKey(source, alert));
    bySource.set(source, [...(bySource.get(source) ?? []), op("shown", { target: target(alert), fields: { on: "desktop" } })]);
  }

  const remove = (row) => { gone.add(soundKey(row.source, row.alert)); rows = rows.filter((other) => other !== row); };

  function said(action, row) {
    const { title, buttons } = row.alert;
    if (action === "done" || action === "backfill") return t("native.todo.done", { title });
    if (action === "snooze10" || action === "snooze60") {
      const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: row.source.zone }).format(now() + COMMANDS[action][1].minutes * 60_000);
      return t("native.todo.snoozed", { time });
    }
    if (action === "tomorrow") return t("native.todo.tomorrow", { label: buttons.find((button) => button.action === action).label });
    if (action === "skip") return t("native.todo.skipped", { title });
    return null;
  }

  /** One batch per source, so one undo takes it all back; more than a batch holds have no undo. */
  function answer(list, action) {
    const [kind, fields] = COMMANDS[action];
    // A leftover popup is no todo: its answer stays on this computer.
    const leftovers = list.filter((row) => row.alert.leftover);
    for (const row of leftovers) { remove(row); row.alert.answered(); }
    if (leftovers.length) { list = list.filter((row) => !row.alert.leftover); settle(); paint(); }
    for (const [source, all] of Map.groupBy(list, (row) => row.source)) for (const mine of chunks(all)) {
      const sent = mine.map((row) => ({ row, attempt: row.alert.attempt, key: soundKey(source, row.alert), op: op(kind, { target: target(row.alert), ...(fields ? { fields } : {}) }) }));
      // A row that has rung again since is a new question: the old answer's news is not about it.
      const current = () => sent.filter(({ row, attempt }) => row.alert.attempt === attempt);
      const run = () => {
        deliver(source, sent.map((one) => one.op), {
          status: (status) => { for (const { row } of current()) row.status = status; paint(); },
          applied: (results, batchId) => {
            const done = current().filter((one) => results[sent.indexOf(one)]?.status !== "rejected");
            for (const { row } of current()) if (!done.some((one) => one.row === row)) row.status = "rejected";
            const text = done.length ? said(action, done[0].row) : null;
            for (const { row } of done) remove(row);
            settle();
            paint();
            if (text && results.some((result) => result.status === "applied")) toast.show(text, all.length > BATCH_OPS ? {} : { action: t("native.todo.undo"), run: () => undo(source, batchId, done.map((one) => one.key)) });
          },
        });
        for (const { row } of current()) row.job = true;
      };
      for (const { row } of sent) row.retry = () => { for (const one of current()) one.row.status = undefined; run(); paint(); };
      run();
    }
  }

  function undo(source, batchId, keys) {
    for (const key of keys) gone.delete(key);
    deliver(source, [op("undo", { fields: { batchId } })], {
      status: (status) => { if (status === "failed") toast.show(t("native.todo.unsaved")); },
      applied: (results) => { if (results[0]?.status === "rejected") toast.show(t("native.todo.unsaved")); },
    });
  }

  function answerRestore(enable) {
    const source = [...sources.values()].find((other) => other.halted);
    if (!source) return;
    prefs.setTodoHaltedEpoch(source.epoch);
    source.halted = undefined;
    if (enable) deliver(source, [op("alerts_enable")]);
    paint();
  }

  /** The same answer for every row that can take it; one already on its way is just taken down. */
  function answerAll(action) {
    for (const row of rows.filter((other) => other.released && other.status)) act("dismiss", row.key);
    answer(rows.filter((row) => row.released && !row.job && row.alert.buttons.some((button) => button.action === action)), action);
  }

  function act(action, key) {
    if (action === "enable" || action === "later") return answerRestore(action === "enable");
    if (action === "all-close") {
      if (rows.some((row) => row.released)) return answerAll("close");
      dismissOlder();
      return paint();
    }
    if (action === "all-snooze") return answerAll("snooze10");
    // The list opens behind the popup, which gives way unanswered.
    if (action === "todos") {
      for (const row of rows.filter((each) => each.released)) remove(row);
      dismissOlder();
      paint();
      return open({});
    }
    const row = rows.find((other) => other.key === key);
    if (!row) return;
    if (action === "dismiss") { remove(row); settle(); return paint(); }
    if (action === "retry") return row.retry?.();
    if (row.job) return;
    if (action === "open") { answer([row], "close"); return open(row.alert.open, row.source.key); }
    answer([row], action);
  }

  function frame(data, { key, request: ask }) {
    let source = sources.get(key);
    if (!source) sources.set(key, (source = { key }));
    if (source.epoch === data.epoch && data.seq < source.seq) return;
    if (source.epoch !== undefined && source.epoch !== data.epoch) {
      rows = rows.filter((row) => row.source !== source);
      source.olderDone = false;
    }
    if (!data.older) source.olderDone = false;
    const older = source.olderDone ? 0 : data.older, missed = older > 0 && !source.older;
    Object.assign(source, { epoch: data.epoch, seq: data.seq, request: ask, hideContent: data.hideContent, zone: data.zone, older, halted: undefined });
    if (data.halted && prefs.todoHaltedEpoch() !== data.epoch) {
      if (data.halted.count) source.halted = data.halted;
      else {
        prefs.setTodoHaltedEpoch(data.epoch);
        deliver(source, [op("alerts_enable")]);
      }
    }

    const incoming = new Map(data.alerts.filter((alert) => alert.loud !== "banner" && !gone.has(soundKey(source, alert))).map((alert) => [`${key} ${alert.id}`, alert]));
    rows = rows.filter((row) => row.source !== source || incoming.has(row.key));
    for (const row of rows) {
      const alert = incoming.get(row.key);
      if (row.source !== source) continue;
      if (alert.attempt !== row.alert.attempt) Object.assign(row, { job: false, status: undefined, late: undefined });
      row.alert = alert;
      incoming.delete(row.key);
    }
    const added = [...incoming].sort(([, a], [, b]) => a.dueAt - b.dueAt).map(([rowKey, alert]) => ({ key: rowKey, source, alert }));
    rows.push(...added);

    let ring = missed;
    const bannered = [], secret = locked || data.hideContent;
    const still = new Set(data.alerts.map((alert) => soundKey(source, alert)));
    for (const up of banners.keys()) if (up.startsWith(`${key} `) && !still.has(up)) lower(up);
    for (const alert of data.alerts) {
      if (sounded.has(soundKey(source, alert))) continue;
      sounded.add(soundKey(source, alert));
      if (!alert.shownBefore) ring = true;
      if (alert.loud !== "banner") continue;
      raise(soundKey(source, alert), { title: secret ? t("native.todo.locked") : alert.title, body: "", open: () => open(alert.open, key) });
      bannered.push(alert);
    }
    for (const notice of data.notices) {
      const once = `${key} ${data.epoch} ${notice.key}`;
      if (noticed.has(once)) continue;
      noticed.add(once);
      ring = true;
      raise(`notice ${once}`, { title: secret ? t("native.todo.locked") : notice.text, body: secret ? "" : notice.text, open: () => open({ messageId: notice.messageId }, key) });
    }
    if (locked && (added.length || missed)) raise("locked", { title: t("native.todo.locked"), body: "", open: () => open({}) });
    const tell = () => {
      const bySource = new Map();
      for (const alert of bannered) report(source, alert, bySource);
      for (const [of, ops] of bySource) post(of, ops);
    };
    // A banner nobody saw is not "shown": the phone still has to ring.
    if (bannered.length && !locked) {
      if (presenting) void presenting.check().then((showing) => showing || locked || tell());
      else tell();
    }
    if (ring && sound) beep();
    release();
  }

  const state = (busy = false) => send({ type: "todo.desktop", ready: true, locked, idleMs: idleMs(), presenting: busy });

  return {
    /** True when the message was a todo one. */
    receive(message, from = { key: LOCAL, request }) {
      if (message?.type === "todo.desktop.ask") {
        if (presenting) void presenting.check().then(state);
        else state();
        return true;
      }
      if (message?.type !== "todo.alerts") return false;
      frame(message.data, from);
      return true;
    },
    /** Old reminder popups of another server: "got it" or "open chat", nothing else. `key`: the place, for `open`. */
    leftovers(list) {
      for (const { id, title, body, target: chat, key, answered } of list) {
        const rowKey = `leftover ${key} ${id}`;
        if (shownLeftovers.has(rowKey)) continue;
        shownLeftovers.add(rowKey);
        const alert = { id, title: body || title, step: title, when: "", leftover: true, missed: false, open: chat, buttons: [{ action: "close", label: t("native.reminder.gotIt") }], answered };
        rows.push({ key: rowKey, source: { key, older: 0 }, alert });
      }
      if (list.length) release();
    },
    /** The page's "notification sounds" switch. */
    sounds(on) { sound = on; },
    /** `locked`, when it changed; also called after a wake, to say where this desktop stands. */
    desktop(next = {}) {
      if (typeof next.locked === "boolean") locked = next.locked;
      if (!locked) lower("locked");
      state(Boolean(holding?.presenting));
      paint();
    },
    /** A source that went away: its rows go, and nothing more is sent to it. */
    drop(key) {
      const source = sources.get(key);
      if (!source) return;
      source.epoch = undefined;
      sources.delete(key);
      for (const up of banners.keys()) if (up.startsWith(`${key} `)) lower(up);
      rows = rows.filter((row) => row.source !== source);
      release();
    },
    close() {
      for (const timer of timers) clearTimer(timer);
      timers.clear();
      if (holding?.boxed) holdBox.close();
      holding = null;
      rows = [];
      overlay.sync(null);
    },
  };
}
