---
description: "grill-with-docs main-agent grill record template"
---

# Grill: [计划 / 设计主题]

**Input**: 用户原始计划、问题追问记录、代码/文档核对结果、术语与决策记录。

**Output**: `todo/<YYYY-MM-DD>/grill-with-docs-[topic]-grill.md`

**Owner**: 主代理生成并写入。此 workflow 只产出本 grill 文档，不生成 plan 文档。

## Original Plan

[用一小段中文记录用户最初方案。]

## Questions & Answers

`Q001` is mandatory and must contain an actual user answer before this grill file can be created. The main agent's recommended answer cannot substitute for the user answer. `Q001` cannot have `Result = Open`; `Open` is allowed only for follow-up questions after `Q001` has actual user feedback.

Preserve the user's substantive wording and level of detail in `Q###` records. Compress repetition or transcript noise, but correct only verified errors and cite the correction under `Code & Docs Cross-Checks`, `Decisions & Trade-Offs`, or `Actionable Record Items`.

| ID | Question | Recommended Answer | User Answer | Result |
| --- | --- | --- | --- | --- |
| Q001 | [提出的问题] | [主代理推荐答案] | [用户回答] | Confirmed / Revised |
| Q002 | [可选的后续问题] | [主代理推荐答案] | [用户回答；若用户明确延期，记录延期原话或摘要] | Confirmed / Revised / Open |

## Clarified Design

[记录追问后确认的设计形态、边界、入口、数据流、用户可见行为和不做的事情。]

## Domain Terms

| Term | Meaning | Notes |
| --- | --- | --- |
| [术语] | [确认后的定义] | [避免词 / 边界说明] |

## Code & Docs Cross-Checks

For material code/docs claims, use `path:line` evidence where available. For dynamic evidence, record the exact command and key output. If evidence cannot be located, write `Unknown` and the reason.

| ID | Claim | Evidence | Result |
| --- | --- | --- | --- |
| C001 | [用户或计划声称的行为] | [`path:line` / exact command + key output / Unknown: reason] | Matches / Contradicts / Unknown |

## Decisions & Trade-Offs

| ID | Decision | Why | Alternatives |
| --- | --- | --- | --- |
| D001 | [确认的决策] | [选择原因] | [被拒绝方案] |

## Open Questions & Risks

| ID | Item | Owner | Impact | Needed To Resolve |
| --- | --- | --- | --- | --- |
| OQ001 | [未解决问题或风险；没有则写 None] | User / Agent / External | [影响] | [下一步] |

## Actionable Record Items

Every item that should guide a future follow-up, implementation plan, verification step, explicit non-task, or blocker must have a stable `R###` ID. This workflow does not generate a plan file; `R###` IDs preserve traceability for future work.

| ID | Source | Actionable Record Item | Expected Follow-Up Treatment |
| --- | --- | --- | --- |
| R001 | Q001 / C001 / D001 / OQ001 | [可执行结论、决策、验证要求或待确认风险] | Future Task / Verification / No Action / Blocker |

## Follow-Up Notes

[写明后续实现、计划或人工决策必须保留的约束、禁止事项、优先级、MVP 边界和特殊验证要求。没有则写 None。]
