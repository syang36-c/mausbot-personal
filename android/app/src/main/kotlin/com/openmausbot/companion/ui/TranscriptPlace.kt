package com.openmausbot.companion.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.TranscriptBlock
import kotlinx.coroutines.flow.first

private val ABOVE_REPLY = 16.dp

/**
 * Where a terminal's conversation is scrolled to, as `use-transcript-place.ts` has it on the desktop: it opens at the
 * last thing said to the person, follows the end only while the person is being answered, and otherwise stays.
 */
@Stable
internal class TranscriptPlace(private val list: LazyListState) {
    var following by mutableStateOf(true)
        private set
    private var programmatic by mutableStateOf(false)
    private var rows: List<ExternalChatRow> = emptyList()
    private var header = 0
    private var bottom = -1
    private var answering by mutableStateOf(true)
    private var opening = true
    private var asked = -1
    private var seenReply = -1
    var newReply by mutableStateOf(false)
        private set

    val showJump: Boolean
        get() = list.canScrollForward && (newReply || if (following) !answering else list.lastScrolledForward)

    /** The steps whose replies are in view on the page itself. The reply above them counts too, as folding it would join the run in view to an earlier one. */
    fun repliesInView(): Set<Int> = Snapshot.withoutReadObservation {
        val keys = list.layoutInfo.visibleItemsInfo.mapTo(HashSet()) { it.key }
        val first = rows.indexOfFirst { it.key in keys }
        if (first < 0) return@withoutReadObservation emptySet()
        val replies = rows.withIndex().filter { (_, row) -> !row.inRun && row.block is TranscriptBlock.Assistant }
        (replies.filter { (_, row) -> row.key in keys } + listOfNotNull(replies.lastOrNull { (at, _) -> at < first }))
            .mapTo(HashSet()) { (_, row) -> row.firstStep }
    }

    private suspend fun move(scroll: suspend () -> Unit) {
        programmatic = true
        try {
            scroll()
        } finally {
            programmatic = false
        }
    }

    /** Opening or closing a row is reading: what arrives next must not scroll it away. */
    fun hold() {
        opening = false
        following = false
    }

    fun release() {
        following = !list.canScrollForward
    }

    suspend fun toEnd() {
        following = true
        opening = false
        move { list.animateScrollToItem(bottom) }
    }

    suspend fun followReader() =
        snapshotFlow { (list.isScrollInProgress && !programmatic) to list.canScrollForward }.collect { (reading, canScrollForward) ->
            if (reading) opening = false
            following = ScrollFollowPolicy.followAfterScroll(reading, canScrollForward, following)
        }

    /** [settled]: what the computer has now is here, not only what the phone kept or the newest steps. */
    suspend fun update(rows: List<ExternalChatRow>, header: Int, bottom: Int, working: Boolean, coordinator: Boolean, settled: Boolean, aboveReply: Int) {
        this.rows = rows
        this.header = header
        this.bottom = bottom
        if (rows.isEmpty()) return
        val question = rows.indexOfLast { it.block is TranscriptBlock.User }
        answering = !(question >= 0 || coordinator) || rows.drop(question + 1).none { it.block is TranscriptBlock.AutoRun }
        val reply = rows.indexOfLast(::isReply)
        val spoke = rows.getOrNull(question)?.firstStep ?: -1
        if (!opening && spoke > asked) following = true
        asked = maxOf(asked, spoke)
        if (opening) {
            val atReply = reply > question && !(answering && working)
            move { if (atReply) list.scrollToItem(reply + header, -aboveReply) else list.scrollToItem(bottom) }
            following = !list.canScrollForward
            if (settled) opening = false
        } else if (following && answering) {
            move { list.scrollToItem(bottom) }
        }
        val step = rows.getOrNull(reply)?.firstStep ?: return
        if (step == seenReply) return
        withFrameNanos { }
        snapshotFlow { replyIsBelow(reply + header) }.first { below ->
            newReply = below
            !below
        }
        seenReply = step
    }

    private fun isReply(row: ExternalChatRow) = !row.inRun && row.block is TranscriptBlock.Assistant

    private fun replyIsBelow(item: Int): Boolean {
        val shown = list.layoutInfo.visibleItemsInfo
        val last = shown.lastOrNull() ?: return false
        return item > last.index || (shown.firstOrNull { it.index == item }?.offset ?: return false) >= list.layoutInfo.viewportEndOffset
    }
}

@Composable
internal fun TranscriptPlace.Track(rows: List<ExternalChatRow>, header: Int, bottom: Int, working: Boolean, coordinator: Boolean, settled: Boolean) {
    val aboveReply = with(LocalDensity.current) { ABOVE_REPLY.roundToPx() }
    LaunchedEffect(Unit) { followReader() }
    LaunchedEffect(rows, header, working, settled) { update(rows, header, bottom, working, coordinator, settled, aboveReply) }
}
