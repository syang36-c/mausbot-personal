# TDD 实现审核 Gate

每个阶段或最终实现审核的首轮，先完整读取 [`code-review`](../code-review/SKILL.md)，用当前 Snapshot 执行其中定义的一次审核。本文件只拥有通道选择、轮次、复核、修复路由、通道冻结和恢复状态；计划审核仍由 `../writing-plans/SKILL.md` 拥有。

`阶段审核：<tasks.md 中不含 ## 的准确阶段标题>` 最多两轮，`最终审核` 最多两轮。审核是必需 gate，不按风险跳过。

## 首轮通道

| Gate | 首轮通道 |
| --- | --- |
| 阶段审核 | `code-reviewer` |
| 最终审核（全档，或没有 `tasks.md`） | `critic,architect,code-reviewer,code-simplifier` |
| 最终审核（轻档） | `critic,code-reviewer` |

阶段审核只查该阶段的正确性和验证充分性；需求覆盖、架构边界和精简留给最终审核对全部改动做一次。

## Gate 输入

规划一致性通过后，向 `code-review` 提供当前 workflow 拥有的权威需求、稳定计划、行为来源和状态路径，以及准确 gate 名称、当前范围文件、适用规则映射和最新阶段或最终验证。直接 TDD 使用其已保存的行为来源和 `tdd-state.md`；没有的字段准确标为 `NONE`。

这些字段满足 `code-review` 的 Snapshot 输入合同，且待完成通道等于该 gate 的首轮通道时，才进入 gate。

## Gate 生命周期

1. 首轮通过 `code-review` 同时派发该 gate 的全部首轮通道。
2. 收齐一轮结果后，由主代理核实问题并批量修复。需要改变公开行为、API、安全姿态、部署或违背权威 spec 的修复先向用户确认；follow-up 不加入当前范围。缺失或改变行为、正确性或安全的修复必须在 owning behavior source 中新增或重新打开 RED -> GREEN；文档和保持行为不变的修复可以直接完成，随后运行 affected verification。
3. 冻结已通过通道。轮次尚未用完时，修复和验证后对每个未通过通道按下面的模板派发一次复核。复核只判定上一轮的 blocking findings 是否修好、修复本身有没有引入新的 blocking 问题，修复范围之外的代码不再审核。
4. 达到轮次上限时，修复全部已核实 blocker 并重新运行受影响的验证。修复和验证都成功时可以不再派发而通过，否则 gate 阻塞。轮次用尽本身不是通过条件。
5. 最终审核通过后，按 `SKILL.md` §Verification 运行该任务唯一的一次全仓基线。

## 复核模板

```text
你是只读的当前实现审核者，本轮只复核上一轮的问题。

角色：[上一轮未通过的通道]
审核：[GATE]
审核轮次：[ROUND]（复核）
全新上下文：是；fork_turns=none
仓库根目录：[REPO_ROOT]
需求来源：[SPEC_OR_REQUIREMENT_PATHS_OR_NONE]
稳定计划：[PLAN_PATH_OR_NONE]
行为来源：[TASKS_OR_OTHER_BEHAVIOR_PATHS_OR_NONE]
上一轮本通道的 blocking findings：[逐条：范围文件位置 + 失败机制]
修复范围：[修复改动的文件，以及查看这些改动的 `git diff` 命令]
当前验证：[修复后重跑的命令和结果]

逐条判定每个 finding 已修好或仍然存在，给出当前位置和证据。另外只报告修复改动自身引入的 blocking 问题。保持原生角色规定的字段顺序和准确 Status 值。
```

## 状态与恢复

运行中把 gate 名称、轮次和待完成通道写入 `Current`。一轮完成后，在修复或重新派发前把待完成集合替换为未通过通道；这是恢复路由，不是 verdict 历史。新 schema 不保存 verdict、finding、修复历史或 transcript。

阶段审核通过后，在 `tasks.md` 对应“阶段验收”标题标记 `✅`。最终审核通过后保持 `Status: active`，把 `Current` 移到 lifecycle finalization；`SKILL.md` 拥有后续完成 gate。

如果在修复完成前中断，或 findings 已不在上下文中，把当前所有待完成通道按同一轮次通过 `code-review` 重新执行一次完整 Snapshot 审核后继续。不得在同一 gate 中重新派发已冻结通道。

当所有首轮通道都已通过，或轮次上限后的全部已核实 blocker 已修复且受影响的验证通过时，gate 才完成。
