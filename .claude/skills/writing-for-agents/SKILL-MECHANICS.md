# Skill mechanics

The skill-specific branch of [`writing-for-agents`](SKILL.md): what changes when the document is a skill — frontmatter, the invocation choice, and router skills. Everything else about writing it is the universal reference in `SKILL.md`.

## Invocation

Two choices, trading the two loads:

- A **model-invoked** skill keeps automatic selection enabled, so the agent can fire it autonomously — and other skills can reach it. You can still type its name: model-invocation always _includes_ user reach. Its required `description` is the skill's top-level context pointer, forced to stay loaded at all times — permanent context load in exchange for discoverability. A model-invoked skill whose content is all reference is also one home for shared reference. Mechanics: write a model-facing `description` carrying the trigger branches and omit `policy.allow_implicit_invocation: false` from `agents/openai.yaml`.
- An **explicit-only** skill can be invoked only when the human types its name. It spends cognitive load — you are the index that must remember it exists — but avoids automatic context load. Mechanics: keep the required, human-facing `description` concise and set `policy.allow_implicit_invocation: false` in `agents/openai.yaml`.

Pick model-invocation only when the agent must reach the skill on its own, or another skill must. If it only ever fires by hand, make it explicit-only and pay no automatic context load.

When another skill must discover shared reference autonomously, keep that reference model-invoked. When direct file pointers are sufficient, the reference may instead be a plain file outside the skill system.

## Splitting by invocation

The invocation cut of splitting (the sequence cut lives in `SKILL.md`): split off a model-invoked skill when you have a distinct leading word that should trigger it on its own — a trigger word you actually use in your prompts — or another skill must reach it. You pay context load for the new always-loaded description, so that independent reach has to be worth it.

## Router skills

When explicit-only skills multiply past what you can remember, that piled-up cognitive load is cured by a **router skill**: one explicit-only skill that names the others and when to reach for each, so the human has one skill to remember instead of many. The router runs only when explicitly invoked; its pointers may then direct the agent to the relevant skill or reference.
