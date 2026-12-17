import fs from "node:fs";
import path from "node:path";

export const ALWAYS_ON_FILE = "always-on-home.json";
/** Electron's powerSaveBlocker type that keeps the system from idle sleep and lets the display turn off. */
export const ALWAYS_ON_BLOCKER = "prevent-app-suspension";
export const ALWAYS_ON_LOOK_MS = 60_000;
const UPDATES = new Set(["by-itself", "restart", "package", "none"]);

export function parseAlwaysOn(value) {
  return { v: 1, on: value?.v === 1 && value.on === true };
}

export function createAlwaysOnHome({ file, blocker, isOnBattery, updates = () => "none", platform = process.platform, log = () => {}, lookMs = ALWAYS_ON_LOOK_MS }) {
  let saved = read();
  let blockerId = null;
  let timer = null;
  let monitor = null;

  function read() {
    try { return parseAlwaysOn(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { return parseAlwaysOn(null); }
  }
  function write(next) {
    saved = next;
    const temporary = `${file}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(temporary, JSON.stringify(next));
      fs.renameSync(temporary, file);
    } catch {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }
  const battery = () => { try { return isOnBattery() === true; } catch { return false; } };
  const holding = () => blockerId !== null && blocker.isStarted(blockerId);

  function look() {
    const hold = saved.on && !battery();
    if (hold && !holding()) {
      blockerId = blocker.start(ALWAYS_ON_BLOCKER);
      log("always-on home: requested an awake hold while on power");
    } else if (!hold && blockerId !== null) {
      if (holding()) blocker.stop(blockerId);
      blockerId = null;
      log(`always-on home: released the awake hold (${saved.on ? "on battery" : "off"})`);
    }
  }

  function state() {
    const kind = updates();
    return {
      on: saved.on,
      platform,
      awake: holding() ? "holding" : saved.on && battery() ? "battery" : "off",
      updates: UPDATES.has(kind) ? kind : "none",
    };
  }

  return {
    state,
    look,
    on: () => saved.on,
    set(on) {
      const want = on === true;
      if (want !== saved.on) write({ v: 1, on: want });
      look();
      return state();
    },
    /** `powerMonitor`: plugging in or unplugging changes the hold at once, not at the next look. */
    start(powerMonitor = null) {
      look();
      if (timer) return;
      monitor = powerMonitor;
      for (const event of ["on-ac", "on-battery"]) { try { monitor?.on(event, look); } catch {} }
      timer = setInterval(look, lookMs);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      for (const event of ["on-ac", "on-battery"]) monitor?.removeListener?.(event, look);
      monitor = null;
      if (holding()) blocker.stop(blockerId);
      blockerId = null;
    },
    holding,
  };
}

export function installAlwaysOnHome({ ipcMain, guard, otherHolds, ...options }) {
  const home = createAlwaysOnHome(options);
  ipcMain.handle("always-on-home:state", guard("always-on-home:state", () => ({ ...home.state(), ...otherHolds() })));
  ipcMain.handle("always-on-home:set", guard("always-on-home:set", (_event, on) => ({ ...home.set(on === true), ...otherHolds() })));
  return home;
}
