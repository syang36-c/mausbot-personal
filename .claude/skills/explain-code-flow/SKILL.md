---
name: explain-code-flow
description: Generate Chinese-first, reader-friendly Markdown flow explanations for people who do not read code comfortably, including vibe-coding developers. Use when the user asks to understand a file, folder, module, feature, route, tool, workflow artifact, "主要流程", "整体流程", "子模块流程", "数据流", "状态变化", Mermaid walkthrough, or future-maintainer explanation. Focus on user actions, system actions, data movement, inputs/outputs, state changes, observable behavior, dependencies, and a few necessary reference code locations. Do not use as a bug diagnosis, root-cause analysis, architecture review, refactor proposal, or implementation plan unless a separate explicit request asks for that work.
---

# Explain Code Flow

## Output Goal

Create one evidence-backed Markdown note that helps a non-expert reader understand what happens in a repo-local workflow without forcing them through file names and functions. The note should answer:

- What does the user, Agent, API caller, background job, or external system do first?
- What does the system do next, step by step?
- What enters each step, what leaves each step, and how does the data change shape?
- For each meaningful submodule or subflow, what is its own trigger, internal sequence, branch, output, and state change?
- Which memory, task, cache, index, object store, database, file, queue, or external state changes?
- What can the user or caller observe on success, empty result, invalid input, partial failure, timeout, cancellation, duplicate call, or unsupported operation?
- Which few code locations are worth opening only if the reader wants to verify the explanation?

Use the user's requested language. When the user writes in Chinese or gives no language preference, write the note, filename, title, Mermaid labels, table headings, uncertainty notes, and reference-code explanations in Chinese.

Default to local source evidence. Add external best-practice context only when the user asks for "最佳实践", "别人怎么做", standards, official guidance, or current recommendations. Keep that context informational; do not turn it into diagnosis, repair advice, architecture review, or a refactor plan inside this skill.

## Bundled Resources

- Use `assets/templates/flow-research-note.md` as the default output skeleton.
- Read `references/output-conventions.md` when choosing output path, filename, title language, or date.
- Read `references/discovery-protocol.md` before inspecting folders, feature modules, routes, tools, or multi-file flows.
- Read `references/evidence-rules.md` before writing source-backed claims, uncertainty, failure behavior, or boundaries.
- Read `references/best-practice-research.md` only when the user asks for external best practices, "别人怎么做", version-aware guidance, standards, or current recommendations.
- Read `references/quality-checklist.md` before finalizing substantial notes.

## Workflow

1. Classify the request.
   - **Flow explanation**: explain current repo-local behavior from source.
   - **Flow explanation with external context**: explain current behavior first, then add requested official/upstream/common-practice context.
   - If the request is only about one function or file, keep scope narrow but still explain visible trigger, inputs, outputs, state changes, and callers.
   - If the user asks for bug diagnosis, root cause, fix options, architecture review, or a refactor plan, say that this skill can first produce the flow map; use a separate diagnosis/review/planning workflow for conclusions or changes.
2. Choose paths and outputs.
   - If the user gives an output path, use it.
   - Otherwise use `references/output-conventions.md`.
   - For normal use, produce one Markdown file; do not scatter separate diagrams, raw logs, or source inventories unless explicitly requested.
3. Discover the local flow.
   - Follow `references/discovery-protocol.md`.
   - Inspect the target path before outside callers.
   - For folders/modules, inventory and outline the target recursively before reading external routes, tests, docs, or call sites.
   - Stop only when you can explain the visible workflows, data inputs/outputs, persistence, failure/empty states, boundaries, and external reachability.
4. Separate facts from interpretation.
   - Follow `references/evidence-rules.md`.
   - Treat source code as the authority for current behavior.
   - Treat old docs, tests, and external callers as context unless they prove reachability or intended contracts.
   - Do not invent behavior, supported features, retries, idempotency, validation, or persistence.
5. Build a reader-facing flow narrative.
   - Identify the overall workflow before submodule details.
   - Treat the top-level Mermaid diagram as an overview only: it should show the main trigger, major branches, data/state handoff, and final observable result.
   - For each distinct submodule or subflow that appears in the `子模块流程` section, include its own Mermaid diagram plus a short explanation. Do not replace submodule diagrams with a table.
   - Make submodule diagrams more detailed than the top-level diagram: show the submodule's own trigger, validation/branching, internal sequence, output, state change, downstream consumer, and observable result.
   - If a folder has many tiny helper files, group them into reader-facing subflows. Every listed subflow or group still needs its own Mermaid diagram and explanation; do not list a subflow that has no diagram.
   - Translate code concepts into business/process wording first. Keep English technical terms only when they are natural domain terms, such as `chunk`, `retrieve`, `embedding`, `token`, or `session`.
6. Write the flow note.
   - Start from `assets/templates/flow-research-note.md`.
   - Use this order by default: overall flow overview -> output-language overall Mermaid flowchart -> phase-by-phase explanation -> submodule flows with one Mermaid diagram and explanation per listed subflow -> key data/state changes -> observable failure/empty behaviors -> optional external context -> reference code locations.
   - Use actions, data movement, state changes, and caller-visible results as the main narrative.
   - Use Mermaid for the overall workflow and for every listed submodule/subflow. Each diagram must clarify actual workflow, data flow, branch, or system action.
   - Use phase tables with columns ordered as `阶段 | 用户/外部触发 | 系统做什么 | 输入 | 输出 | 状态变化 | 可观察现象`.
   - Put source paths only in `参考代码位置` or very short evidence notes when omitting them would make the claim hard to verify.
   - Do not organize the note as a function-by-function, class-by-class, or file-by-file inventory.
   - Do not include a standalone "哪些文件负责哪些事" section by default.
7. Add external best-practice context only when requested.
   - Follow `references/best-practice-research.md`.
   - Prefer official docs, upstream docs, standards, release notes, and maintainer guidance.
   - Include source URLs for external claims.
   - Keep repo-local facts and external guidance in separate columns or paragraphs.
   - If external research cannot be completed, say so explicitly and keep the flow explanation local-only.
   - Do not add fix plans, refactor options, or architecture recommendations unless another skill/workflow is explicitly invoked for that.
8. Verify the output.
   - Check that the Markdown file exists.
   - Check path, filename, title language, and date against the user request or `references/output-conventions.md`.
   - Check the note against `references/quality-checklist.md`.
   - If external research was used, verify every material external claim has a URL and version/date context when available.

## Writing Rules

- Write for people who understand product intent but may not comfortably read source code.
- Use a cognitive funnel: whole workflow first, output-language overall Mermaid map second, phase details third, detailed submodule Mermaid maps fourth, data/state details fifth, reference code positions last.
- Prefer concrete process language: "接收上传文件", "解析成片段", "写入向量索引", "按 scope 检索", "返回证据结果".
- Start each substantial workflow section with a dense 1-2 sentence summary: trigger, validation/branch, data transformation, state write, caller-visible result.
- Use tables when they make scanning faster; use prose when a table would hide causality.
- Mermaid node labels must describe human-readable actions, business events, data movement, decisions, or system effects in the output language. Do not make English function names, class names, file names, module names, schema names, or variable-like aliases the primary diagram labels.
- Submodule Mermaid diagrams must not repeat the overall architecture at smaller scale. They must zoom into the selected submodule's internal steps, local state changes, error/empty branches, and handoff to the next subflow.
- After every submodule Mermaid diagram, add a short explanation in prose or a compact table that states: trigger/input, key branch, state change, output, downstream consumer, and observable result.
- Avoid raw source paths in the main narrative. If code location is necessary, keep it sparse, usually 3-8 entries in `参考代码位置`.
- Explain where a reader should look when "something seems wrong" by naming the stage, input/output, state, and observable symptom. Do not infer root cause, diagnose bugs, or propose fixes unless explicitly requested through another workflow.
- Explain uncertainty directly. Use `## 不确定点` only when something cannot be verified from source or requested research.
- Keep the skill informational: flows, key links, data changes, dependencies, observable behavior, and necessary code entry points.
