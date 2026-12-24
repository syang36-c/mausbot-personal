// A child process for server/todo/schedule.test.ts: runs the todo scheduler on OMB_DATA_DIR at the instant given, and
// kills itself (SIGKILL) where it would send, after the ringing row is committed.
const { Store } = await import("../store.ts");
const { createTodos } = await import("../todo/apply.ts");
const { createTodoSchedule } = await import("../todo/schedule.ts");

const now = () => Number(process.argv[2]);
const todos = createTodos({ store: new Store(() => ({ instanceId: "claude", model: "claude-sonnet-5" })), now, newId: () => crypto.randomUUID(), changed: () => {} });
createTodoSchedule({ todos, now, zone: () => "America/Los_Angeles", onChange: () => { process.kill(process.pid, "SIGKILL"); for (;;) {} }, log: console.log }).start();
console.log("not killed");
