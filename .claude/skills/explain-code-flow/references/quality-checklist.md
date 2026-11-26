# Flow Research Note Quality Checklist

Use this checklist before finalizing the generated Markdown note.

## Scope And Discovery

- The target path/topic and output mode are clear: flow explanation, or flow explanation with external context.
- For a folder/module, the target was recursively inventoried before outside callers were treated as context.
- Main entry points, triggers, and external callers are separated from the target's internal behavior.
- Generated/vendor/binary/build files were skipped only when irrelevant.
- The note does not stop at `__init__`, README, one central file, or stale docs when visible source files define behavior.

## Flow Understanding

- The first screen answers: user/external action, input, first decision, data transformation, state write, caller-visible output, and most important boundary.
- The note explains both overall flow and submodule/subflow responsibilities when the target has multiple moving parts.
- The top-level Mermaid diagram is an overview only; it does not pretend to cover every submodule's internal sequence.
- Every submodule/subflow listed under `子模块流程` has its own Mermaid diagram and a short explanation after the diagram.
- Submodule Mermaid diagrams are more detailed than the top-level overview and show local trigger, branch, transformation, state change, output, downstream handoff, and failure/empty path when present.
- No submodule is listed only in a table without a diagram. If a helper is too small for its own diagram, it is grouped into a reader-facing subflow instead of being listed separately.
- Main workflow tables use this column order: `阶段 | 用户/外部触发 | 系统做什么 | 输入 | 输出 | 状态变化 | 可观察现象`.
- `系统做什么` cells include validation or branching, transformation, and downstream consumer when known.
- `输入` and `输出` cells are concrete enough for a non-expert reader to follow data movement.
- `状态变化` cells name before/after state, persisted records, queue/cache/index/object-store changes, temporary files, cleanup, rollback, or explicitly say no persistent state changes.
- Separate workflow sections exist only for genuinely distinct trigger/result paths.
- Section titles and subflow names use reader-facing language; they do not use generic labels such as "流程一", "阶段一", or "模块一".

## Evidence

- Every important behavior claim is traceable through the short `参考代码位置` section or a rare inline evidence note.
- Current source is treated as the authority for current behavior.
- Tests, docs, routes, and callers are cited only as contract/reachability/context unless source confirms behavior.
- The note does not include a raw "files read" appendix by default.
- The note does not include a standalone "哪些文件负责哪些事" section unless explicitly requested.
- The note is not organized as function-by-function, class-by-class, or file-by-file inventory.
- Raw paths do not dominate the main narrative.

## Diagrams And Readability

- Mermaid appears only when it clarifies a real flow or structure.
- Every generated note includes a top-level Mermaid overview flowchart.
- Folder/module notes include submodule Mermaid diagrams for every listed submodule or grouped subflow.
- Submodule diagrams zoom into the selected submodule's own internal work instead of repeating the overall architecture with different labels.
- Each submodule Mermaid diagram has been compared against the top-level diagram; reject diagrams that are only the same boxes with renamed labels.
- Each submodule diagram is followed by prose or a compact table that explains trigger/input, key branch, data change, state change, output/downstream, and observable result.
- Node labels describe user actions, system actions, data movement, decisions, or observable results in the output language; they are not bare file names, function names, schemas, or variable-like aliases.
- Chinese is the default for titles, headings, table labels, Mermaid labels, and prose when the user writes Chinese or gives no language preference.
- English terms appear only when they are natural technical/domain terms, such as chunk, retrieve, embedding, token, or session.
- Tables improve scanning rather than hiding causality.
- Paragraphs are short, direct, and process-focused.
- Optional sections that do not help this request are deleted.

## Failure And Boundaries

- Failure/empty behavior is readable and grouped by scenario.
- Invalid input, empty result, timeout, partial failure, duplicate/idempotent call, cancellation, cleanup/rollback, and unsupported operation are covered when present in source.
- Failure rows include observable symptom, likely stage, source-confirmed system behavior, and what remains unverified.
- Boundaries include current coverage, missing/unverified part, user/caller impact, and how to continue verification or expand the investigation next time.
- Real source-code limitations are recorded as limitations, not turned into recommendations, root causes, or supported behavior.

## Best-Practice Research

Use this section only when external research was requested.

- Repo-local facts and external guidance are separated.
- Official/upstream/standard sources are preferred over third-party summaries.
- External claims include URLs and version/date context when available.
- The note flags stale, conflicting, undocumented, or version-mismatched evidence.
- The context table states whether each external practice applies directly, partially, or only as background.
- The note does not turn external differences into diagnosis, repair advice, architecture review, or refactor options.

## Output

- Output path, filename, title language, and date follow the user request or `references/output-conventions.md`.
- The final note is a Markdown file.
- `参考代码位置` is short and useful rather than a file inventory.
- If uncertainty remains, `## 不确定点` is present and specific; otherwise it is deleted.
