import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { processStart } from "../bot-box/box-probe.ts";

const child = spawn("sleep", ["60"], { stdio: "ignore" });
child.unref();
const children = readFileSync("/proc/thread-self/children", "utf8").match(/\d+/g) ?? [];
const results = children.map((id) => ({ id, ok: true, detail: processStart(Number(id)) }));
console.log(JSON.stringify({ results }));
