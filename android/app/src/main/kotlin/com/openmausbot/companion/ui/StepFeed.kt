package com.openmausbot.companion.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces

/** The conversation of one terminal, or of one of its subagents: newer steps come by polling, older ones by paging back. */
internal class StepFeed(
    private val session: Session,
    private val agentId: String,
    private val subagent: String? = null,
    cached: ExternalAgentDetail? = null,
) {
    var detail by mutableStateOf(cached)
        private set
    var loadingOlder by mutableStateOf(false)
        private set
    var olderFailed by mutableStateOf(false)
        private set
    private var held = cached?.steps.orEmpty()
    private var needsFull by mutableStateOf(held.isEmpty())

    /** False while only the newest steps of a first open are here. */
    val complete: Boolean get() = !needsFull

    /** True once the computer has sent what it has now; until then [detail] is what the phone kept or the newest steps. */
    var settled by mutableStateOf(false)
        private set
    private var reachedStart by mutableStateOf(false)

    /** Where the unbroken run starts once the reader paged back; until then the list is trimmed as it grows. */
    private var pagedTo: Int? = null

    /** The computer sends the whole conversation when it is shorter than one page. */
    val hasOlder: Boolean get() = !reachedStart && detail?.steps.orEmpty().size >= Spaces.MAX_STEPS

    /** False when there is more to fetch at once. */
    suspend fun poll(): Result<Boolean> {
        // First open: newest 40 steps paint fast, the next poll fetches everything.
        val quick = held.isEmpty() && needsFull
        return session.withExternalAgents {
            externalScreen(
                agentId,
                after = if (needsFull) null else held.lastOrNull()?.index,
                limit = if (quick) 40 else null,
                subagent = subagent,
            )
        }.map { fresh ->
            val steps = if (needsFull) fresh.steps else Spaces.mergeSteps(held, fresh.steps, trim = pagedTo == null)
            val settledNow = steps != null && (!quick || steps.isEmpty())
            if (settledNow) needsFull = false
            held = steps.orEmpty()
            if (held.none { it.index == pagedTo }) {
                pagedTo = null
                reachedStart = false
            }
            detail = fresh.copy(steps = steps ?: detail?.steps.orEmpty())
            if (settledNow) settled = true
            settledNow
        }
    }

    suspend fun loadOlder() {
        if (loadingOlder) return
        val before = pagedTo ?: Spaces.oldestUnbroken(held) ?: return
        pagedTo = before
        loadingOlder = true
        olderFailed = false
        try {
            val page = session.withExternalAgents { externalScreen(agentId, before = before, subagent = subagent) }
                .getOrElse {
                    olderFailed = true
                    return
                }.steps
            if (held.none { it.index == before }) return
            held = Spaces.prependSteps(held, before, page)
            pagedTo = page.firstOrNull()?.index ?: before
            reachedStart = page.size < Spaces.MAX_STEPS
            detail = detail?.copy(steps = held)
        } finally {
            loadingOlder = false
        }
    }
}
