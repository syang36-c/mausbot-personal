package com.openmausbot.companion.core

/** The words a coordinator ends a turn with, alone, when it has nothing to tell the person; as in `src/components/herdr/auto-turns.ts`. */
private const val NOTHING_TO_SAY = "已处理"
private const val REPLIES_IN_FULL = 3
private val NOT_WORDS_RE = Regex("""[\s\p{P}]""")

/** What the turn ends with for the person: the words after its last step. */
private fun repliesOf(turn: TranscriptBlock.AutoRun): List<TranscriptBlock.Assistant> = turn.blocks
    .takeLastWhile { it is TranscriptBlock.Assistant && it.closing }
    .filterIsInstance<TranscriptBlock.Assistant>()
    .filter { it.text.replace(NOT_WORDS_RE, "") != NOTHING_TO_SAY }

/**
 * Joins the automatic turns in a row into one run, and puts what they told the person after it: the last few replies
 * since the person spoke, and any in [inView]. The older ones stay in the run.
 */
internal fun foldAutoTurns(turns: List<TranscriptBlock>, inView: Set<Int>): List<TranscriptBlock> {
    val inFull = HashSet<Int>()
    var newer = 0
    turns.withIndex().reversed().forEach { (at, turn) ->
        if (turn is TranscriptBlock.User) newer = 0
        val replies = (turn as? TranscriptBlock.AutoRun)?.let(::repliesOf).orEmpty()
        if (replies.isNotEmpty() && (newer++ < REPLIES_IN_FULL || replies.any { it.index in inView })) inFull += at
    }
    val folded = ArrayList<TranscriptBlock>()
    turns.forEachIndexed { at, turn ->
        if (turn !is TranscriptBlock.AutoRun) {
            folded += turn
            return@forEachIndexed
        }
        val replies = repliesOf(turn)
        val shown = if (at in inFull) replies else emptyList()
        val run = folded.lastOrNull() as? TranscriptBlock.AutoRun
        if (run != null) folded.removeAt(folded.lastIndex)
        folded += TranscriptBlock.AutoRun(
            index = run?.index ?: turn.index,
            count = (run?.count ?: 0) + turn.count,
            blocks = run?.blocks.orEmpty() + (turn.blocks - shown.toSet()),
            earlier = (run?.earlier ?: 0) + if (shown.isEmpty() && replies.isNotEmpty()) 1 else 0,
        )
        folded += shown
    }
    return folded
}
