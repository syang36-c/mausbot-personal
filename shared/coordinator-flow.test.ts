import { expect, it } from "vitest";
import { choiceOf, coordinatorOverview, type EndedWorker, type FlowItem, type OverviewFacts } from "./coordinator-overview.ts";
import type { ExternalAgentRecord } from "./external-agents.ts";

const at = (minute: number) => Date.UTC(2026, 11, 27, 3, minute);
const agent = (id: string, more: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle", space: "wsl/sp1", terminalId: `wsl/${id}`,
  updatedAt: new Date(at(0)).toISOString(), canSend: true, canKeys: true, canInterrupt: true, ...more,
});
const worker = (id: string, title: string, tickets: string[], more: Partial<ExternalAgentRecord> = {}) => agent(id, { parent: "lead", title, named: true, attention: "working", turn: 1, tickets, ...more });
type Run = FlowItem["runs"][number];
const run = (n: number, role: Run["role"], engine: Run["engine"] = "claude", state: Run["state"] = "running"): Run => ({ n, role, engine, terminal: `t${n}`, state, at: at(n) });
const item = (id: string, title: string, state: FlowItem["state"], more: Partial<FlowItem> = {}): FlowItem => ({
  id, title, kind: "normal", state, goal: "", dirs: ["src/"], keep: "", accept: "", textOnly: false, skills: [], docs: [], writer: "claude", round: 0, cap: 2,
  runs: [run(1, "write")], reviews: [], history: [{ at: at(1), state }], createdAt: at(1), updatedAt: at(20), ...more,
});
const ended = (id: string, name: string, tickets: string[], more: Partial<EndedWorker> = {}): EndedWorker => ({ id, name, cause: "ended", at: at(24), resumable: true, tickets, ...more });
const overview = (items: FlowItem[], terminals: ExternalAgentRecord[] = [], { list, ...more }: Partial<Omit<OverviewFacts, "list">> & { list?: string[] } = {}) => coordinatorOverview({
  coordinator: agent("lead", { coordinator: true }), terminals, lost: [], items, now: at(30), ...(list ? { list: { text: list.join("\n"), writtenAt: at(14) } } : {}), ...more,
});
const shown = (...args: Parameters<typeof overview>) => overview(...args).rows.map(({ state, trouble, step, name, worker: on }) => `${state}${trouble ? `!${trouble}` : ""} ${step} ${name}${on ? ` @${on}` : ""}`);

it("follows a job from step to step by its record, under one row whoever has it", () => {
  const writer = worker("t1", "换图标", ["W1.1"]), wrote = run(1, "write", "claude", "reported"), reviewed = run(2, "review", "agy", "reported");
  const read = (job: FlowItem, ...terminals: ExternalAgentRecord[]) => shown([job], terminals);
  expect(read(item("W1", "换图标", "writing"), writer)).toEqual(["doing do 换图标 @t1"]);
  const rested = { ...writer, attention: "done" as const }, reviewer = worker("t2", "评审：换图标", ["W1.2"], { helps: "t1", program: "antigravity" });
  expect(read(item("W1", "换图标", "reviewing", { runs: [wrote, run(2, "review", "agy")] }), rested, reviewer)).toEqual(["doing review 换图标 @t2"]);
  expect(read(item("W1", "换图标", "reviewing", { runs: [wrote, run(2, "review", "agy")] }), reviewer), "its writer's terminal is closed").toEqual(["doing review 换图标 @t2"]);
  expect(read(item("W1", "换图标", "to_review", { runs: [wrote] }), rested)).toEqual(["review review 换图标 @t1"]);
  expect(read(item("W1", "换图标", "to_install", { runs: [wrote, reviewed] }), rested, { ...reviewer, attention: "done" })).toEqual(["install install 换图标 @t2"]);
  expect(read(item("W1", "换图标", "installing", { runs: [wrote, reviewed, run(3, "install")] }), rested, worker("t3", "安装 W1", ["W1.3"]))).toEqual(["doing install 换图标 @t3"]);
  expect(read(item("W1", "换图标", "done", { runs: [wrote, reviewed, run(3, "install", "claude", "reported")], history: [{ at: at(9), state: "done" }] }), rested)).toEqual(["done done 换图标"]);
  expect(read(item("W1", "换图标", "cancelled"), rested), "what is left of a job that was called off is no task").toEqual(["other undefined 换图标 @t1"]);
});

it("says at which step a job stopped and over what, and that one waits for a quota", () => {
  const history = [{ at: at(1), state: "writing" }, { at: at(5), state: "to_review" }, { at: at(5), state: "reviewing" }, { at: at(7), state: "stopped", note: "要动 docs/" }];
  const [row] = overview([item("W1", "换图标", "stopped", { why: "要动 docs/", history })]).rows;
  expect(row).toEqual({ key: "item:W1", item: "W1", name: "换图标", state: "stopped", trouble: "held", step: "review", note: "要动 docs/" });
  expect(shown([item("W1", "换图标", "to_review", { why: "额度都用完了", waiting: "quota" })])).toEqual(["stopped!held review 换图标"]);
});

it("offers to resume a job whose worker ended, though the flow has not noticed, and leaves it out once it was put away", () => {
  const lost = [ended("t1", "换图标", ["W1.1"])], job = item("W1", "换图标", "writing");
  expect(overview([job], [], { lost }).rows).toEqual([{ key: "item:W1", item: "W1", name: "换图标", state: "stopped", trouble: "ended", step: "do", gone: ["t1"], resumable: ["t1"] }]);
  expect(shown([job], [worker("n1", "换图标", ["W1.1"])], { lost }), "its conversation was opened again").toEqual(["doing do 换图标 @n1"]);
  expect(shown([job], [], { away: new Set(["W1.1"]) })).toEqual([]);
  expect(shown([job], [worker("n1", "换图标", ["W1.1"])], { away: new Set(["W1.1"]) })).toEqual(["doing do 换图标 @n1"]);
  const moved = item("W1", "换图标", "reviewing", { runs: [run(1, "write", "claude", "reported"), run(2, "review", "agy")] });
  expect(shown([moved], [worker("t2", "评审：换图标", ["W1.2"])], { lost }), "a step that is over needs nobody").toEqual(["doing review 换图标 @t2"]);
});

it("brings a worker of the flow that asks something to the person, once, and at its job", () => {
  const jobs = ["W1", "W2"].map((id) => item(id, `活 ${id}`, "installing", { runs: [run(1, "install")] }));
  expect(shown(jobs, [worker("t1", "安装 W1,W2", ["W1.1", "W2.1"], { attention: "blocked" })])).toEqual(["decide install 活 W1 @t1", "doing install 活 W2 @t1"]);
});

it("takes only the terminals of its own space for a job, and any for ordinary when the jobs are not known", () => {
  const elsewhere = worker("t9", "别处的", ["W1.1"], { space: "wsl/sp2" });
  expect(shown([item("W1", "换图标", "writing")], [elsewhere])).toEqual(["doing do 别处的 @t9", "doing do 换图标"]);
  expect(coordinatorOverview({ coordinator: agent("lead", { coordinator: true }), terminals: [worker("t1", "换图标", ["W1.1"])], lost: [], now: at(30) })).toMatchObject({ rows: [{ state: "doing", step: "do", name: "换图标" }] });
});

it("does not show a job twice for what the list says of it, unless the list asks for it again since", () => {
  const list = ["- [排队] 换图标", "- [等你定] 换图标", "- [已完成 12-27] 改标题", "- [排队] 改标题", "- [待安装] 别的"];
  const finished = (minute: number) => item("W2", "改标题", "done", { history: [{ at: at(minute), state: "done" }], updatedAt: at(minute) });
  expect(shown([item("W1", "换图标", "writing"), finished(20)], [], { list })).toEqual(["decide ask 换图标", "doing do 换图标", "install install 别的", "done done 改标题"]);
  expect(shown([finished(10)], [], { list: ["- [排队] 改标题", "- [已完成 12-27] 改标题"] }), "queued after it was done").toEqual(["queued do 改标题", "done done 改标题"]);
  expect(shown([finished(10)], [], { list: ["- [正在做] 改标题"] }), "a line the coordinator has not brought up to date").toEqual(["done done 改标题"]);
});

it("counts a finished job as new until the person has looked", () => {
  const noon = Date.UTC(2026, 11, 27, 12), done = item("W1", "换图标", "done", { topic: "页面", history: [{ at: noon, state: "done" }] });
  expect(overview([done]).rows[0]).toMatchObject({ key: "item:W1", at: "2026-12-27", fresh: true });
  expect(overview([done], [], { seen: new Set(["item:W1"]) }).rows[0]).not.toHaveProperty("fresh");
});

it("says of a row that is no job of the flow only where it is", () => {
  expect(shown([], [worker("t1", "在做", [])], { list: ["- [等你定] 选哪个？", "- [排队] 后面的", "- [待安装] 装这个", "- [已完成] 好了的", "- 看不懂"] }))
    .toEqual(["decide ask 选哪个？", "doing do 在做 @t1", "install install 装这个", "unclear undefined 看不懂", "queued do 后面的", "done done 好了的"]);
});

it("tells which steps a job goes through, as its record has it", () => {
  const steps = (more: Partial<FlowItem>) => overview([item("W1", "活", "writing", more)]).items![0]!.steps;
  expect(steps({ asked: { answers: [{ question: "哪个？", answer: "这个" }] } })).toEqual(["ask", "do", "review", "install", "done"]);
  expect(steps({ asked: { why: "已经说清" } })).toEqual(["do", "review", "install", "done"]);
  expect(steps({ textOnly: true })).toEqual(["do", "install", "done"]);
  expect(steps({ kind: "unclear" })).toEqual(["do", "done"]);
});

it("tells what happened to a job, step by step, with why it came back", () => {
  const history = ["writing", "to_review", "reviewing", "writing", "stopped", "writing", "to_review", "reviewing", "to_install", "installing", "done"].map((state, index) => ({ at: at(index + 1), state, ...(state === "stopped" ? { note: "要人定" } : {}) }));
  const reviews: FlowItem["reviews"] = [{ verdict: "fail", findings: "窄屏切掉了", round: 0, engine: "agy", at: at(4) }, { verdict: "pass", findings: "没问题", round: 1, engine: "claude", sameEngine: true, at: at(9) }];
  const log = (until: number) => overview([item("W1", "活", "reviewing", { history: history.slice(0, until), reviews: reviews.filter((each) => each.at <= at(until)), runs: [run(1, "write"), run(2, "review", "agy"), run(3, "install")] })]).items![0]!.log
    .map(({ what, engine, note, sameEngine }) => [what, engine, note, sameEngine].filter(Boolean).join(" "));
  expect(log(1)).toEqual([]);
  expect(log(3)).toEqual(["handed claude", "reviewing agy"]);
  expect(log(11)).toEqual(["handed claude", "back agy 窄屏切掉了", "stopped 要人定", "resumed", "fixed claude", "passed claude true", "installed claude"]);
  expect(log(8).at(-1)).toBe("reviewingAgain agy");
  const found = overview([item("W1", "查", "done", { kind: "unclear", writer: "agy", history: [history[0]!, { at: at(2), state: "done" }] })]).items![0]!.log;
  expect(found).toEqual([{ at: at(2), what: "found", engine: "agy" }]);
});

it("says with a job that is installed what its installer had to say, such as that no phone was there", () => {
  const history = [{ at: at(1), state: "installing" }, { at: at(2), state: "done" }];
  expect(overview([item("W1", "活", "done", { history, installNote: "手机没接，没装", runs: [run(1, "install")] })]).items![0]!.log).toEqual([{ at: at(2), what: "installed", engine: "claude", note: "手机没接，没装" }]);
});

it.each([
  ["分两步换（推荐）", "分两步换", true], ["Split it (recommended)", "Split it", true], ["留着 (推荐) ", "留着", true],
  ["推荐给朋友", "推荐给朋友", false], ["（推荐）", "（推荐）", false], ["选（推荐）的那个", "选（推荐）的那个", false],
])("tells the choice a coordinator recommends from its words: %s", (written, label, recommended) => {
  expect(choiceOf(written)).toEqual({ label, recommended });
});
