# Git and PR Lifecycle

This file is the authoritative Git/PR lifecycle for direct TDD and every workflow that delegates execution to TDD.

## Start or Resume

- Inspect the current worktree and branch before editing. On `main`, create a task branch in a separate worktree (`git worktree add -b <branch> <path> main`), unless the task is a ticket of a split spec: then branch from the integration branch tip per the next item. On any other branch, continue in the current worktree. Planning files under `todo/` stay in the original checkout; reference them by absolute path and put the worktree path in `Next Action`.
- A spec split into several tickets (sub-issues with blocking edges) gets one **integration branch** and one PR. Work the frontier: each ticket whose blockers are closed runs as its own TDD task in its own worktree branched from the integration branch tip, in a fresh context. Before reporting done, a ticket merges the integration branch tip into its own branch so that merging it back is a fast-forward; the integration branch never resolves conflicts. The integration branch is created from `main` and owns the single PR; fast-forwarding a finished ticket into it is local and needs no merge confirmation.
- Do not push or create/update a PR unless the user explicitly requests it. A request to create or update a PR authorizes the pushes required for that PR; a request to push alone does not authorize creating a PR.

## Commit Boundaries

Commit once per explicit stage: after its 阶段审核 passes, create one local Conventional commit containing that stage's tests, implementation, and necessary documentation. Every commit stages only task paths (`git add <paths>`, never `-A`/`-a`); after committing, `git show --stat HEAD` lists only task paths and `git status --porcelain` still shows unrelated changes. Do not commit at any other point during RED/GREEN cycles, pauses, handoffs, review repairs, or review gates. Before Finalize, push only stage commits, and only when PR work was requested (see [Draft PR](#draft-pr)). Recovery state is never committed.

If work pauses or blocks before finalization, update recovery state and report the blocker without committing or pushing.

## Draft PR

When PR work was requested, open the single Draft PR right after the first commit exists on the branch (a branch with no commits ahead of the target cannot open one) and update its body after every stage commit, so reviewers follow progress instead of receiving one final dump. Create it with `gh pr create --draft --base <target> --title <Conventional title> --body-file <tmp.md>` using [PR Body](#pr-body); update with `gh pr edit --body-file <tmp.md>`. The PR body links the spec issue and its tickets (`Closes #n` for each one this PR completes); do not close or edit the parent issue by hand.

## PR Body

Fill `.github/pull_request_template.md` section by section from the complete diff against the target branch, with the guidance in `CONTRIBUTING.md` and `AGENTS.md`. Keep prose brief, skip preambles, and use the domain terms in `CONTEXT.md`.

- **Summary**: pick the smallest view that makes the key point clear, and only when it beats prose: pseudocode for logic, a call tree for runtime flow, a component tree for UI structure, a shallow file tree for responsibility changes, a Mermaid sequence diagram for interaction, or a `diff` of one of those when the surrounding shape already exists. Rarely more than one.
- **Evidence and Verification**: before/after. Screenshots or recordings when the change is visual; otherwise the exact test or command that failed before and passes now. State missing before evidence instead of inventing it, and list unrun relevant checks.
- **Impact and Risk**: say whether the merge is a **two-way door** (cheap to revert) or a **one-way door** (destructive actions, migrations, data or external effects that a revert does not undo), then the **blast radius**: who and what is affected if the change is wrong, in one line plus the concrete ramifications.

## Finalize

After all behaviors, final verification, and final review pass:

1. Create one local Conventional commit per [Commit Boundaries](#commit-boundaries) containing the task changes not already in a stage commit (the whole task when it has no explicit stages); skip it when nothing remains.
2. Without explicit push or PR authorization, set `Status: complete` and report the local branch, latest SHA, commits, and checks. Do not push or create a PR.
3. When only push was requested, push the task branch, set `Status: complete`, and report the remote branch, latest SHA, commits, and checks. Do not create a PR.
4. When PR work was requested, inspect the current branch's PR with `gh pr view`; if none matches, search open PRs for the exact task branch (`gh pr list --head <branch> --state open`) or topic. Push the task branch and create or update its single Draft PR per [Draft PR](#draft-pr); rewrite title and body when scope changes. Write every template section in a temporary Markdown file and pass it with `--body-file`; use `N/A` with a short reason instead of deleting inapplicable sections.
5. When PR work was requested, `git fetch origin`, merge the target into the task branch (resolving conflicts per [Conflicts](#conflicts)), rerun final verification with the repo-wide baseline (`SKILL.md` §Verification), and push again. Confirm the PR head matches the latest local SHA and wait for that SHA's GitHub checks. Mark the PR Ready and set `Status: complete` only after the latest checks pass, then report the PR URL, latest SHA, commits, checks, and outstanding review or merge gates and ask whether to Squash Merge into `main`.

## Merge

Merge only after the user explicitly confirms “merge” or “合并”. Recheck the latest SHA, checks, approvals, resolved discussions, and mergeability, then use Squash Merge. If any gate is not satisfied, leave the PR open and report the blocker. `--admin` is allowed only for the maintainer's own PR after every available check passed, with the reason recorded in the PR.

## Conflicts

The session that wrote a change resolves its own conflicts; do not hand every conflict to one agent at the end, because the intent behind each hunk is lost there. Before resolving a hunk, read the primary sources for both sides (the linked issue, spec, or PR body) and keep both intents; where they are incompatible, follow the merge's stated goal and note the trade-off in the PR. Never invent behavior and never `--abort`. Run the task's targeted and affected checks before committing the resolution (stage only conflicted and task paths per [Commit Boundaries](#commit-boundaries)), and continue a rebase until every commit is replayed.
