---
name: knowledge-base
description: "Capture a link, file or note into the person's knowledge base, or answer from it. Use when they mention the knowledge base, wiki, 知识库, 收录 or 收藏."
---

# Knowledge base

The base is a git folder of markdown. Its own rules file says how to capture,
query and lint; this skill only finds the folder and says how to commit. Do not
work from memory of the rules: read them first, every time.

## Find the root

- **Bot inside OpenMausBot (Windows, macOS, Linux).** Read `kb.root` from this
  instance's `config.json`. If it is not set, the root is the `kb` folder in the
  user's home directory.
- **WSL (Claude Code, Codex).** The base is reached through the alias
  `~/project/kb`. Take the root with `realpath ~/project/kb`, and give Git for
  Windows its Windows form: `wslpath -w "$(realpath ~/project/kb)"`. A test setup
  makes its own alias in a private folder: use the alias you were told.

## Read the rules, then work

Read `CLAUDE.md` in the root (`AGENTS.md` is the same file) before touching
anything, and follow it: it names the folders, the properties, the capture,
query and lint steps and what is never deleted or renamed.

## Commit only this change

On Windows use Git for Windows from both sides, so the base has one history and
its post-commit hook runs: `git.exe` in WSL, `git` in Windows. On macOS and Linux
use the system `git` and the root as it is. Stage and commit only the paths you
wrote this turn, never `git add -A` or `.` (shown for WSL; elsewhere `git` and the
root as you found it):

```
git.exe -C <root-windows-path> add -- <path> [<path>...]
git.exe -C <root-windows-path> -c user.name=kb-ai -c user.email=kb@local commit -m "<message>" -- <path> [<path>...]
```

Take the message format from the rules file (a capture's message ends with its
`capture: <id>` line when you were given an id). The push to the backup runs in
the hook and may fail without failing the commit: report both the commit and
any backup error, in the same reply. Say which pages you added and updated.
只提交本次 paths: files the person changed stay as they are.
