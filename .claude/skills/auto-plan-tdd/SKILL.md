---
name: auto-plan-tdd
description: 确保本地需求说明存在，生成经审核的实施计划和 RED-GREEN 任务，然后按 TDD 完整执行并保留精简恢复状态。用户要求 $auto-plan-tdd、自动写计划并按 TDD 执行或防上下文污染时使用。
---

# 自动规划并按 TDD 执行

协调 `../writing-plans/SKILL.md` 和 `../tdd/SKILL.md`，不重复需求、任务、审核历史或运行证据。

开始时说明：“我会使用 auto-plan-tdd skill：先确保本地需求说明，主代理按结果逐个查证仓库后编写实施计划和只写契约的 RED-GREEN 任务，完成计划审核后由执行者（默认 sonnet 子代理）按 TDD 分批执行；显式阶段和最终结果继续经过独立审核，state 只保存恢复位置。”

This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.

## 范围

完成用户要求的全部可交付结果。除非用户或需求说明明确规定，不自行增加 MVP、后续版本或排除项。每次 GREEN 保持最小，但不能缩减已接受范围。

## Module shape 所有权

Module shape is settled by `writing-plans` and consumed by `tdd`; this coordinator does not reopen or duplicate that decision.

规划完成意味着所有影响 module shape 的选择已经确定，或 `state.md` 明确记录一个阻塞。coordinator 不直接加载共享 module-shape reference，也不复制其 glossary、dependency categories、adapter discipline 或 alternative-interface 流程。

## Git 与可选 PR 编排

- 计划审核通过后进入 `tdd` 的分支/worktree 生命周期；本 skill 不重复 Git 命令。
- 用户要求 PR 时，本次 `spec.md` 的所有 `B#`、阶段修正和最终修正进入同一个 PR。
- 恢复时先使用当前工作树和分支；仅在用户要求 PR 工作时使用 `gh pr view` 找回同一任务的开放 PR。不在 `state.md` 保存 PR URL、commit、checks 或历史。

## 文件

在 `todo/<YYYY-MM-DD>/<topic>/` 创建一个未使用过的目录：

- `spec.md`：一致性核对通过后的需求来源；
- `plan.md`：已选择的实现办法、`AC#` 和最终检查；
- `tasks.md`：按顺序排列的 `B#` RED-GREEN 任务，必要时包含显式阶段；
- `state.md`：从 `../writing-plans/templates/STATE-TEMPLATE.zh.md` 初始化的精简恢复位置。

四个文件都由主代理负责。不创建重复 TDD 状态、审核日志、证据索引、标记文件、运行 ID、NDJSON 日志、检查点或分审核者报告。

新运行的 `state.md` 只保留 `Status`、`Current`、`Blocked` 和 `Next Action`。命令输出、RED/GREEN 证据、审核结论、问题和历史都不写入。`tasks.md` 是唯一执行顺序来源；`B#` 和显式阶段的 `✅` 只标在对应标题上。

## 审核

- 计划审核使用 `writing-plans`。一次连续尝试中同时派发该档位的全部通道，然后等待全部结果。派发、重试、设计级修正的一次再派发和修正后重跑的检查，以 `writing-plans` §4 及其计划审核规则为准。
- 显式阶段完成后的阶段审核和全部任务与最终检查完成后的最终审核，按 [independent-review.md](../tdd/independent-review.md) 的 Gate 生命周期执行。

审核运行时把名称、轮次和待完成通道写入 `Current`。计划审核通过由 `Current` 离开规划状态表示；阶段审核通过后在“阶段验收”标题标记 `✅`；最终审核通过后进入 `tdd` 的生命周期收尾流程。纯本地任务可在本地收尾门通过后写入 `Status: complete`；用户要求 PR 时，仍需最新 checks 和 Ready 门通过。不保存审核者结论或问题列表。

## 执行

1. 创建目录并用 `Status: active` 初始化 `state.md`，写明当前规划动作、无阻碍和一个下一步。
2. 使用已有需求说明，或者根据请求或 `grill-with-docs` 的 grill 文件生成 `spec.md`。从仓库证据选择成本最低的稳定公开验证入口；只有不同选择会实质改变结果时才询问。
3. 使用原始请求和四个准确文件路径运行 `writing-plans`。主代理编写规划文件、核对请求与三份规划文档的一致性，并完成计划审核。所有影响 module shape 的选择已经确定时才算规划通过；存在未解决选择时写入具体阻碍并停止。`执行者` 为 `主代理` 且用户指定了与当前模型不同的执行模型时，规划通过后把 `Next Action` 写成 `切换到 <模型> 后运行 $tdd <目录>`，报告交接并结束本轮；其余情况继续第 4 步。
4. 规划通过后完整读取 `../tdd/SKILL.md`，按其 Git and PR Lifecycle 完成分支/worktree 检查，再把 `Current` 指向第一个 `B# | RED`，按 tdd 的 Executor Selection 派发执行批次（`执行者` 为 `主代理` 时自己执行），`B#` 按 RED → GREEN → Ponytail 审核顺序逐个完成，RED 按 `B#` 的 `用例` 写测试。进入第一个 RED 前确认 `plan.md` 已确定所需 public interface 和 seam；`tdd` 消费这些决定，不重新设计。每项行为先观察有效 RED，再完成最小 GREEN，并让同一条目标命令通过。
5. 只在进入 `B#`、RED 转 GREEN、GREEN 完成、进入或完成 Ponytail 审核、进入或完成审核 gate、以及受阻或全部完成时更新状态。GREEN 通过且 tdd 的 Ponytail 审核步骤完成后才在 `B#` 标题的 `###` 后标记 `✅`。
6. `tasks.md` 有显式阶段时，在该阶段最后一个 `B#` 后运行“阶段验收”和阶段审核，通过后按 tdd 完成阶段提交，才能进入下一阶段。涉及行为、正确性或安全的审核修正必须重新打开或增加 RED-GREEN 任务，然后重跑阶段检查。review 发现 module-shape 缺陷时重新打开 planning 或对应 RED-GREEN source，由其所有者修正，不在 coordinator 中设计。
7. 所有 `B#` 和显式阶段通过后，运行 `plan.md` 中全新的最终检查，再运行最终审核。两者都通过后，按 `tdd` 完成本地提交；仅在用户明确要求时 push 或进入 Draft PR、远端 checks 和 Ready 门。对应收尾门通过后写入 `Status: complete` 和 `Next Action: 无；实现和验证已完成。`
8. 无法继续时写入 `Status: blocked`、一个具体原因和一个解除阻碍的下一步。

## 恢复

读取 `state.md`，检查 `git status`、当前分支和当前差异；仅在用户要求 PR 工作时检查 `gh pr view`，再确定实际任务来源。新运行从 `plan.md` 消费已确定的 module shape，从 `tasks.md` 的 `✅` 判断已完成 `B#` 和阶段审核，不重新推导 architecture；阶段提交之后是新开会话的合适位置，新会话按本节恢复；标记或保存状态与工作树冲突时，以工作树和命令结果为准。

主线程只保留决定、精简验证摘要、当前阻碍和下一步。审核请求遵循对应规则，除此之外只传文件路径、当前审核、改动文件、最新检查和角色限制。
