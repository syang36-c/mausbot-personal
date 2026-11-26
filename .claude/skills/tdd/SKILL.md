---
name: tdd
description: Test-first delivery through RED-GREEN cycles, affected verification, compact recovery state, and mandatory native review gates.
---

# Test-Driven Development

TDD is one observable behavior -> valid RED -> minimal GREEN. Finish that vertical slice before starting the next one.

This codebase is yours: what it's for and how it's built are your call, and you'll keep building on it.

## Good Tests

Test behavior through the cheapest stable public interface that proves it. A test should describe what a caller cares about, use expected values independent of production logic, and survive internal refactoring. One coherent behavior may use parameterized cases or several related assertions; split only outcomes that can fail independently.

Read [tests.md](tests.md) when choosing an interface, seam, or expected result. Read [mocking.md](mocking.md) before introducing a test double.

## Interfaces, Seams, and Oracles

Treat a public API, UI, CLI, function, tool, event, or persisted contract as an observable interface; identify its seam placement separately. An **oracle** is an independent spec example, known literal, authoritative fixture or benchmark, domain invariant, or independently derived result.

**Unsettled module shape**: Before RED, when no reviewed plan fixes the public interface and seam, read [`codebase-design`](../codebase-design/SKILL.md). Settle the interface first; then test through it. Read [`DEEPENING.md`](../codebase-design/DEEPENING.md) when dependency category affects the testing strategy. Read [`DESIGN-IT-TWICE.md`](../codebase-design/DESIGN-IT-TWICE.md) only when two or more credible, hard-to-reverse interface shapes remain.

For plan-backed TDD, take the confirmed interface and seam from `plan.md` and `tasks.md`, and reuse the coverage notes in `plan.md`; consume that module shape without reopening it or loading the shared reference. For direct TDD, use an interface and seam already clear from the spec, public contracts, code, and existing tests without loading the reference. Ask only when competing choices materially change public behavior, security, deployment, or test outcomes.

For direct TDD before RED: Give each proposed seam a one-line note on what it catches and what it misses. Map any required acceptance behavior it misses to an additional check.

Never test private structure or compute the expected result with the production logic being tested.

This gate is complete before RED when the public interface, seam placement, and independent oracle are known, and any required dependency strategy is selected.

## TDD Workflow

Explore the current `B#` just in time; for direct TDD, explore only the current behavior. Do not preload later work. Plan-backed work starts from `先读`. For direct TDD, when the behavior's definition, callers, or tests are not yet located, dispatch one read-only `scout` per enumerative question ("list the files that define or call X", "list the tests that mention X") instead of scanning by hand; the returned `path:line` hits are anchors for the `ast-outline` reads below, not evidence by themselves.

### RED

- Outline the target test file, then use `ast-outline show` for only the nearest relevant tests, fixtures, and helpers.
- Use `ast-outline grep <PublicSymbol> -w tests/ src/` to find an existing behavior test before adding one.
- Stop when the stable public interface, chosen seam placement, existing failure state, required dependency strategy, and independent oracle are known.

### GREEN

- When the plan already establishes the call path, use `ast-outline show` to read only the current production symbol.
- Use `codegraph node` when direct callers or callees matter.
- Give `codegraph explore` a bounded natural-language question anchored by distinctive symbols or exact files, and use it only for changes to shared code, cross-module public interfaces, security or permissions, or persistence.
- Run `codegraph sync . --quiet` before every CodeGraph query.

### Final Verification

Run the commands required by `tasks.md` and the final checks of `plan.md` first, including its `留出测试` line: copy each `holdout/` file to its target path only now, run it, and treat a failure as a deviation per the rule source's §偏差与升级. Then supplement the affected test set with CodeGraph:

```bash
git fetch origin <target> &&
codegraph sync . --quiet &&
{
  git diff --name-only origin/<target>...HEAD
  git diff --name-only
  git diff --cached --name-only
  git ls-files --others --exclude-standard
} |
sort -u |
sed '/^$/d' |
codegraph affected --stdin --quiet
```

Run `git fetch origin <target>` first (`<target>` is `main`, or the integration branch for a ticket). `affected` does not replace the targeted, integration, lint, typecheck, build, or smoke checks required by the behavior source.

## Git and PR Lifecycle

[git-and-pr-lifecycle.md](git-and-pr-lifecycle.md) is authoritative for branch/worktree setup, per-stage and final local commits, and optional remote delivery; read it before starting or resuming Git work and again before finalization. Do not push or create/update a PR unless the user explicitly requests it.

## RED -> GREEN

For one behavior at a time:

1. **RED**: add the smallest behavior test at the chosen seam, using an independent oracle. Run the targeted command and confirm it fails because the target behavior is missing or wrong.
2. **GREEN**: write the smallest production-ready change for that behavior. Run the same targeted command until it passes.
3. Advance to the next behavior only after GREEN.

An existing focused test that already fails for the expected behavior reason is a valid RED; do not add a duplicate. Syntax, import, fixture, environment, timeout, or unrelated failures are not valid RED. Repair the test or environment without implementing the behavior, then observe the expected failure.

If you forced the red by mutating code or a fixture, `diff` against a pristine copy to prove the mutation landed before you trust it. Restore only the temporary mutation and rerun the targeted check. Run the mutant's command under a memory cap (`systemd-run --user --scope -q -p MemoryMax=4G -p MemorySwapMax=0 <command>`): a mutant that drops a size or file-type guard can read without bound and take the machine down before the restore step runs.

Do not write all tests first and all implementation later. Do not implement future behavior during the current GREEN. Refactor only after GREEN and only for a concrete issue; review may identify that work.

## Mocking

Use the dependency strategy selected by the reviewed plan or [mocking.md](mocking.md). Test through the public interface at the chosen seam; do not expose hidden implementation solely to install a double.

## Scope and Planning

Deliver the complete requested scope; minimal GREEN limits one cycle, not the product scope. Do not invent MVP, follow-up, or out-of-scope buckets.

## Behavior Source

What you were handed decides the mode; take it as handed.

- A directory holding `tasks.md`: plan-backed, see §Plan-Backed Execution.
- A grill file, a spec, an issue, or a plain request: **direct TDD**. Its confirmed items (the `R###` of a grill) are the behavior list, and its decisions are settled. Go from it to the first RED: write no `spec.md`, `plan.md`, or `tasks.md`, and leave `writing-plans` and `auto-plan-tdd` to an explicit user request. A scope that looks large is still direct TDD; say so in one line and carry on.

**Direct TDD with subagents** (the user asks to dispatch, e.g. “派子代理做”): split the behavior list into results that touch disjoint files (an issue, or its backend and frontend halves), at most three at a time, and give each to one fresh `general-purpose` subagent on `sonnet` that runs direct TDD itself. Its prompt carries only: the source file path and its `R###` items, the absolute path of this skill, the directories in scope, the checks to run, and the reply format (changed files, each behavior with its test and passing line, anything left undone). Results that share files run one after another. When they return, the main agent reruns their checks in the main checkout, runs the Ponytail review over each result's diff, and owns §Mandatory Reviews, state and commits.

## Plan-Backed Execution

When `tasks.md` exists, the planning model already chose the interface, seam, oracle, and each case's expected value; the test code is yours to write: skip §Interfaces, Seams, and Oracles and the RED exploration bullets, and consume the plan as written. `plan.md` owns the chosen implementation, acceptance criteria, and final checks; `tasks.md` is the sole ordered `B#` source and has explicit stages only when it contains them. The loop at the top of `tasks.md` is the procedure; `../writing-plans/references/batches-and-gates.md` is the rule source behind it.

Work through every `B#` in order without checking in with the user. When an advisor tool is available in the session, consult it before a design-deviation stop and before declaring the whole task complete. Stop only for a design deviation that escalation cannot settle, an irreversible or outward-facing action, or a concrete blocker.

1. **Read one `B#`**: run `PT next <规划目录>` and read only the line range it prints, its `先读` symbols, its `计划依据` entry, and `plan.md §公共陷阱`. Later `B#`s stay unread.
2. **RED**: in `检查位置`, write a test that goes through `验证入口` and asserts the expected literal of every `用例` row, then run `执行命令`. RED is valid when the new test fails on the gap `当前失败原因` names.
3. **GREEN**: change production code per `需要修改` until the same command and any `附加检查` pass. Assertions written in RED stay unchanged; make the behavior true for every input, not only for the literals the test uses.
4. **Ponytail review**: run the review when `PT next` reported it due at this `B#`; it first checks that every `用例` row is asserted through `验证入口`. The main agent applies confirmed behavior-preserving simplifications and reruns the command and extra checks of every `B#` the review covered. This is not a review gate: create no rounds or verdict history. If the review exposes a behavior, correctness, or security issue, reopen the `B#` it belongs to RED -> GREEN, removing its `✅` first.
5. **Mark**: quote the passing line or exit code 0 of the fresh run, then write `✅`.

When a `B#` disagrees with the repository, follow the rule source's §偏差与升级.

Behaviors discovered during execution (a RED mismatch, GREEN, a Ponytail review, a stage or final review, real acceptance, or a requirement change) follow the rule source's §追加与取代: add a `###` entry under `plan.md §执行中修正` whose title carries its origin tag, append a `B#` with every template field, then mark any superseded `B#` heading `（已由 B# 取代）` and move its `AC#` coverage. A gap in the current `B#` reopens that `B#` instead of appending.

### Ponytail Reviewer Selection

Users may specify `Ponytail 审核者：子代理`, `Ponytail 审核者：跨模型`, or `Ponytail 审核者：主代理`, including equivalent natural language such as “Ponytail 由子代理审核”. Resolve the user's latest explicit selection first, then the saved `tasks.md` selection, otherwise default to `子代理` without asking. Store the resolved choice once at the top of `tasks.md`; a later explicit change applies to unfinished `B#` tasks. Without `tasks.md`, retain the choice in the owning behavior source. Announce the resolved reviewer when starting or resuming.

- `主代理`: due at every `B#`. The main agent fully reads and uses `$ponytail` at full intensity to review the current `B#`'s diff against the plan and checks; dispatch no subagent for it.
- `子代理`: due where `PT next` says so: every fourth `B#` of a stage (of `tasks.md` when it has no stages) and its last `B#`. One dispatch covers the `B#`s `PT next` lists; the `B#`s in between are marked `✅` once GREEN. With `执行者：子代理`, each batch of `PT round` is the due point instead and one dispatch covers that batch. Without `tasks.md`, apply the same two due points to the behavior list by hand. Dispatch one read-only native `code-simplifier` with `fork_turns="none"`. Provide the resolved `$ponytail` SKILL.md path, the covered `B#`s, behavior source and plan paths when present, the exact diff scope of those `B#`s, and commands/results. Require it to fully read and use `$ponytail` at full intensity and return concrete simplifications with locations and reasons, or explicitly report none. Wait for its final result before the main agent verifies findings, edits, and reruns checks. Do not dispatch a second review for behavior-preserving repairs. If the selected reviewer cannot run or returns no usable final result, record the concrete blocker in the existing state and leave the `B#` unmarked; do not silently substitute the main agent.
- `跨模型`: same due points, coverage, inputs, and blocker rule as `子代理`, but the other vendor's CLI reviews, read-only, from the repository root. Write the inputs to a prompt file in the session's temporary directory, opening with “follow `.codex/agents/code-simplifier.toml` (Codex) or `.claude/agents/code-simplifier.md` (Claude) as your role”, and run with a 420-second timeout:
  - from Claude Code: `codex exec -s read-only --ephemeral -m gpt-6.2-sol -c model_reasoning_effort='"high"' -o <out> - < <prompt>`;
  - from Codex: `claude -p --agent code-simplifier --model opus --allowedTools "Read Grep Glob Skill Bash(git status:*) Bash(git diff:*)" < <prompt> > <out>`.

  The cross-vendor review always runs on the other vendor's strongest model: the newest Codex Sol model (`gpt-6.2-sol` today; `~/.codex/models_cache.json` lists what is available) and Claude's `opus` alias, which follows the newest Opus. A user-named model (“跨模型用 <model>”) replaces the `-m` / `--model` value.

This choice controls only the Ponytail review. Plan, stage, and final review gates retain their own reviewer requirements.

### Executor Selection

`tasks.md` carries `执行者：子代理` or `执行者：主代理`; resolve and store it like the reviewer, defaulting to `子代理`. With `主代理` the main agent walks the five steps above itself.

With `子代理` the main agent stays on the planning model and works in **rounds**. `PT round <规划目录>` prints the round: up to three **batches** of at most four `B#` from the current stage, grouped so that no two batches read or write the same file or cite each other's `B#`. Each batch gets one fresh `executor` subagent. Its role definition (`.claude/agents/executor.md` under Claude Code, on `sonnet`; `.codex/agents/executor.toml` under Codex) owns the RED and GREEN procedure, what an executor may write, its budget, and its reply; pass `model` only when the user names one (“执行用 <model>”). Dispatch the round's executors in one message, each prompt holding only these lines:

```text
规划目录：[absolute path]
B#：[this batch's line of the `PT round` output, e.g. B3（第 120–158 行）、B4（第 159–190 行）]
规则：[absolute path of ../writing-plans/references/batches-and-gates.md]
基准：[the commit `PT round` printed; only in a round of several batches]
```

A round of one batch runs in the main checkout. A round of several batches gives each batch its own worktree on the `基准` commit `PT round` printed, a snapshot of the main checkout that includes uncommitted work: under Claude Code pass `isolation: "worktree"`; the executor checks out `基准` there and ends its reply with the worktree path. Where the harness cannot give a subagent its own worktree, run the batches one after another in the main checkout.

When every executor of the round has returned, bring each worktree batch home with `PT merge <规划目录> <工作树> <基准> <B#>...`: it applies the batch's diff to the main checkout and removes the worktree, or refuses and leaves both untouched. A batch `PT merge` refuses, or whose executor stopped on a RED that failed for a reason other than `当前失败原因`, reruns as a round of its own in the main checkout once the other batches are home; an unfinished `B#` without a design deviation simply stays for the next round. Then, per batch, the main agent writes the reported mechanical deviations into the planning files, runs `PT check-test` and reruns the commands and extra checks of its `B#`s in the main checkout, runs the Ponytail review covering that batch (the reviews of one round go out together), applies repairs, and marks the `B#`s. A `B#` returned `BLOCKED` on a design deviation goes through §偏差与升级 in the main agent. Repeat `PT round` until it reports the stage's `B#`s complete.

When `tasks.md` has explicit stages, run its “阶段验收” after the stage's last `B#`; the first stage that delivers a user-visible result runs its 验收过程 through the real entry before its 阶段审核. Otherwise continue directly to the final checks after every `B#`. Run an immediate extra check only when the current behavior changes shared code, a cross-module public interface, security/permissions, or persistence.

Use the behavior source owned by the planning workflow.

## Recovery State

Keep state for recovery, not evidence. When an outer workflow owns `state.md`, use it and do not create another file. Otherwise, for non-trivial direct TDD, create `tdd-state.md` under `todo/<YYYY-MM-DD>/`.

For new standard plan-backed work, keep only:

- `Status`: `active`, `blocked`, or `complete`;
- `Current`: current explicit stage when present, `B#` and step (`RED`, `GREEN`, or `审核`) or the batches of the running round, 阶段验收, or review name/round;
- `Blocked`: one concrete blocker or `None`;
- `Next Action`: one executable next action.

Progress markers live in the owning behavior source, not in state: write `✅` right after the `###` of a `B#` heading only after its GREEN passes and step 4 completes (including a review due at this `B#`, its repairs, and reruns), and of a “阶段验收” heading only after its 阶段审核 passes. Do not duplicate these in state.

For direct TDD without `plan.md` and `tasks.md`, also record the objective and remaining behavior list so the work can be reconstructed.

Update state only when entering a behavior cycle or a round, moving from valid RED to GREEN, completing GREEN, entering or completing the Ponytail review, entering a review gate, completing a review round, passing a review gate, or becoming blocked/complete. During review, `Current` may include the gate, round, and pending lane names needed to resume. Do not store command output, cycle evidence, reviewer verdicts, finding history, or transcripts.

To resume: read state, inspect `git status` and the current diff, resolve the owning workflow's behavior source, read its `✅` markers and the current behavior, and rerun its targeted command to establish the real state. Do not trust a saved stage or progress marker over the worktree and command result. A round interrupted before its merges starts again from `PT round`; name any worktree it left behind in the report and leave removing it to the user.

## Verification

After each explicit stage, run its combined affected check. Before final review, run the smallest fresh union that proves the complete scope:

- targeted and affected tests for every accepted behavior;
- integration coverage for changed cross-module contracts;
- lint, typecheck, build, and smoke checks required by the touched layers.

Within each verification pass, merge overlapping commands and run lint, typecheck, and build at most once each. If a required check cannot run, record the blocker or next-best verification; do not claim completion from targeted GREEN alone.

The **repo-wide baseline** (`pnpm lint`, `pnpm typecheck` and the full `pnpm test` run) runs once per task, on the tree that will be merged: after 最终审核 passes and before the Finalize commit, or, when PR work was requested, in Finalize step 5 after the target branch is merged in. It runs again only when code or tests change after it: its own failures repaired, or a later target merge that brings new commits. A task whose diff is only Markdown, skill, or prompt text runs none. Everything earlier runs affected checks only (a `B#`, a 阶段验收, final verification before 最终审核, and the repairs between review rounds): the `B#` commands, the tests `codegraph affected` lists, and `npx oxlint --deny-warnings <changed files>`; a 阶段验收 adds one `pnpm typecheck` run. When `codegraph affected` lists more than half of the test files, or the diff touches `vite.config.ts`, `server/testing/`, `package.json`, or `pnpm-lock.yaml`, the full `pnpm test` run is the affected check. A server or conversation change also follows `docs/verification/README.md` (an isolated fixture, never the live app).

**Dispatched repairs**: a repair or a failing check handed to a subagent carries, in its prompt, the failing command, the files in scope, a budget (60 tool calls unless the task states more), and the stop rule: two different attempts that fail for the same reason end with a report of what was ruled out. A test that fails intermittently goes to one read-only `debugger` for its root cause before anyone edits.

## Long Commands

A **long command** is one expected to run over two minutes: the repo-wide baseline, a real-entry acceptance run, a real-backend or compute test.

- Start it in the background and resume on its completion notification (Claude Code `run_in_background`; under Codex, one wait at the maximum yield window). Fill the wait with work that does not depend on its result.
- The repo-wide baseline starts in the background at its one point in §Verification. A failure is repaired through a new or reopened RED -> GREEN cycle and named in the final report.
- When a long run fails on some cases, iterate on those cases alone (`npx vitest run <file> -t <name>`) until they pass, then run the whole command once.

## Mandatory Reviews

Review remains required:

- After each explicit “阶段验收”, run `阶段审核：<准确阶段标题>` through [independent-review.md](independent-review.md). Use at most two rounds. After it passes, create the stage commit per [git-and-pr-lifecycle.md](git-and-pr-lifecycle.md), and when PR work was requested, push it and open or update the [Draft PR](git-and-pr-lifecycle.md#draft-pr) before anything else; do not start the next stage before that commit exists.
- After the holdout tests, the affected set, and lint and typecheck on the changed files of fresh final verification pass, run `最终审核` through [independent-review.md](independent-review.md). Use at most two rounds.

Run every review round per the Gate 生命周期 in [independent-review.md](independent-review.md). Any behavior, correctness, or security repair must use a new or reopened RED -> GREEN cycle.

After 最终审核 passes, keep `Status: active` and complete the lifecycle's [Finalize gate](git-and-pr-lifecycle.md#finalize).
