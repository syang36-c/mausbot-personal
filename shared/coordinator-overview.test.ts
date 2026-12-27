import { expect, it } from "vitest";
import { coordinatorOverview, coordinatorWorkers, parseCoordinatorList, type CoordinatorOverview, type OverviewFacts } from "./coordinator-overview.ts";
import type { ExternalAgentRecord, ExternalAgentStep } from "./external-agents.ts";

const at = (minute: number, second = 0) => Date.UTC(2026, 11, 27, 3, minute, second);
const agent = (id: string, more: Partial<ExternalAgentRecord> = {}): ExternalAgentRecord => ({
  id, source: "herdr", machine: "wsl", program: "claude", title: id, attention: "idle", space: "wsl/sp1", terminalId: `wsl/${id}`,
  updatedAt: new Date(at(0)).toISOString(), canSend: true, canKeys: true, canInterrupt: true, ...more,
});
const lead = agent("lead", { coordinator: true });
const worker = (id: string, title: string, more: Partial<ExternalAgentRecord> = {}) =>
  agent(id, { parent: "lead", title, named: true, attention: "working", turn: 1, startedAt: new Date(at(22)).toISOString(), ...more });
const says = (minute: number, content: string, more: Partial<ExternalAgentStep> = {}): ExternalAgentStep =>
  ({ index: minute, role: "user", summary: content, content, timestamp: new Date(at(minute)).toISOString(), ...more });

const overview = (list: string[] | null, terminals: ExternalAgentRecord[] = [], more: Partial<OverviewFacts> = {}) => coordinatorOverview({
  coordinator: lead, terminals, ...(list ? { list: { text: list.join("\n"), writtenAt: at(14) } } : {}), steps: [], lost: [], now: at(25), ...more,
});
/** Each row in a few words: `state[!trouble][ stopped] name[ @worker][ +helpers]`. */
const shown = ({ rows }: CoordinatorOverview) => rows.map(({ state, trouble, stopped, name, worker: on, helpers }) =>
  `${state}${trouble ? `!${trouble}` : ""}${stopped ? " stopped" : ""} ${name}${on ? ` @${on}` : ""}${helpers ? ` +${helpers}` : ""}`);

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

it("never takes a line without a state it knows for done, and reads the ways a state is commonly written", () => {
  expect(parseCoordinatorList([
    "- 没写状态", "- [快好了] 自创状态", "- [constructor] 怪词", "1. [完成] 换标题", "2) [x] 换图", "3、[进行中] 写页面", "* [ ] 压缩图片",
    "- [待定] 放不放电话？", "  1. 放", "  2. 不放", "3 天内交稿",
  ].join("\n")).tasks).toEqual([
    { name: "没写状态", state: "unclear" }, { name: "[快好了] 自创状态", state: "unclear" }, { name: "[constructor] 怪词", state: "unclear" },
    { name: "换标题", state: "done" }, { name: "换图", state: "done" }, { name: "写页面", state: "doing" }, { name: "压缩图片", state: "queued" },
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

it("takes the queue of a list for what stood before, once a worker it does not name was started after it was written", () => {
  const list = ["- [排队] Agent 出图直接用模板", "- [排队] 锆声子内存估算调高", "- [排队] 加 AIMD 模块"];
  const merged = worker("t1", "出图用模板与锆遗留"), exact = worker("t2", "加 AIMD 模块");
  expect(shown(overview(list, [merged, exact]))).toEqual(["doing 出图用模板与锆遗留 @t1", "doing 加 AIMD 模块 @t2", "before Agent 出图直接用模板", "before 锆声子内存估算调高"]);
  expect(shown(overview(list, [exact])), "every worker started since is one the list names").toEqual(["doing 加 AIMD 模块 @t2", "queued Agent 出图直接用模板", "queued 锆声子内存估算调高"]);
  expect(shown(overview(list, [merged], { list: { text: list.join("\n"), writtenAt: at(23) } })), "written again since: it stands")
    .toEqual(["doing 出图用模板与锆遗留 @t1", "queued Agent 出图直接用模板", "queued 锆声子内存估算调高", "queued 加 AIMD 模块"]);
  expect(shown(overview(list, [worker("t3", "", { named: false, title: "claude (wsl/t3)" })])), "a worker nobody named").toContain("before 加 AIMD 模块");
});

it("says what a worker is up to from the worker alone: at work, stopped, waiting for the person, failed, or only a shell", () => {
  const workers = [
    worker("t1", "在干的"), worker("t2", "停下的", { attention: "done" }), worker("t3", "停下又看过的", { attention: "idle" }),
    worker("t4", "等人的", { attention: "blocked" }), worker("t5", "出错的", { attention: "error" }),
    worker("t6", "只剩命令行", { program: "shell", attention: "idle", turn: 0, startedAt: new Date(at(20)).toISOString() }),
    worker("t7", "刚开的", { program: "shell", attention: "idle", turn: 0, startedAt: new Date(at(24, 30)).toISOString() }),
  ];
  expect(shown(overview(null, workers))).toEqual([
    "decide 等人的 @t4", "doing!error 出错的 @t5", "doing!shell 只剩命令行 @t6", "doing 在干的 @t1", "doing stopped 停下的 @t2", "doing stopped 停下又看过的 @t3", "doing 刚开的 @t7",
  ]);
  expect(overview(null, workers).writtenAt).toBeUndefined();
});

it("says a list's own \"being done\" has nobody on it, unless a worker of that name is", () => {
  expect(shown(overview(["- [正在做] 迁移镜像 · 正在拷贝", "- [正在做] 换图"], [worker("t1", "换图")]))).toEqual(["doing!nobody 迁移镜像", "doing 换图 @t1"]);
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
    .toEqual(["doing stopped 评审方案 @t2", "install 评审方案 @t1"]);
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

it("says a worker is gone until the list is written again, and never beside a result or a new worker of that name", () => {
  const lost = [{ name: "清理旧工作树和 todo", at: at(24) }];
  expect(shown(overview(["- [排队] 清理旧工作树和 todo", "- [排队] 加 AIMD 模块"], [], { lost }))).toEqual(["doing!lost 清理旧工作树和 todo", "queued 加 AIMD 模块"]);
  expect(shown(overview(null, [], { lost })), "with no list at all").toEqual(["doing!lost 清理旧工作树和 todo"]);
  expect(shown(overview(["- [排队] 别的"], [], { lost, list: { text: "- [排队] 别的", writtenAt: at(24, 30) } })), "written since: dropped on purpose").toEqual(["queued 别的"]);
  expect(shown(overview(["- [待安装] 清理旧工作树和 todo"], [], { lost }))).toEqual(["install 清理旧工作树和 todo"]);
  expect(shown(overview(null, [worker("t9", "清理旧工作树和 todo")], { lost }))).toEqual(["doing 清理旧工作树和 todo @t9"]);
});

it("no longer asks what the person has spoken after, until the list is written again", () => {
  const list = ["- [等你定] 两个 agy 用什么模型？ · agy 里可能没有 Fable", "  - agy 用 Neon medium", "- [等你定] todo 删之前要不要先给你看？"];
  const asks = (more: Partial<OverviewFacts>) => shown(overview(list, [], more));
  expect(asks({})).toEqual(["decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？"]);
  expect(asks({ steps: [says(21, "agy 用 Neon medium，其余用 Fable；直接删")] })).toEqual(["answered 两个 agy 用什么模型？", "answered todo 删之前要不要先给你看？"]);
  expect(overview(list, [], { steps: [says(21, "都行")] }).rows[0]).toMatchObject({ asks: true, note: "agy 里可能没有 Fable", options: ["agy 用 Neon medium"] });
  expect(asks({ steps: [says(10, "先这样")] }), "said before the list asked").toEqual(["decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？"]);
  expect(asks({ steps: [says(21, "<hc from=\"t43c\">清理做完了</hc>"), says(22, "定时检查", { origin: "program" }), says(23, "没有时间的话", { timestamp: undefined })] }), "not the person's words")
    .toEqual(["decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？"]);
  expect(asks({ steps: [says(21, "直接删")], list: { text: list.join("\n"), writtenAt: at(22) } }), "asked again by writing the list").toEqual(["decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？"]);
});

it("takes an answer given on a question's own row for that question alone, in any language of the app", () => {
  const list = ["- [等你定] 两个 agy 用什么模型？", "- [等你定] todo 删之前要不要先给你看？", "- [等你定] 金属声子“未定”要放宽吗？"];
  expect(shown(overview(list, [], { steps: [says(21, "答“两个 agy 用什么模型？”：agy 用 Neon medium"), says(22, "On “todo 删之前要不要先给你看？”: delete them")] })))
    .toEqual(["decide 金属声子“未定”要放宽吗？"]);
  expect(shown(overview(list, [], { steps: [says(21, "<pasted_content id=\"a1\">\n答「金属声子“未定”要放宽吗？」：保持现在的规则\n</pasted_content id=\"a1\">")] })))
    .toEqual(["decide 两个 agy 用什么模型？", "decide todo 删之前要不要先给你看？"]);
});

it("takes an answer only for the question it names in full, and other words that hold a question's name for no answer", () => {
  const list = ["- [等你定] 现在装？", "- [等你定] 手机现在装？", "- [等你定] 叫什么？"];
  expect(shown(overview(list, [], { steps: [says(21, "答“手机现在装？”：今晚")] }))).toEqual(["decide 现在装？", "decide 叫什么？"]);
  expect(shown(overview(list, [], { steps: [says(21, "你问现在装？我没看懂")] }))).toEqual(["answered 现在装？", "answered 手机现在装？", "answered 叫什么？"]);
});

it("takes a plain command the coordinator runs without a name for no task of its own, whatever its program is called", () => {
  const server = agent("srv", { parent: "lead", program: "python3", attention: "working", startedAt: new Date(at(22)).toISOString() });
  expect(shown(overview(["- [排队] 换图标"], [server]))).toEqual(["queued 换图标", "other  @srv"]);
  expect(shown(overview(["- [排队] 换图标"], [{ ...server, title: "本地预览", named: true }])), "one it gave a name is a thing in hand").toEqual(["doing 本地预览 @srv", "before 换图标"]);
  expect(shown(overview(null, [agent("t7", { parent: "lead", program: "codex", attention: "working" })])), "an AI is on something, named or not").toEqual(["doing  @t7"]);
});

it("gives each worker's row the first sentence of what it last said, without folders and commands", () => {
  const said = (text: string) => overview(null, [worker("t1", "查原因", { said: text })]).rows[0]!.progress;
  expect(said("已经定位到原因：连接池没释放。接下来写修复，再跑 3.2 版的用例。")).toBe("已经定位到原因：连接池没释放。");
  expect(said("Found it in /home/me/app/src/pool.ts. Fixing now.")).toBe("Found it in pool.ts.");
  expect(said("做完了，用 `hc send t3ab \"好了\"` 告诉你")).toBe("做完了，用 告诉你");
  expect(overview(null, [worker("t1", "查原因")]).rows[0]).not.toHaveProperty("progress");
});

it("shows the morning of 27 December as it was: six at work once each, three questions spoken to, and a queue from before", () => {
  const list = [
    "# 接手 12-27 交接、加 AIMD 模块、增强 ML RSI、清理旧目录",
    "- [等你定] 两个 agy 用什么模型？ · agy 里可能没有 Fable", "  你说所有工人都用 Fable。Claude 工人照办。", "  - agy 用 Neon medium，其余用 Fable（推荐）", "  - agy 也指定 Fable，起不来再告诉我",
    "- [等你定] todo 删之前要不要先给你看？ · todo 不在 git，删了找不回", "- [等你定] 金属声子“未定”要放宽吗？ · 交接文档留的问题",
    "- [排队] 清理旧工作树和 todo · 等你答复", "- [排队] 计算进度右侧栏 · 等你点头开工", "- [排队] 画图模板换数据不崩 · 等你点头开工", "- [排队] Agent 出图直接用模板 · 等你点头开工",
    "- [排队] 锆声子内存估算调高 · 等你点头开工", "- [排队] 训练页 Parity 图小修 · 等你点头开工", "- [排队] 看护两个远端计算 · 等你点头开工", "- [排队] 加 AIMD 模块 · 等你点头开工",
    "- [排队] materials-ml 并进 ML RSI · 等模型定下来", "- [排队] ML RSI 交接未完项 · 等模型定下来", "", "## 决定", "- 协调者只看不动手，所有活派工人",
  ];
  const names = ["看护两个远端计算", "加 AIMD 模块", "出图用模板与锆遗留", "画图模板换数据不崩", "计算进度右侧栏", "清理旧工作树和 todo"];
  const morning = overview(list, names.map((name, index) => worker(`t${index}`, name)), { steps: [says(21, "算力：本机只有 1 张 16G 卡……agy 用 Neon medium，其余用 Fable……直接删……放宽")] });
  expect(shown(morning)).toEqual([
    ...names.map((name, index) => `doing ${name} @t${index}`),
    "answered 两个 agy 用什么模型？", "answered todo 删之前要不要先给你看？", "answered 金属声子“未定”要放宽吗？",
    "before Agent 出图直接用模板", "before 锆声子内存估算调高", "before 训练页 Parity 图小修", "before materials-ml 并进 ML RSI", "before ML RSI 交接未完项",
  ]);
  expect(morning).toMatchObject({ goal: "接手 12-27 交接、加 AIMD 模块、增强 ML RSI、清理旧目录", decisions: ["协调者只看不动手，所有活派工人"], writtenAt: new Date(at(14)).toISOString() });
});
