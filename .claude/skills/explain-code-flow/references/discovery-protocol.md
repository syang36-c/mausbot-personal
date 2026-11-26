# Discovery Protocol

Use this protocol to discover real code flow before writing a note. The goal is to understand a reader-facing workflow, not to list files.

## Scope First

- Identify the target path, requested topic, and output mode: flow explanation, or flow explanation with external context.
- Read path-local instructions before source files when they exist.
- Treat the selected path as the subject. External callers, tests, docs, and routes are supporting evidence for triggers, contracts, and visible behavior, not the main narrative.
- Translate the subject into a human workflow question early: "用户做了什么？系统接下来做什么？数据和状态怎么变化？"

## Folder Or Module Pass

For folders and feature modules:

1. Inventory the target recursively.
2. Summarize every first-level subfolder by workflow responsibility in reader-facing language.
3. Inspect each source file inside the target at least by outline/digest or targeted read.
4. Skip only generated, vendor, binary, lock, fixture, or build output files; note the skip only if it affects confidence.
5. Identify entry points inside the target before reading outside callers.
6. Read outside callers only when they prove reachability, trigger conditions, permission context, user-visible behavior, or a boundary.
7. Decide the submodule diagram set before drafting: each listed submodule/subflow needs its own Mermaid diagram, and each diagram must be more detailed than the overall flow.
8. When there are many tiny helper files, group them into reader-facing subflows. Do not list a helper as a submodule unless you can explain its trigger, internal sequence, state change, output, and downstream consumer.

## Flow Discovery Questions

Answer these before drafting:

- Trigger: who or what starts the flow?
- User/system action: what did the user, Agent, API caller, background job, CLI, or external system do?
- Input: what data, config, session, permission, file, message, or context enters?
- Branching: what validation, feature flag, type, status, scope, or permission chooses the path?
- Transformation: how does the data change shape?
- State: what memory, transaction, task state, cache, index, object store, database, file, queue, or external system changes?
- Output: what does the caller, user, frontend, Agent, background job, or external system see?
- Subflows: which child modules or stages have their own trigger, input, output, and state change?
- Submodule diagrams: for each child module or grouped subflow, what Mermaid diagram will show its internal trigger, branch, transformation, state write, output, and failure/empty branch?
- Observable behavior: what can be seen in response payloads, UI state, stream events, task status, logs, files, indexes, or stored records?
- Failure/empty behavior: what happens for invalid input, empty result, duplicate call, timeout, partial failure, cancellation, cleanup, rollback, and unsupported operations?
- Boundary: what is not wired, not implemented, not verified, or only guaranteed outside the selected source?

## Tool Use

- Prefer `ast-outline`, `rg`, file tree inspection, and targeted reads before full-file reads.
- Use CodeGraph when call paths, render paths, or cross-file links are unclear.
- Use tests to understand intended contracts, but do not treat tests as proof that production code currently behaves that way unless the source path is also verified.
- Compare existing docs only after reading current source; stale docs can guide questions, not replace inspection.
- Keep a private list of candidate code references while reading. Only the few locations needed to verify the final explanation should appear in the note.

## Stop Condition

Stop reading when you can explain the selected target's overall flow, every listed submodule/subflow with its own Mermaid-worthy internal sequence, data inputs and outputs, state changes, observable failure/empty behavior, current boundaries, and a short list of reference code positions.
