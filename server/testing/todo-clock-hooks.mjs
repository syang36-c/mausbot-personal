// Loaded with --import in fixtures when OMB_TEST_TODO_CLOCK=1: writing a number of milliseconds to
// <data dir>/todo-clock-ms moves the clock the todo list reads by that much, and nothing else, and its timer looks again
// every quarter second, so a fixture need not sit until a ring is due. A process with no data dir loads it as a no-op.
import { registerHooks } from "node:module";
import { join } from "node:path";

const dataDir = process.env.OMB_DATA_DIR;
if (process.env.OMB_TEST_TODO_CLOCK === "1" && dataDir) {
  const marker = JSON.stringify(join(dataDir, "todo-clock-ms"));
  const seams = new Map([
    [new URL("../index.ts", import.meta.url).href, ["const todoNow = Date.now;",
      `const todoNow = () => { try { return Date.now() + (Number(process.getBuiltinModule("node:fs").readFileSync(${marker}, "utf8")) || 0); } catch { return Date.now(); } };`]],
    [new URL("../todo/schedule.ts", import.meta.url).href, ["      timer = startDueTimer({",
      "      setInterval(() => timer?.poke(), 250).unref();\n      timer = startDueTimer({"]],
  ]);
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      const seam = seams.get(url);
      if (!seam) return result;
      const [from, to] = seam;
      const source = String(result.source);
      if (source.split(from).length !== 2) throw new Error(`The todo clock seam changed: ${from}`);
      return { ...result, source: source.replace(from, to) };
    },
  });
}
