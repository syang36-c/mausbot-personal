import type { UnifiedTranscriptBlock } from "./UnifiedTranscriptView";

type AutoRun = Extract<UnifiedTranscriptBlock, { kind: "auto_run" }>;
type Reply = Extract<UnifiedTranscriptBlock, { kind: "assistant" }>;

/** `~/.config/herdr-core/coordinator.md` has a coordinator end a turn with these words alone when it has nothing to tell the person. */
const NOTHING_TO_SAY = "已处理";
const REPLIES_IN_FULL = 3;

const saysNothing = (text: string) => text.replace(/[\s\p{P}]/gu, "") === NOTHING_TO_SAY;

/** What the turn ends with for the person: the words after its last step. */
function repliesOf(turn: AutoRun): Reply[] {
  const process = turn.blocks.findLastIndex((block) => block.kind !== "assistant" || !block.closing);
  return turn.blocks.slice(process + 1).filter((block): block is Reply => block.kind === "assistant" && !saysNothing(block.text));
}

/**
 * Joins the automatic turns in a row into one run, and puts what they told the person after it: the last few replies
 * since the person spoke, and any in `onScreen`. The older ones stay in the run.
 */
export function foldAutoTurns(turns: readonly UnifiedTranscriptBlock[], onScreen: ReadonlySet<number>): UnifiedTranscriptBlock[] {
  const inFull = new Set<UnifiedTranscriptBlock>();
  let newer = 0;
  for (const turn of turns.toReversed()) {
    if (turn.kind === "user") newer = 0;
    if (turn.kind !== "auto_run") continue;
    const replies = repliesOf(turn);
    if (replies.length && (newer++ < REPLIES_IN_FULL || replies.some((reply) => onScreen.has(reply.index)))) inFull.add(turn);
  }
  const folded: UnifiedTranscriptBlock[] = [];
  for (const turn of turns) {
    if (turn.kind !== "auto_run") { folded.push(turn); continue; }
    const prev = folded.at(-1);
    const run: AutoRun = prev?.kind === "auto_run" ? prev : { ...turn, count: 0, earlier: 0, blocks: [] };
    if (run !== prev) folded.push(run);
    const replies = repliesOf(turn);
    const shown = inFull.has(turn);
    run.count += turn.count;
    run.earlier += !shown && replies.length ? 1 : 0;
    run.blocks.push(...turn.blocks.filter((block) => !shown || !replies.includes(block as Reply)));
    if (shown) folded.push(...replies);
  }
  return folded;
}
