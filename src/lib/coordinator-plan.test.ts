import { expect, it } from "vitest";
import { parseCoordinatorPlan } from "./coordinator-plan";

it("reads the goal, each task's state, words and terminal, and the decisions", () => {
  expect(parseCoordinatorPlan([
    "# 把镜像搬到新空间", "- [等你定] 重启装新版 · 现在重启还是今晚？", "- [待安装] 工人消息收成一行 · 桌面 · t3ab", "- [正在做] 迁移镜像 · 正在拷贝 · 剩 2 TB · wsl/t3cd",
    "- [排队] 更新连接器 · 等迁移做完", "- [已完成] 清点空间 · 结论已给你", "", "## 决定", "- 旧镜像先留着", "- [待安装] 写错地方的任务",
  ].join("\r\n"))).toEqual({
    goal: "把镜像搬到新空间",
    tasks: [
      { name: "重启装新版", state: "decide", note: "现在重启还是今晚？" },
      { name: "工人消息收成一行", state: "install", terminal: "t3ab", note: "桌面" },
      { name: "迁移镜像", state: "doing", terminal: "wsl/t3cd", note: "正在拷贝 · 剩 2 TB" },
      { name: "更新连接器", state: "queued", note: "等迁移做完" },
      { name: "清点空间", state: "done", note: "结论已给你" },
      { name: "写错地方的任务", state: "install" },
    ],
    decisions: ["旧镜像先留着"],
  });
});

it("never takes a task without a state it knows for done", () => {
  expect(parseCoordinatorPlan("- 没写状态 · t3ab\n- [快好了] 自创状态\n- [constructor] 怪词").tasks).toEqual([
    { name: "没写状态", state: "unclear", terminal: "t3ab" },
    { name: "[快好了] 自创状态", state: "unclear" },
    { name: "[constructor] 怪词", state: "unclear" },
  ]);
});

it("reads numbered lines, and the ways a state is commonly written", () => {
  expect(parseCoordinatorPlan([
    "1. [完成] 换标题", "2) [x] 换图", "3、[进行中] 写页面 · t3ab", "* [ ] 压缩图片", "- [待定] 放不放电话？", "  1. 放", "  2. 不放", "10. 没写状态的事", "- [已装好] 旧写法", "3 天内交稿",
  ].join("\n")).tasks).toEqual([
    { name: "换标题", state: "done" }, { name: "换图", state: "done" }, { name: "写页面", state: "doing", terminal: "t3ab" }, { name: "压缩图片", state: "queued" },
    { name: "放不放电话？", state: "decide", options: ["放", "不放"] }, { name: "没写状态的事", state: "unclear" }, { name: "旧写法", state: "done" },
  ]);
});

it("finds nothing to show in an empty or foreign file", () => {
  expect(parseCoordinatorPlan("just text\n")).toEqual({ goal: "", tasks: [], decisions: [] });
});

it("reads what a question says below its line, and its choices", () => {
  expect(parseCoordinatorPlan([
    "- [等你定] 三处要不要改？ · 推荐都改", "  评审提了三处：按钮太小、", "  颜色太浅、缺一张图。", "", "  - 都改（推荐）", "  - 只改按钮", "  - 只改按钮",
    "- [正在做] 迁移镜像 · t3cd", "  - 已拷 2 TB", "  - [排队] 更新连接器", "\t等迁移做完", "## 决定", "- 旧镜像先留着", "  没有别的理由",
  ].join("\n"))).toEqual({
    goal: "",
    tasks: [
      { name: "三处要不要改？", state: "decide", note: "推荐都改", details: "评审提了三处：按钮太小、\n颜色太浅、缺一张图。", options: ["都改（推荐）", "只改按钮"] },
      { name: "迁移镜像", state: "doing", terminal: "t3cd", details: "已拷 2 TB" },
      { name: "更新连接器", state: "queued", details: "等迁移做完" },
    ],
    decisions: ["旧镜像先留着"],
  });
});
