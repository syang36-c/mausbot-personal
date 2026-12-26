import { expect, it } from "vitest";
import { parseCoordinatorPlan } from "./coordinator-plan";

it("reads the goal, each task's terminal and state, and the decisions", () => {
  expect(parseCoordinatorPlan([
    "# 把镜像搬到新空间", "- [ ] 迁移镜像 · t3ab · 在做", "- [ ] 更新连接器 · 排队：等迁移", "- [x] 清点空间 · 5 TB 可用 · 已核对", "- [ ] 只有名字",
    "", "## 备注", "- 不是决定", "", "## 决定", "- 旧镜像先留着",
  ].join("\r\n"))).toEqual({
    goal: "把镜像搬到新空间",
    tasks: [
      { name: "迁移镜像", done: false, terminal: "t3ab", note: "在做" },
      { name: "更新连接器", done: false, note: "排队：等迁移" },
      { name: "清点空间", done: true, note: "5 TB 可用 · 已核对" },
      { name: "只有名字", done: false },
    ],
    decisions: ["旧镜像先留着"],
  });
});

it("finds nothing to show in an empty or foreign file", () => {
  expect(parseCoordinatorPlan("just text\n")).toEqual({ goal: "", tasks: [], decisions: [] });
});
