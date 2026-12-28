const mark = (value: string, matcher?: string) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command: `[ -z "$HC_TERMINAL_ID" ] || hc label "$HC_TERMINAL_ID" herdr.compacting=${value} >/dev/null 2>&1; true` }] });

/** What Claude Code 2.1 is started with (`--settings`) to say in `herdr.compacting` that it is compacting its conversation, and
 * whether it was told to: neither its status nor its session file does. `SessionStart` runs once it is done. No hook tells of a
 * compaction that was cancelled, but its status is `idle` then. What these hooks print would go into the conversation. */
export const CLAUDE_SETTINGS = JSON.stringify({ hooks: { PreCompact: [mark("manual", "manual"), mark("auto", "auto")], SessionStart: [mark("")], UserPromptSubmit: [mark("")] } });
