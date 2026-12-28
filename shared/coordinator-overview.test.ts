import { expect, it } from "vitest";
import { coordinatorOverview, isAtRest, coordinatorWorkers, parseCoordinatorList, type CoordinatorOverview, type EndedWorker, type OverviewFacts } from "./coordinator-overview.ts";
import type { ExternalAgentRecord } from "./external-agents.ts";

const at = (minute: number, second = 0) => Date.UTC(2026, 11, 27, 3, minute, second);
const agent = (id: string, more: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle", space: "wsl/sp1", terminalId: `wsl/${id}`,
  updatedAt: new Date(at(0)).toISOString(), canSend: true, canKeys: true, canInterrupt: true, ...more,
});
const lead = agent("lead", { coordinator: true });
const worker = (id: string, title: string, more: Partial<ExternalAgentRecord> = {}) =>
  agent(id, { parent: "lead", title, named: true, attention: "working", turn: 1, startedAt: new Date(at(22)).toISOString(), ...more });

const overview = (list: string[] | null, terminals: ExternalAgentRecord[] = [], more: Partial<OverviewFacts> = {}) => coordinatorOverview({
  coordinator: lead, terminals, ...(list ? { list: { text: list.join("\n"), writtenAt: at(14) } } : {}), lost: [], ...more,
});
/** Each row in a few words: `state[!trouble] name[ @worker][ +helpers]`. */
const shown = ({ rows }: Pick<CoordinatorOverview, "rows">) => rows.map(({ state, trouble, name, worker: on, helpers }) =>
  `${state}${trouble ? `!${trouble}` : ""} ${name}${on ? ` @${on}` : ""}${helpers ? ` +${helpers}` : ""}`);
const ended = (id: string, name: string, minute: number, more: Partial<EndedWorker> = {}): EndedWorker => ({ id, name, cause: "restart", at: at(minute), resumable: true, ...more });

it("reads the goal, each line's state and words, and the decisions", () => {
  expect(parseCoordinatorList([
    "# 把镜像搬到新空间", "- [等你定] 重启装新版 · 现在重启还是今晚？", "- [待安装] 工人消息收成一行 · 桌面", "- [排队] 更新连接器 · 等迁移做完",
    "- [已完成] 清点空间 · 结论已给你", "", "## 决定", "- 旧镜像先留着", "- [待安装] 写错地方的任务",
  ].join("\r\n"))).toEqual({
    goal: "把镜像搬到新空间",
    tasks: [
      { name: "重启装新版", state: "decide", note: "现在重启还是今晚？" },
      { name: "工人消息收成一行", state: "install", note: "桌面" },
      { name: "更新连接器", state: "queued", note: "等迁移做完" },
      { name: "清点空间", state: "done", note: "结论已给你" },
      { name: "写错地方的任务", state: "install" },
    ],
    decisions: ["旧镜像先留着"],
  });
});

it("takes only the states its rules name, and says of any other that it is not clear", () => {
  expect(parseCoordinatorList([
    "- 没写状态", "- [快好了] 自创状态", "- [constructor] 怪词", "- [完成] 近义词", "- [ ] 压缩图片", "- [正在做] 换图", "- [等你定] 放不放电话？", "  1. 放", "  2. 不放", "3 天内交稿",
  ].join("\n")).tasks).toEqual([
    { name: "没写状态", state: "unclear" }, { name: "[快好了] 自创状态", state: "unclear" }, { name: "[constructor] 怪词", state: "unclear" },
    { name: "[完成] 近义词", state: "unclear" }, { name: "[ ] 压缩图片", state: "unclear" }, { name: "换图", state: "doing" },
    { name: "放不放电话？", state: "decide", options: ["放", "不放"] },
  ]);
  expect(parseCoordinatorList("just text\n")).toEqual({ goal: "", tasks: [], decisions: [] });
});

it("reads what a question says below its line, and its choices", () => {
  expect(parseCoordinatorList([
    "- [等你定] 三处要不要改？ · 推荐都改", "  评审提了三处：按钮太小、", "  颜色太浅、缺一张图。", "", "  - 都改（推荐）", "  - 只改按钮", "  - 只改按钮",
    "- [待安装] 迁移镜像", "  - 已拷 2 TB", "## 决定", "- 旧镜像先留着", "  没有别的理由",
  ].join("\n")).tasks).toEqual([
    { name: "三处要不要改？", state: "decide", note: "推荐都改", details: "评审提了三处：按钮太小、\n颜色太浅、缺一张图。", options: ["都改（推荐）", "只改按钮"] },
    { name: "迁移镜像", state: "install", details: "已拷 2 TB" },
  ]);
});

it("shows a thing that was handed out once, under what its worker is doing, whatever the list still says of it", () => {
  const list = ["# 目标", "- [排队] 计算进度右侧栏 · 等你点头开工", "- [排队] 加 AIMD 模块 · 等你点头开工"];
  expect(shown(overview(list, [worker("t1", "计算进度右侧栏")]))).toEqual(["doing 计算进度右侧栏 @t1", "queued 加 AIMD 模块"]);
  expect(overview(list).rows.map(({ note }) => note), "what a queued line waits for is not said: it was true when written").toEqual([undefined, undefined]);
});

it("says what a worker is up to from the worker alone: at work, stopped, waiting for the person, failed, or only a shell", () => {
  const workers = [
    worker("t1", "在干的"), worker("t2", "停下的", { attention: "done" }), worker("t3", "停下又看过的", { attention: "idle" }),
    worker("t4", "等人的", { attention: "blocked" }), worker("t5", "出错的", { attention: "error" }),
    worker("t6", "只剩命令行", { program: "shell", attention: "idle", turn: 0, startedAt: new Date(at(20)).toISOString() }),
    worker("t7", "刚开的", { attention: "idle", turn: 0 }),
  ];
  expect(shown(overview(null, workers))).toEqual([
    "decide 等人的 @t4", "stopped!error 出错的 @t5", "stopped!shell 只剩命令行 @t6", "doing 在干的 @t1", "doing 刚开的 @t7", "review 停下的 @t2", "review 停下又看过的 @t3",
  ]);
  expect(overview(null, workers).writtenAt).toBeUndefined();
});

it("says a list's own \"being done\" has nobody on it, unless a worker of that name is", () => {
  expect(shown(overview(["- [正在做] 迁移镜像 · 正在拷贝", "- [正在做] 换图"], [worker("t1", "换图")]))).toEqual(["stopped!nobody 迁移镜像", "doing 换图 @t1"]);
});

it("keeps a result and its worker on one row, and lets the worker speak once it is at work again", () => {
  const list = ["- [待安装] 粘贴图片 · 桌面", "- [已完成] 清点空间"];
  expect(shown(overview(list, [worker("t1", "粘贴图片", { attention: "done" }), worker("t2", "清点空间", { attention: "idle" })])))
    .toEqual(["install 粘贴图片 @t1", "done 清点空间 @t2"]);
  expect(shown(overview(list, [worker("t1", "粘贴图片"), worker("t2", "清点空间", { attention: "blocked" })]))).toEqual(["decide 清点空间 @t2", "doing 粘贴图片 @t1"]);
});

it("gives every worker a row of its own, two of one name too, and one row to a line two workers answer to", () => {
  expect(shown(overview(["- [排队] 评审方案"], [worker("t1", "评审方案"), worker("t2", "评审方案")]))).toEqual(["doing 评审方案 @t1", "doing 评审方案 @t2"]);
  expect(shown(overview(["- [待安装] 评审方案"], [worker("t1", "评审方案", { attention: "done" }), worker("t2", "评审方案", { attention: "done" })])))
    .toEqual(["review 评审方案 @t2", "install 评审方案 @t1"]);
  expect(overview(["- [排队] 同名", "- [排队] 同名"]).rows.map(({ key }) => key)).toEqual(["list:同名", "list:同名:1"]);
});

it("counts what a worker started under that worker, and takes the coordinator's own shells for no task", () => {
  const terminals = [
    worker("t1", "加 AIMD 模块"), agent("t1a", { parent: "t1", attention: "working" }), agent("t1b", { parent: "t1a", program: "shell" }),
    agent("alarm", { parent: "lead", program: "shell", title: "wait-aimd" }), agent("mine", { title: "我自己开的", named: true, attention: "working" }),
    agent("far", { parent: "lead", space: "wsl/sp2", title: "别的空间里开的", named: true, attention: "working" }),
  ];
  expect(shown(overview(null, terminals))).toEqual(["doing 加 AIMD 模块 @t1 +2", "doing 别的空间里开的 @far", "other  @alarm"]);
  expect(coordinatorWorkers(lead, terminals).map(({ worker: { id }, helpers, task }) => [id, helpers.length, task])).toEqual([["t1", 2, true], ["alarm", 0, false], ["far", 0, true]]);
  const asks = terminals.map((each) => (each.id === "t1b" ? { ...each, attention: "blocked" as const } : each));
  expect(shown(overview(["- [待安装] 加 AIMD 模块"], asks)), "one of its own waits for the person: that is the terminal to open").toEqual(["decide 加 AIMD 模块 @t1b +2", "doing 别的空间里开的 @far", "other  @alarm"]);
});

it("knows a worker whose coordinator is gone by the space it was started for", () => {
  const terminals = [worker("t1", "迁移镜像", { parent: "old-lead" }), agent("t1a", { parent: "t1" }), worker("t2", "别处的", { parent: "old-lead", space: "wsl/sp2" })];
  expect(shown(overview(null, terminals))).toEqual(["doing 迁移镜像 @t1 +1"]);
});

it("says a worker was stopped by a restart until the list accounts for it, and never beside a result or a new worker of that name", () => {
  const lost = [ended("t8", "清理旧工作树和 todo", 24)];
  expect(shown(overview(["- [排队] 清理旧工作树和 todo", "- [排队] 加 AIMD 模块"], [], { lost }))).toEqual(["stopped!restart 清理旧工作树和 todo", "queued 加 AIMD 模块"]);
  expect(overview(null, [], { lost }).rows, "with no list at all").toEqual([{ key: "lost:t8", name: "清理旧工作树和 todo", state: "stopped", trouble: "restart", step: "do", gone: ["t8"], resumable: ["t8"] }]);
  expect(overview(null, [], { lost: [ended("t8", "查日志", 24, { cause: "crash", resumable: false })] }).rows).toEqual([{ key: "lost:t8", name: "查日志", state: "stopped", trouble: "crash", step: "do", gone: ["t8"] }]);
  const later = (text: string) => ({ lost, list: { text, writtenAt: at(24, 30) } });
  expect(shown(overview(null, [], later("- [排队] 别的"))), "a list written since that says nothing of it does not make it go away").toEqual(["stopped!restart 清理旧工作树和 todo", "queued 别的"]);
  expect(shown(overview(null, [], later("- [排队] 清理旧工作树和 todo"))), "queued again").toEqual(["queued 清理旧工作树和 todo"]);
  expect(shown(overview(["- [待安装] 清理旧工作树和 todo"], [], { lost }))).toEqual(["install 清理旧工作树和 todo"]);
  expect(shown(overview(null, [worker("t9", "清理旧工作树和 todo")], { lost }))).toEqual(["doing 清理旧工作树和 todo @t9"]);
});

it("puts what a review or a survey is for in place of a row of its own", () => {
  const review = worker("t2", "评审：换图", { helps: "t1", topic: "官网改版" }), main = worker("t1", "换图", { attention: "done", topic: "官网改版" });
  expect(shown(overview(null, [review, main])), "the thing goes on while its review does").toEqual(["doing 换图 @t1 +1"]);
  expect(shown(overview(null, [{ ...review, attention: "done" }, main]))).toEqual(["review 换图 @t1 +1"]);
  expect(overview(["- [待安装] 换图 · #官网改版 · 桌面"], [review]).rows.map(({ name, topic }) => [name, topic]), "its thing has no terminal any more").toEqual([["评审：换图", "官网改版"], ["换图", "官网改版"]]);
  expect(overview(null, [], { lost: [ended("t1", "换图", 24, { topic: "官网改版" }), ended("t2", "评审：换图", 24, { helps: "t1" })] }).rows)
    .toEqual([{ key: "lost:t1", name: "换图", state: "stopped", trouble: "restart", step: "do", topic: "官网改版", gone: ["t1", "t2"], resumable: ["t1", "t2"], helpers: 1 }]);
  expect(overview(null, [], { lost: [ended("t1", "换图", 24, { resumable: false }), ended("t2", "评审：换图", 24, { helps: "t1" })] }).rows[0], "only what is on record can go on").toMatchObject({ gone: ["t1", "t2"], resumable: ["t2"] });
  expect(shown(overview(null, [worker("t1", "甲", { helps: "t2" }), worker("t2", "乙", { helps: "t1" })])), "two that name each other").toEqual(["doing 甲 @t1", "doing 乙 @t2"]);
});

it("sums up by what the person knows them as only when there are many, those that need someone first and those without one last", () => {
  const many = (count: number, topic: string | undefined, from = 0) => Array.from({ length: count }, (_, index) => worker(`${topic}${from + index}`, `${topic} ${from + index}`, topic ? { topic } : {}));
  expect(overview(null, [...many(3, "官网"), ...many(3, "镜像")]).topics, "six are read one by one").toBeUndefined();
  expect(overview(null, many(9, undefined)).topics, "nothing to sum up by").toBeUndefined();
  const list = ["- [已完成] 选域名 · #官网 · 定了", "- [已完成] 清点 · #旧事", "- [待安装] 图标 · #官网"];
  expect(overview(list, [...many(5, "官网"), ...many(3, undefined), ...many(2, "镜像"), worker("e", "拷贝", { topic: "镜像", attention: "error" }), worker("b", "登录", { topic: "官网", attention: "blocked" }), worker("n", "换主题", { attention: "error" })]).topics)
    .toEqual([{ name: "官网", doing: 5, stuck: 1, done: 1 }, { name: "镜像", doing: 2, stuck: 1, done: 0 }, { name: "", doing: 3, stuck: 1, done: 0 }]);
});

it("reads what a line belongs to and the day it was done, and counts a thing done over again once", () => {
  expect(parseCoordinatorList("- [已完成 12-26] 换图 · #官网改版 · 桌面\n- [已完成 2025-12-30] 旧事\n- [已完成 13-40] 怪日期\n- [等你定] 换不换 #号？", at(20)).tasks).toEqual([
    { name: "换图", state: "done", topic: "官网改版", note: "桌面", at: "2026-12-26" }, { name: "旧事", state: "done", at: "2025-12-30" },
    { name: "[已完成 13-40] 怪日期", state: "unclear" }, { name: "换不换 #号？", state: "decide" },
  ]);
  expect(parseCoordinatorList("- [已完成 12-30] 去年的", Date.UTC(2027, 0, 5)).tasks[0]!.at).toBe("2026-12-30");
  const list = ["- [已完成 12-24] 换图 · 头一版", "- [已完成] 没写日子", "- [已完成 12-27] 登录页 · #官网改版", "- [已完成 12-26] 换图 · 返工后", "- [已完成 12-25] 选域名 · #官网改版"];
  expect(overview(list, [], { seen: new Set([overview(list).rows[0]!.key]) }).rows.map(({ name, at: day, fresh, note, details }) => [name, day, fresh, note, details])).toEqual([
    ["登录页", "2026-12-27", undefined, undefined, undefined], ["选域名", "2026-12-25", true, undefined, undefined],
    ["换图", "2026-12-26", true, "返工后", "12-24 头一版"], ["没写日子", undefined, undefined, undefined, undefined],
  ]);
});

it("asks what can wait after what cannot", () => {
  const list = ["- [等你定 不急] 目录删不删？ · 醒来再定", "- [等你定] 端口放开吗？ · 不急着今天", "- [等你定 不急] 出英文名？"];
  expect(overview(list, [worker("t1", "登录", { attention: "blocked" })]).rows.map(({ name, later }) => [name, later])).toEqual([["登录", undefined], ["端口放开吗？", undefined], ["目录删不删？", true], ["出英文名？", true]]);
});

it("keeps what an earlier coordinator left apart until the new one has written the list, and only then asks again", () => {
  const list = ["# 旧目标", "- [等你定] 端口放开吗？", "- [排队] 换图标", "- [已完成] 选域名", "## 决定", "- 先不推送"];
  const fresh = agent("lead", { coordinator: true, startedAt: new Date(at(20)).toISOString() });
  const lost = [ended("t8", "迁移镜像", 16), ended("t9", "它自己的", 23), ended("t7", "上一个派的", 23, { former: true })];
  const left = overview(list, [worker("t1", "还在跑的")], { coordinator: fresh, lost });
  expect(shown(left), "what runs, and what stopped since, is its own").toEqual(["stopped!restart 它自己的", "doing 还在跑的 @t1"]);
  expect(left).toMatchObject({ goal: "", decisions: [], leftover: { goal: "旧目标", decisions: ["先不推送"], writtenAt: new Date(at(14)).toISOString() } });
  expect(left).not.toHaveProperty("writtenAt");
  expect(shown(left.leftover!)).toEqual(["decide 端口放开吗？", "stopped!restart 迁移镜像", "stopped!restart 上一个派的", "queued 换图标", "done 选域名"]);
  expect(left.leftover).not.toHaveProperty("carriedOn");
  expect(overview(list, [], { coordinator: fresh, carriedOn: at(21) }).leftover).toMatchObject({ carriedOn: true });
  const rewritten = overview(null, [], { coordinator: fresh, lost, list: { text: "- [等你定] 端口放开吗？", writtenAt: at(24) } });
  expect(shown(rewritten)).toEqual(["decide 端口放开吗？", "stopped!restart 它自己的", "stopped!restart 上一个派的"]);
  expect(rewritten.leftover).toBeUndefined();
  expect(overview(list, [], { coordinator: fresh, carriedOn: at(10) }).leftover, "asked of one before it").not.toHaveProperty("carriedOn");
  expect(shown(overview(list, [], { coordinator: { ...lead, startedAt: undefined } })), "nothing says when it took the job").toContain("decide 端口放开吗？");
  expect(overview(list, [], { coordinator: { ...fresh, tookOver: true } }).leftover, "one that took over has the list as its own").toBeUndefined();
  expect(overview(["- [已完成] 选域名"], [], { coordinator: fresh }).leftover, "nothing was left to do").toBeUndefined();
});

const ASKS = ["- [等你定] 现在装？", "- [等你定] 手机现在装？", "- [等你定] 叫什么？"], ANSWER = { question: "手机现在装？", text: "答“手机现在装？”：装", at: at(12), to: "lead" };
const LEFT = ["decide 现在装？", "decide 叫什么？"];

it("keeps an answered question away while its coordinator has not read the answer, however often the list is written, and asks it again once a list written after that still does", () => {
  const busy = { ...lead, attention: "working" as const };
  const waiting = overview(ASKS, [], { coordinator: busy, answers: [ANSWER] });
  expect(shown(waiting), "the list was written at 14, the answer sent at 12").toEqual(LEFT);
  expect(waiting.answered).toEqual([{ question: "手机现在装？", text: ANSWER.text }]);
  const read = overview(ASKS, [], { coordinator: busy, answers: [{ ...ANSWER, readAt: at(15) }] });
  expect(shown(read)).toEqual(LEFT);
  expect(read.answered).toEqual([{ question: "手机现在装？", text: ANSWER.text, read: true }]);
  const again = overview(ASKS, [], { coordinator: busy, answers: [{ ...ANSWER, readAt: at(13) }] });
  expect(shown(again)).toHaveLength(3);
  expect(again).not.toHaveProperty("answered");
  expect(shown(overview(ASKS, [], { coordinator: busy, answers: [{ ...ANSWER, readAt: at(13) }, { ...ANSWER, at: at(16) }] })), "answered a second time").toEqual(LEFT);
  expect(overview(["- [等你定] 叫什么？"], [], { coordinator: busy, answers: [ANSWER] }), "the coordinator took it off its list").not.toHaveProperty("answered");
});

it("asks a question again whose answer was lost, and says so on it until it is answered once more", () => {
  const lost = { ...ANSWER, lost: true as const }, about = (answers: object[]) => overview(ASKS, [], { answers: answers as never }).rows.filter(({ undelivered }) => undelivered).map(({ name }) => name);
  expect(shown(overview(ASKS, [], { answers: [lost] }))).toHaveLength(3);
  expect(about([lost])).toEqual(["手机现在装？"]);
  expect(shown(overview(ASKS, [], { answers: [lost, { ...ANSWER, at: at(16) }] }))).toEqual(LEFT);
  expect(about([lost, { ...ANSWER, at: at(12), readAt: at(13) }]), "the coordinator asks it once more, having read the second").toEqual([]);
});

it("tells a coordinator that has rested since something was sent to it from one that may still read it", () => {
  const stopped = { ...lead, attention: "idle" as const, updatedAt: new Date(at(20)).toISOString() };
  expect([at(20, 2), at(20, 30)].map((now) => isAtRest(stopped, at(19), now)), "a message that waited starts the next turn in a moment").toEqual([false, true]);
  expect([at(21, 5), at(21, 30)].map((now) => isAtRest(stopped, at(21), now)), "it starts at once on what is sent to it while it rests").toEqual([false, true]);
  expect(isAtRest({ ...stopped, attention: "working" }, at(19), at(20, 30))).toBe(false);
  expect(isAtRest({ ...stopped, attention: "working", helping: true }, at(19), at(20, 30)), "only its workers work").toBe(true);
});

it("goes by the list alone for what an earlier coordinator was told", () => {
  expect(shown(overview(ASKS, [], { answers: [{ ...ANSWER, to: "gone", at: at(21) }] }))).toEqual(LEFT);
  expect(shown(overview(ASKS, [], { answers: [{ ...ANSWER, to: "gone" }] }))).toHaveLength(3);
});

it("takes a plain command the coordinator runs without a name for no task of its own, whatever its program is called", () => {
  const server = agent("srv", { parent: "lead", program: "python3", attention: "working", startedAt: new Date(at(22)).toISOString() });
  expect(shown(overview(["- [排队] 换图标"], [server]))).toEqual(["queued 换图标", "other  @srv"]);
  expect(shown(overview(["- [排队] 换图标"], [{ ...server, title: "本地预览", named: true }])), "one it gave a name is a thing in hand").toEqual(["doing 本地预览 @srv", "queued 换图标"]);
  expect(shown(overview(null, [agent("t7", { parent: "lead", program: "codex", attention: "working" })])), "an AI is on something, named or not").toEqual(["doing  @t7"]);
});

it("gives each worker's row the first sentence of what it last said, without folders and commands", () => {
  const said = (text: string) => overview(null, [worker("t1", "查原因", { said: text })]).rows[0]!.progress;
  expect(said("已经定位到原因：连接池没释放。接下来写修复，再跑 3.2 版的用例。")).toBe("已经定位到原因：连接池没释放。");
  expect(said("Found it in /home/me/app/src/pool.ts. Fixing now.")).toBe("Found it in pool.ts.");
  expect(said("做完了，用 `hc send t3ab \"好了\"` 告诉你")).toBe("做完了，用 告诉你");
  expect(overview(null, [worker("t1", "查原因")]).rows[0]).not.toHaveProperty("progress");
});

it("shows the morning of 27 December as it was: six at work once each, three questions, and what is still queued", () => {
  const list = [
    "# 接手 12-27 交接、加 AIMD 模块、增强 ML RSI、清理旧目录",
    "- [等你定] 两个 agy 用什么模型？ · agy 里可能没有 Fable", "  你说所有工人都用 Fable。Claude 工人照办。", "  - agy 用 Neon medium，其余用 Fable（推荐）", "  - agy 也指定 Fable，起不来再告诉我",
    "- [等你定] todo 删之前要不要先给你看？ · todo 不在 git，删了找不回", "- [等你定] 金属声子“未定”要放宽吗？ · 交接文档留的问题",
    "- [排队] 清理旧工作树和 todo · 等你答复", "- [排队] 计算进度右侧栏 · 等你点头开工", "- [排队] 画图模板换数据不崩 · 等你点头开工", "- [排队] Agent 出图直接用模板 · 等你点头开工",
    "- [排队] 锆声子内存估算调高 · 等你点头开工", "- [排队] 训练页 Parity 图小修 · 等你点头开工", "- [排队] 看护两个远端计算 · 等你点头开工", "- [排队] 加 AIMD 模块 · 等你点头开工",
    "- [排队] materials-ml 并进 ML RSI · 等模型定下来", "- [排队] ML RSI 交接未完项 · 等模型定下来", "", "## 决定", "- 协调者只看不动手，所有活派工人",
  ];
  const names = ["看护两个远端计算", "加 AIMD 模块", "出图用模板与锆遗留", "画图模板换数据不崩", "计算进度右侧栏", "清理旧工作树和 todo"];
  const morning = overview(list, names.map((name, index) => worker(`t${index}`, name)));
  expect(shown(morning)).toEqual([
    "decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？", "decide 金属声子“未定”要放宽吗？", ...names.map((name, index) => `doing ${name} @t${index}`),
    "queued Agent 出图直接用模板", "queued 锆声子内存估算调高", "queued 训练页 Parity 图小修", "queued materials-ml 并进 ML RSI", "queued ML RSI 交接未完项",
  ]);
  expect(morning).toMatchObject({ goal: "接手 12-27 交接、加 AIMD 模块、增强 ML RSI、清理旧目录", decisions: ["协调者只看不动手，所有活派工人"], writtenAt: new Date(at(14)).toISOString() });
});

it("keeps two things of one name apart when they are part of different big things", () => {
  const list = ["- [已完成 12-27] 登录 · #手机 · 手机的", "- [已完成 12-27] 登录 · #桌面 · 桌面的"], lost = [ended("t1", "登录", 24, { topic: "官网" }), ended("t2", "登录", 24, { topic: "手机" })];
  const read = overview(list, [worker("t3", "登录", { topic: "后台" })], { lost });
  expect(read.rows.map(({ state, name, topic, note }) => [state, name, topic, note])).toEqual([["stopped", "登录", "官网", undefined], ["doing", "登录", "后台", undefined], ["done", "登录", "手机", "手机的"], ["done", "登录", "桌面", "桌面的"]]);
  expect(new Set(read.rows.map(({ key }) => key)).size).toBe(4);
  expect(overview(list, [], { lost: [ended("t1", "登录", 24)] }).rows[0], "which of the two it was is not on record").toMatchObject({ state: "stopped", gone: ["t1"] });
});

it("does not say a restart stopped what had crashed before it", () => {
  const lost = [ended("t1", "换图", 24), ended("t2", "评审：换图", 23, { helps: "t1", cause: "crash" })];
  expect(overview(null, [], { lost }).rows.map(({ name, trouble, gone }) => [name, trouble, gone])).toEqual([["换图", "restart", ["t1"]], ["评审：换图", "crash", ["t2"]]]);
});
