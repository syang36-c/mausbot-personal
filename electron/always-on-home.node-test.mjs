import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { ALWAYS_ON_BLOCKER, createAlwaysOnHome, installAlwaysOnHome, parseAlwaysOn } from "./always-on-home.mjs";

function fixture(t, { battery = false, updates = "by-itself", platform = "darwin" } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "omb-always-on-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const world = { battery, held: new Set(), started: [], nextId: 1 };
  const blocker = {
    start: (type) => { const id = world.nextId++; world.started.push(type); world.held.add(id); return id; },
    stop: (id) => { world.held.delete(id); },
    isStarted: (id) => world.held.has(id),
  };
  const file = path.join(dir, "always-on-home.json");
  const make = () => createAlwaysOnHome({ file, blocker, isOnBattery: () => world.battery, updates: () => updates, platform, lookMs: 3_600_000 });
  return { world, file, make, home: make() };
}

test("the saved switch reads only its own shape; anything else is off", () => {
  assert.deepEqual(parseAlwaysOn(null), { v: 1, on: false });
  assert.deepEqual(parseAlwaysOn({ v: 2, on: true }), { v: 1, on: false });
  assert.deepEqual(parseAlwaysOn({ v: 1, on: "yes" }), { v: 1, on: false });
  assert.deepEqual(parseAlwaysOn({ v: 1, on: true }), { v: 1, on: true });
});

test("always-on home never enables login and holds the computer awake on power, and says how updates arrive", (t) => {
  const f = fixture(t);
  assert.deepEqual(f.home.state(), { on: false, platform: "darwin", awake: "off", updates: "by-itself" });
  const state = f.home.set(true);
  assert.deepEqual(state, { on: true, platform: "darwin", awake: "holding", updates: "by-itself" });
  assert.deepEqual(f.world.started, [ALWAYS_ON_BLOCKER]);
  assert.equal(f.home.holding(), true);
  assert.equal(f.home.on(), true);
  assert.deepEqual(JSON.parse(readFileSync(f.file, "utf8")), { v: 1, on: true });
  f.home.set(true);
  assert.equal(f.world.started.length, 1, "asking again holds nothing twice");
  f.home.stop();
});

test("on battery the hold lets go, and comes back once the computer is plugged in", (t) => {
  const f = fixture(t);
  f.home.set(true);
  f.world.battery = true;
  f.home.look();
  assert.equal(f.home.holding(), false);
  assert.equal(f.home.state().awake, "battery");
  f.world.battery = false;
  f.home.look();
  assert.equal(f.home.holding(), true);
  f.home.stop();
  assert.equal(f.world.held.size, 0, "stop releases the hold");
});

test("always-on home retries a stale hold and stops responding to power events on stop", (t) => {
  const { home, world } = fixture(t);
  const monitor = new EventEmitter();
  home.set(true);
  home.start(monitor);
  world.held.clear();
  assert.equal(home.holding(), false);
  assert.equal(home.state().awake, "off");
  home.look();
  assert.deepEqual([...world.held], [2]);
  home.stop();
  monitor.emit("on-ac");
  assert.equal(world.held.size, 0);
  assert.equal(world.started.length, 2);
});

test("the switch survives a restart, and a fresh launch holds the computer awake again", (t) => {
  const f = fixture(t);
  f.home.set(true);
  f.home.stop();
  const again = f.make();
  assert.equal(again.on(), true);
  again.start();
  assert.equal(again.holding(), true);
  again.set(false);
  assert.equal(again.holding(), false);
  again.stop();
});

test("a damaged file reads as off", (t) => {
  const f = fixture(t);
  writeFileSync(f.file, "{not json");
  assert.equal(f.make().on(), false);
});

test("an updater that names no way reads as none", (t) => {
  const f = fixture(t, { updates: "sideways", platform: "linux" });
  assert.deepEqual(f.home.state(), { on: false, platform: "linux", awake: "off", updates: "none" });
});

test("Settings' channels go through main's guard, and set takes only true as on", async (t) => {
  const f = fixture(t);
  const handlers = new Map(), guarded = [];
  const home = installAlwaysOnHome({ ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) }, guard: (channel, handler) => { guarded.push(channel); return handler; },
    otherHolds: () => ({ remoteHolding: true, routineHolding: false }), file: f.file,
    blocker: { start: () => 1, stop: () => {}, isStarted: () => false }, isOnBattery: () => false });
  assert.deepEqual(guarded, ["always-on-home:state", "always-on-home:set"]);
  assert.equal((await handlers.get("always-on-home:set")({}, "true")).on, false, "a string is not a yes");
  assert.equal((await handlers.get("always-on-home:set")({}, true)).on, true);
  const state = await handlers.get("always-on-home:state")({});
  assert.equal(state.on, true);
  assert.equal(state.remoteHolding, true);
  assert.equal(state.routineHolding, false);
  assert.equal((await handlers.get("always-on-home:set")({}, false)).remoteHolding, true);
  home.stop();
});
