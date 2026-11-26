# Design It Twice

Use this branch only when a selected module's interface shape remains unsettled, at least two credible options exist, the choice is hard to reverse or affects multiple callers, and comparison can change the decision. Based on "Design It Twice" (Ousterhout): your first idea is unlikely to be the best.

Uses the vocabulary in [SKILL.md](SKILL.md): **module**, **interface**, **seam**, **adapter**, **leverage**.

## Process

### 1. Frame the problem space

Before dispatching alternatives, write a user-facing explanation of the problem space for the chosen candidate:

- The constraints any new interface would need to satisfy
- The dependencies it would rely on, and which category they fall into (see [DEEPENING.md](DEEPENING.md))
- A rough illustrative code sketch to ground the constraints, not a proposal, just a way to make the constraints concrete

Show this to the user, then immediately proceed to Step 2. The user reads and thinks while the designs are produced in parallel.

### 2. Produce independent designs

Dispatch three independent subagents in parallel when native delegation is available. Each must produce a **radically different** interface for the deepened module. If native delegation is unavailable, produce three radically different designs in the main context.

Give each design a separate technical brief: file paths, coupling details, dependency category from [DEEPENING.md](DEEPENING.md), and what sits behind the seam. Include [SKILL.md](SKILL.md) vocabulary and the repository's `CONTEXT.md` vocabulary. Assign different constraints:

- Design 1: "Minimize the interface: aim for 1–3 entry points max. Maximise leverage per entry point."
- Design 2: "Maximise flexibility: support many use cases and extension."
- Design 3: "Optimise for the most common caller: make the default case trivial."
- Design 4, only when ports and adapters materially shape the choice: "Design around ports and adapters for cross-seam dependencies."

Each design outputs:

1. Interface: types, methods, params, invariants, ordering, and error modes
2. Usage example showing how callers use it
3. What the implementation hides behind the seam
4. Dependency strategy and adapters from [DEEPENING.md](DEEPENING.md)
5. Trade-offs: where leverage is high and where it is thin

### 3. Present and compare

Present designs sequentially so the user can absorb each one, then compare them in prose. Contrast by **depth**, **locality**, and **seam placement**.

Recommend the strongest design and explain why. Propose a hybrid only when combining elements improves the interface without adding a speculative seam. The branch is complete when one interface is selected or the unresolved choice is recorded as blocking.
