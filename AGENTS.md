# OpenMausBot agent notes

This is a personal fork (`syang36-c/mausbot-personal`, no upstream remote) that its owner deploys and uses alone. Never stop or take over another project's processes or ports without asking. Check what holds a port before you use it.

Before you claim a server or conversation change works, verify it on an isolated fixture. Never verify against the owner's live app or data.

## Phone app

The Android app lives in its own repo. Before you change it, the phone's network route, or a route the phone calls (`companion/src/routes.ts`, `/api/external-agents/*`), read `docs/phone-app.md`.

## Comments

Write a comment only for what the code cannot say:

- a license notice;
- a fact forced by something outside this code, such as vendor, CLI, OS, browser, Electron or protocol behaviour, with its version;
- the doc comment of a public contract: the `shared/` wire types, the driver interface, the preload bridge, or `config.json` fields;
- an upstream issue link;
- a security invariant or a known open risk.

Don't narrate the next line, record history, point at other files or leave commented-out code. If our own code needs a paragraph to explain a surprise, change the code instead. A rule such as "never X" belongs in a type, a test or a lint rule. Never suppress a lint rule that guards correctness.
