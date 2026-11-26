---
name: writing-plans
description: TDD 实施规划：用户主动调用，生成经计划审核的 tracer-bullet 实施计划和只写契约的 RED-GREEN 任务清单：接口、验证入口和每条用例的期望值，测试与实现留给执行者。
---

# 编写实施计划

开始时说明：“我会使用 writing-plans：先备妥 `spec.md`，按规模直读或分簇读正文后写出契约级计划与 `B#`，`PT lint` 与一致性通过后一次派出计划审核。”

用户可指定 `Ponytail 审核者`（`子代理` / `跨模型` / `主代理`）与 `执行者`（`子代理` / `主代理`），按 [TDD 审核者选择](../tdd/SKILL.md#ponytail-reviewer-selection) 与 [执行者选择](../tdd/SKILL.md#executor-selection) 解析，默认均 `子代理`；由 `PT init` 写入 `tasks.md` 顶部（已知自身模型名时传 `--model <模型名>`，否则用默认值）。

This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.

## 产物和职责

- 只有主代理核实仓库事实、编辑规划四文件并决定通过/受阻；`scout` 与审核子代理只读一次，不编辑文件。
- 目录沿用调用方所给路径，否则新建 `todo/<YYYY-MM-DD>/<topic>/`（`date +%F`）。
- 骨架用 `PT init <规划目录> --reviewer <...> --executor <...>`（`PT` = `python3 .claude/skills/writing-plans/scripts/plan_tasks.py`）基于 `templates/` 生成，无需另读三份模板；缺 `spec.md` 时按 [需求说明模板](../to-spec/SPEC-TEMPLATE.md) 生成。
- `state.md` 只留 `Status`、`Current`、`Blocked` 和 `Next Action`；进度标在 `tasks.md` 标题上；除四文件外仅全档可有 `holdout/`，不落盘日志或分审核报告。
- 审核面向中文用自然表达，路径、符号、命令、API 字段、包名、第三方名与状态值保留原样加反引号。

## 1. 确认需求

规划完整用户要求，不私自增设 MVP 或排除项；只读使计划可执行所需的说明、公开入口、调用方、测试和命令。仅需引入非平凡测试替身时按需读 [替身规则](../tdd/mocking.md)。

### 需求说明

读代码前先备妥 `spec.md`：已有直接用；来自 `grill-with-docs` 则将 `R###` 与已定决策整理入 `spec.md`（不重访谈，每条对应或写入「本次不做」，`OQ###` 标 `TBD`/`Blocked`）。`spec.md` 只写使用者可见结果；与仓库矛盾时改正并在交接列出。

### 代码探索

仓库正文由主代理直读（选接缝、定契约与用例期望以正文为准）；仅在需 ≥ 3 项宽泛检索或跨多模块时派廉价 `scout`。先首轮定位并按规模选路径：

- **首轮定位与索引守卫**：读改动路径就近 `AGENTS.md` 与 [任务和检查规则](references/batches-and-gates.md) `---` 前规划规则（`awk '/^---$/{exit} {print}' <规则路径>`）。仅当 `[ -d .codegraph ]` 存在时运行 `codegraph sync . --quiet && codegraph query/explore`，否则**直接**用 `ast-outline` 与 `rg` 一步定位公开入口、修改点、调用方与测试先例。

1. **单簇窄范围快速路径（全部改动落入 ≤ 1 簇、≤ 3 结果且「检查位置 + 需要修改」≤ 4 去重仓库文件，不含只读 `先读` 先例，对应 `PT lint` `改动文件=<M>`）**：
   - **第 1 轮（1 轮读齐 + 核实）**：不派 `scout`、不写空骨架、不更新中间 `state.md`。主代理并发 `ast-outline show` / 合并 `sed -n` 读齐目标符号正文与最近测试先例，`rg -l` / `ast-outline grep` 查全调用方，同轮完成下述**核实**与适用 **Module shape** 决策。
   - **第 2 轮（`PT init` + 一次落盘）**：运行 `PT init <规划目录> --reviewer <...> --executor <...>`（不覆盖 `spec.md`），随即一次性写入完整 `plan.md`、`tasks.md`（含定档与全部 `B#`）和 `state.md`，直接进 §3。

2. **大中型跨模块路径（跨多簇、改动文件 > 4 或需 ≥ 3 项宽泛全局检索）**：
   - **全局建图（1–2 轮）**：运行 `PT init` 初始化；将宽泛全量列举问题同消息并行派多个 `scout`；拆出可独立验收结果并在 `plan.md`、`tasks.md` 建骨架（`§准备怎么做` 下每结果一个空 `###`），划分为**同址簇**（每簇 ≤ 3 结果且 ≤ 4 文件，被依赖契约优先）。
   - **同址分簇读-写（每簇 2 轮，不发中间汇报）**：第 1 轮读齐本簇正文并完成**核实**与适用设计选择；第 2 轮一次落盘本簇 `plan.md` 条目（含适用 `依赖方向` 与 `接缝`）、`B#` 与 `§公共陷阱`（后写引用前契约直接看已落盘 `plan.md`）。上一簇落盘前不读下一簇；无正文依据处写 `TBD: <原因、解除方式、是否阻塞>`。

```text
你是只读的 scout 子代理，全新上下文；不派发子代理。
仓库根目录：[REPO_ROOT]
问题：列出 [一个列举型问题，如「定义或调用 X 的文件」]
锚点：[精确符号、文件名或字符串]
搜索范围：[目录列表；无限制写「整个仓库，排除 node_modules、dist、docs/」]
排除：[同名无关符号或目录]
上限：最多 [N，默认 40] 条命中；超限返回总命中数与前 N 条并标 PARTIAL。
```

`scout` 返回 `PARTIAL`、`NOT FOUND` 或拒答时，主代理自跑一次 `rg -n` 或 `ast-outline grep` 补齐，不重派。

**范围变更**：受影响结果重走本节；涉及删除、改名或改签名时，先查全调用方、引用测试与文档再改规划。

**核实**（第 1 轮完成）：

- 守卫核对：新建或移动**生产文件**、或新跨包 import（新增测试文件与同包重导出除外）运行 `rg -n '<源包>|<目标包>' .importlinter` 与 `rg -l '<源包路径>' tests/unit -g '*boundar*' -g '*decoupling*' -g '*import_contract*' -g '*public_import*'` 读命中契约（改 Harness 导出另对 `tests/fixtures/harness_public_api_snapshot.json`），结论写入 `依赖方向:`；不允许时当场调整。
- 命令核实：用 `rg -n` 在就近 `AGENTS.md` 或测试配置核实 `执行命令`、`附加检查` 与最终检查写法。

**Module shape**: 判定见 `batches-and-gates.md §档位`（已有模块内新增同族函数或可选关键字参数不算改变，不读下方 reference）。确属改变时读 [`codebase-design`](../codebase-design/SKILL.md)、[`DEEPENING.md`](../codebase-design/DEEPENING.md)（依赖类别影响设计时）及 [`DESIGN-IT-TWICE.md`](../codebase-design/DESIGN-IT-TWICE.md)（≥ 2 难逆转方案时），据调用方与现有测试定全 module、完整 interface、seam、隐藏实现、依赖分类、testing interface 与 deletion-test 结果（仅记选定方案）。难逆转接口未决且实质影响范围、公开接口、安全、发布、凭据或测试方法时询问，其余写成 `Blocked` 或 `TBD`。

全部条目与 `B#` 落盘、派过 `scout` 时列出状态（`0` 次则省略）、无依据处已标 `TBD`、适用守卫与 module-shape 已定且覆盖 `spec.md` 时，本步完成。

## 2. 编写计划和任务

遵循 §1 已读任务规则写出计划与任务（单簇快速路径已在 §1 第 2 轮落盘时，复核以下要点后直接进 §3）：

- **`plan.md`**：`§准备怎么做` 按结果只写选定做法与公开契约（不抄现状或重复 `spec.md`）；跨 `B#` 共用事实只写进 `§公共陷阱` 一次；`§验收标准` 每条 `AC#` 单一可观察断言；`§最终检查` 按任务规则 `§检查` 分层（轻档只列受影响检查，`pnpm typecheck` 覆盖改动的生产与测试文件），验收场景逐条覆盖 `spec.md`「完成后的样子」并标 `B#`。规划期不改生产代码。
- **`tasks.md`**：各字段只写事实与契约（每项一行），`当前失败原因` 与 `需要修改` 严格各一句；`验证入口` 选稳定公开接口，`用例` 期望取独立字面量（否定配正例）；全写完后按 `§档位` 定档，全档仅对命中 `§检查` 高风险判据的 `AC#` 合并写入 `holdout/`。

任务规则 `§完成条件` 成立且适用 module-shape 决策足以直接开工 RED 时，本步完成。

## 3. 核对一致性

先运行 `PT lint <规划目录>` 修正至退出码 0（确定性校验结构、字段、覆盖、档位、`holdout/`、引用与轻档检查范围并输出 `summary:`），再核对纯语义项（有 grill 文件时逐条 `R###` 对照）：

- **需求忠实**：请求、`spec.md`、`plan.md` 与 `tasks.md` 无遗漏、矛盾、虚构、暗中排除或未决选择，职责不串位，分阶段理由非按技术层切分。
- **语义表达**：`AC#` 为单一可观察断言且无内部黑话；命中留出判据的 `AC#` 已合并写入 `holdout/`；搜索型 RED 已实跑一次；`tasks.md` 顶部选择与用户指定一致。

## 4. 运行计划审核

`PT lint` exit 0 后运行 `PT review-prompt <规划目录> --repo-root <仓库根目录>` 生成预填充 prompt，在一条消息里并行派出只读审核者，**不设再派发**（仅出现恢复或阻塞条款疑问时按需读 [计划审核规则](plan-document-reviewer-prompt.md)）：

- **轻档**：只派 1 个执行模型（默认 `sonnet`）的 `执行者探针`（0 个 Opus 子代理）。
- **全档**：派 1 个原生 Opus `critic`（0 次读仓）+ 1 个执行模型 `执行者探针`；`architect触发=是` 或命中边界/架构条件时同消息加派原生 Opus `architect`。

`执行者探针` 末尾固定输出 `TOTAL: <n> findings`。收到全部返回后主代理逐条核实并一次修正收口，重跑 `PT lint` 与守卫核对至通过（或记阻塞入 `state.md`），本步完成。

## 5. 交接

报告四个文件路径、档位、Ponytail 审核者、是否分阶段、计划审核状态、最终检查、阻碍及 `plan.md`/`tasks.md` 行数。通过后保持 `Status: active`，设 `Current` 与 `Next Action` 为首个 `B# | RED`，附可直接执行的 `$tdd <规划目录>`（执行者为 `子代理` 时留在规划模型；为 `主代理` 时可提示 `/model sonnet` 按需咨询 advisor）。
