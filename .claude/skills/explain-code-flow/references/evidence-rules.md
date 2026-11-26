# Evidence Rules

Use these rules to keep the note trustworthy without turning it into a code navigation document.

## Source Authority

- Current source code is the authority for current behavior.
- Path-local docs, tests, routes, and callers can clarify intention, reachability, and contracts.
- Older docs, comments, and examples are supporting context only. If they conflict with source, state the conflict or omit the stale claim.
- External best-practice sources never prove this repository's behavior.

## Claim Types

| Claim type | Required evidence |
|---|---|
| Current behavior | Source path and, when useful, symbol name kept for verification. |
| Entry point or reachability | Route, caller, command, tool registration, test, or doc path that triggers the target. |
| State change | Source path showing write, mutation, transaction, cache/index/object-store update, queue/event emission, cleanup, rollback, or explicit no-op. |
| Failure behavior | Source path showing exception, return value, status update, retry, fallback, log-only handling, or unsupported branch. |
| Boundary | Source path or inspected scope showing absence, TODO, explicit rejection, unhandled branch, external dependency, or unverified integration. |
| Best practice | Official/upstream/standard URL, version/date context when available, and applicability note. |

## Writing Claims

- Keep source paths out of the main narrative unless the reader cannot verify an important claim without them.
- Put most source paths in `参考代码位置`, with a short reason for opening each location.
- Use only a few reference locations, usually 3-8. For large flows, add one location per major stage rather than every file touched.
- Do not add a raw "files read" appendix by default.
- Do not include a standalone "哪些文件负责哪些事" table unless the user explicitly asks for a file map.
- Mention functions, classes, schemas, and files only as evidence for workflow steps.
- Prefer stage names, user actions, system actions, data names, and state names over function, class, or file names.
- Mark uncertainty in `## 不确定点`; do not promote unverified assumptions to facts.
- Do not infer root cause, bug diagnosis, fix advice, or architecture conclusions from flow evidence.

## Boundary Wording

Use precise boundary labels:

- `未实现`: the source does not implement the capability.
- `未接入`: implementation exists but no visible caller/route/tool wires it.
- `无法验证`: the selected source does not prove the behavior and external context was not available.
- `外部保证`: the behavior depends on an external service, infrastructure, database constraint, or caller contract outside the inspected scope.
- `只记录限制`: the skill can document the gap, but must not describe unsupported behavior as available.

For each boundary, include how to continue verification or expand the investigation next time: expand input scope, read external callers, inspect tests/docs, check deployment/external dependencies, enable best-practice context, or start a separate diagnosis/planning task.
