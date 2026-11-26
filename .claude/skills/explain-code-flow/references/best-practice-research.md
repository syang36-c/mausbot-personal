# Best-Practice Research Protocol

Use this only when the user asks for "最佳实践", "别人怎么做", external comparison, standards, official guidance, or current recommendations. In this skill, external research is context for understanding the flow, not a path to diagnosis, repair advice, architecture review, or implementation planning.

## Research Boundary

- Start from repo-local facts already discovered. External research answers "how this kind of system is commonly or officially handled", not "what this repo does".
- Prefer official documentation, upstream project docs, source repositories, standards, release notes, migration guides, and maintainer guidance.
- Use third-party articles only as supplemental context after official/upstream evidence.
- Include source URLs for material claims.
- Include version/date context when the guidance is version-aware or likely to change.
- If evidence is stale, conflicting, undocumented, or version-mismatched, say so.
- Do not over-fetch. Gather the smallest evidence set that can support the comparison or option.

## Context Table

Use this structure in the output note:

| 关注点 | 当前流程怎么做 | 官方/上游/常见做法 | 这对理解流程意味着什么 | 依据 |
|---|---|---|---|---|

Rules:

- `当前流程怎么做` must be based on repo source. Put detailed paths in `参考代码位置` unless one inline path is necessary.
- `官方/上游/常见做法` must cite URLs.
- `这对理解流程意味着什么` must say whether the external practice applies directly, partially, or only as background.
- Never imply the repository follows a practice just because external docs recommend it.
- Do not convert differences into bug conclusions or improvement options inside this skill.

## Stop Rules

- Stop after the external context is enough to make the local flow easier to understand.
- Do not continue researching when more sources would only polish wording.
- Do not create recommendations, implementation plans, or product code changes from this protocol.
