---
name: code-review
description: 用户显式调用的当前实现 Snapshot 审核，可审核工作树、相对固定点的分支或某个 PR，按需求、仓库规则、架构、正确性和简化风险给出四个独立通道的证据化结论，并可按要求把结论发布到 PR。
disable-model-invocation: true
---

# 当前实现审核

执行一次只读的当前实现审核。独立 `$code-review` 默认审核全部四个通道；TDD gate 可以把本文件作为单轮审核原语，只派发该轮待完成通道。

## Snapshot

**Snapshot** 是一次审核的完整当前状态证据：

- 权威需求和行为来源；
- 范围内全部修改、新增和删除文件；
- 这些文件的当前内容、当前差异以及证明影响所需的调用方；
- 每个范围文件适用的仓库规则和就近契约；
- 当前测试与最新验证结果。

当前 `git status`、工作树 diff 和暂存区 diff 只用于组装或核对 Snapshot。审核依据止于当前状态；commit、作者、分支演进、PR 演进及其叙事不属于 Snapshot。不要运行 `git log`、`git blame` 或面向历史 commit 的 `git show`，也不从 commit message 或 Git/PR 历史发现、补充或扩大需求。

只有当问题由范围内变化引入或显著恶化，或者 Snapshot 没有交付已接受需求时，才形成 finding。未修改代码可以作为影响证据，但其无关既有问题不进入审核结论。

## 输入

主代理在派发前装配以下字段：

```text
审核：[阶段审核：<准确阶段标题>|最终审核|独立代码审核]
审核轮次：[ROUND]
需求来源：[SPEC_OR_REQUIREMENT_PATHS_OR_NONE]
稳定计划：[PLAN_PATH_OR_NONE]
行为来源：[TASKS_OR_OTHER_BEHAVIOR_PATHS_OR_NONE]
状态：[STATE_PATH_OR_NONE]
范围文件：[MODIFIED_ADDED_DELETED_FILES]
规则映射：[FILE -> APPLICABLE_AGENTS_README_CONTRACT_PATHS]
当前验证：[COMMANDS_AND_RESULTS_OR_NONE]
待完成通道：[LANES]
```

独立审核优先使用用户给定范围。未给范围时，用 `git status --short`、`git diff --name-only`、`git diff --cached --name-only` 和 `git ls-files --others --exclude-standard` 组装当前工作树 Snapshot；结果为空时要求用户提供审核范围，不以历史比较猜测范围。

**固定点范围**：用户给出固定点（`main`、tag、SHA、`HEAD~3`）时，先 `git rev-parse` 确认可解析，范围文件取 `git diff --name-only <固定点>...HEAD`（三点，相对 merge-base），diff 为空即停止。这只是范围装配，审核对象仍是这些文件的当前内容。

**PR 范围**：用户给出 `PR #n` 时，用 `gh pr view n --json author,closingIssuesReferences,url` 取元数据，范围文件取 `gh pr diff n --name-only`；`git fetch origin pull/<n>/head && git worktree add --detach <tmp> FETCH_HEAD` 后在 `<tmp>` 审核，结束时 `git worktree remove <tmp>`。需求来源按 `docs/agents/issue-tracker.md` 读取 `closingIssuesReferences` 中的 issue 及用户额外给出的 spec；PR 正文只作为导航，不作为需求依据。当前验证取 `gh pr checks n` 的结果，并在 worktree 内重跑范围所需的最小检查。

为每个范围文件读取适用的根与就近 `AGENTS.md`，并按其中指针补充当前审核需要的 README 或契约。TDD gate 直接使用其已确认的 `spec.md`、`plan.md`、行为来源、状态、范围文件和最新验证，不重复发现 spec。需求来源为 `NONE` 时，只依据当前公开契约、行为来源和测试审核可证明的行为，并在 Spec 通道的验证说明中明确未评估未提供的需求。

范围文件、规则映射和当前验证均已填写，所有路径存在或被准确标为 `NONE`，才算输入完整。

## 单轮协议

1. 独立审核把四个通道都列为待完成；TDD caller 传入该轮尚未冻结的通道。
2. 使用 `fork_turns="none"` 把所有待完成通道作为全新的原生子代理同时派发，然后再等待结果。只使用配置的 `critic`、`architect`、`code-reviewer` 和 `code-simplifier`；角色不可用时本轮阻塞，不用通用代理或主代理模拟。
3. 每个子代理只读。它只接收下面的派发模板、一个准确 role lens 和该分支需要的 reference；不接收 artifact 正文、运行过程、其他通道结论或历史 finding。
4. 收齐所有已派发通道的最终消息。角色不匹配、尝试写文件、缺少最终消息或状态值非法都使该通道不通过。
5. 主代理用 Snapshot 核实全部 material findings，合并相同 root cause，但保留来源通道和每个通道的独立 verdict。证据冲突无法解决时，本轮不通过。
6. 返回各通道 verdict、全部 blocking findings、每个通道最多三个 non-blocking findings，以及 Snapshot 覆盖与验证摘要。不要生成总分，也不要让一个通道的通过抵消另一个通道的不通过。

## 派发模板

```text
你是只读的原生当前实现审核者。

角色：[critic|architect|code-reviewer|code-simplifier]
审核：[GATE]
审核轮次：[ROUND]
全新上下文：是；fork_turns=none
仓库根目录：[REPO_ROOT]
审核合同：[CODE_REVIEW_SKILL_PATH]
需求来源：[SPEC_OR_REQUIREMENT_PATHS_OR_NONE]
稳定计划：[PLAN_PATH_OR_NONE]
行为来源：[TASKS_OR_OTHER_BEHAVIOR_PATHS_OR_NONE]
状态：[STATE_PATH_OR_NONE]
范围文件：[SCOPE_FILES]
规则映射：[RULE_MAP]
当前验证：[VERIFICATION]
分支参考：[ROLE_REFERENCE_OR_NONE]
主要检查方向：[EXACTLY_ONE_ROLE_LENS]

完整读取审核合同和主要检查方向要求的分支参考。只以 Snapshot 为审核对象；读取相关调用方只为证明范围内变化的影响。

完成主要检查方向。其他方向只上报重要问题并标为 [cross-lane]，不展开轻微意见。每个 finding 必须给出范围文件位置、当前失败机制或成本、对应需求或仓库规则证据，以及不扩大 accepted scope 的最小修复方向。仅有偏好、smell 名称、历史叙事或无关既有问题时不形成 finding。

保持原生角色规定的字段顺序、分类、严重程度和准确 Status 值。返回全部 blocking findings、最多三个单行 non-blocking findings，并在原生 Verification 字段中简述检查过的 Snapshot 文件、规则和验证结果。
```

## 通道

### `critic` — Spec

检查 accepted scope 是否完整交付，重点寻找遗漏、部分实现、矛盾、错误行为、静默 scope creep 和未解决风险。阶段审核只判断该阶段已接受行为；最终审核判断全部 in-scope 行为。

### `code-reviewer` — Standards + Correctness

检查规则映射、逻辑、正确性、安全、错误处理、公开行为测试、独立 oracle 和验证充分性。Spec 的重要遗漏标为 `cross-lane`，不重复生成完整需求覆盖报告。

### `architect` — Architecture

检查 module、公开 interface、seam placement、dependency direction、调用方和测试边界。确认实现与测试穿过选定 seam，阻塞为测试扩大的接口、test-only production hook、pass-through module 或违反当前边界的依赖。

### `code-simplifier` — Smells + Simplicity

检查 Snapshot 新增或显著恶化的复杂度、重复、无用抽象、依赖、兼容路径和测试脚手架，不削弱 accepted behavior。仅此通道读取 [smell baseline](references/smell-baseline.md)。

## 结论归一

| 通道 | 通过 | 不通过 |
| --- | --- | --- |
| `critic` | `OKAY` 且无 blocking finding | `REJECT` 或任一 blocking finding |
| `architect` | `CLEAR`，或无 blocking finding 的 `WATCH` | `BLOCK` 或任一 blocking finding |
| `code-reviewer` | `APPROVE`，或无 critical/high/blocking/requested-change finding 的 `COMMENT` | `REQUEST CHANGES` 或任一前述 finding |
| `code-simplifier` | `Pass`，或无 blocking finding 的 `Findings` | `Blocked` 或任一 blocking finding |

`blocking` 表示 accepted behavior、正确性、安全、架构边界或必需验证不足；`code-simplifier` 通道另把 Snapshot 新增的、违反仓库精简硬规则的冗余（不该存在的代码、重做已有 helper 或依赖能力、无调用方的抽象或选项、需同步修改的近似副本、兼容或回退路径）判为 blocking；`non-blocking` 表示不威胁 accepted behavior 的当前维护成本；`follow-up` 属于本次范围外，不加入当前任务。

一次审核完成必须同时满足：每个范围文件被适当通道覆盖；每个待完成通道返回合法 verdict；每个 blocking finding 都有 Snapshot 位置和需求、规则或失败机制证据；Spec 与 Standards/Correctness verdict 保持独立；主代理核实全部 material findings；无关既有问题和 Git 历史没有进入结论。

## 发布到 PR

只有审核对象是 PR 且用户明确要求发布时才写 GitHub。`author.login` 等于 `gh api user --jq .login` 即为自己的 PR；`gh pr checks n` 有 failing 时不用 `--approve`。把每个通道的 verdict、全部 blocking findings 和 non-blocking findings 按通道分节写入临时 Markdown，经 `--body-file` 提交：

- 自己的 PR：`gh pr review n --comment --body-file <path>`（GitHub 不允许作者批准或驳回自己的 PR）。
- 他人的 PR：全部通道通过用 `--approve`，否则用 `--request-changes`。

不要在正文里合成总分；是否合并仍由 [`tdd/git-and-pr-lifecycle.md`](../tdd/git-and-pr-lifecycle.md) 的 Merge 节决定。
