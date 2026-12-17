import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { removeWindowsLoginItems } from "./open-at-login.mjs";

test("Windows clears both app login items, including disabled entries, without touching other commands", () => {
  const hidden = ["--omb-hidden"];
  const launchItems = [
    { name: "electron.app.OpenMausBot", scope: "user", args: hidden },
    { name: "OpenMausBot at login", scope: "user", args: [], enabled: false },
    { name: "Other shortcut", scope: "user", args: ["--other"] },
    { name: "Machine", scope: "machine", args: hidden },
  ];
  const writes = [];
  removeWindowsLoginItems({ getLoginItemSettings: () => ({ launchItems }), setLoginItemSettings: item => writes.push(item) });
  assert.deepEqual(writes, [
    { name: "electron.app.OpenMausBot", openAtLogin: false, args: hidden },
    { name: "OpenMausBot at login", openAtLogin: false, args: [] },
  ]);
  const main = readFileSync(new URL("./main.mjs", import.meta.url), "utf8");
  assert.match(main, /removeWindowsLoginItems\(app\)/);
  assert.doesNotMatch(main, /loginItem|openAtLogin|installOpenAtLogin/);
});
