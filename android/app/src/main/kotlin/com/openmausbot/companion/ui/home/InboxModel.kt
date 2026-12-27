package com.openmausbot.companion.ui.home

import androidx.compose.runtime.Immutable
import com.openmausbot.companion.core.Cards
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.CoordinatorTask
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.InboxRow
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.PendingCard
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.ui.BotVisualStatus
import com.openmausbot.companion.ui.ChatUpdate
import com.openmausbot.companion.ui.UpdateKind
import com.openmausbot.companion.ui.updates
import com.openmausbot.companion.ui.visualStatus

/** The inbox in the order it is drawn: what waits for the person, what finished unseen, what runs, then reading. */
@Immutable
internal data class HomeInbox(
    val waitingAgents: List<ExternalAgent> = emptyList(),
    val questions: List<ChatUpdate> = emptyList(),
    val toDo: List<PendingCard> = emptyList(),
    val finishedAgents: List<ExternalAgent> = emptyList(),
    val finishedChats: List<ChatUpdate> = emptyList(),
    val runningAgents: List<ExternalAgent> = emptyList(),
    val runningChats: List<ChatUpdate> = emptyList(),
    /** Something to learn, then news. */
    val reading: List<PendingCard> = emptyList(),
    /** What coordinators ask on their task lists, by agent id. */
    val asked: Map<String, List<CoordinatorTask>> = emptyMap(),
) {
    /** What the badge counts. */
    val waiting: Int get() = waitingAgents.size + questions.size + toDo.size
    val finished: Int get() = finishedAgents.size + finishedChats.size
    val running: Int get() = runningAgents.size + runningChats.size

    fun matching(query: String, lang: UiLanguage): HomeInbox {
        val q = query.trim()
        if (q.isEmpty()) return this
        fun List<ExternalAgent>.agents() = filter {
            Spaces.title(it, lang).contains(q, ignoreCase = true) || it.workspace.orEmpty().contains(q, ignoreCase = true) ||
                it.statusMessage.orEmpty().contains(q, ignoreCase = true)
        }
        fun List<ChatUpdate>.chats() = filter {
            it.chat.name.contains(q, ignoreCase = true) || it.chat.threadTitle(lang).contains(q, ignoreCase = true) || it.line.contains(q, ignoreCase = true)
        }
        fun List<PendingCard>.cards() = filter {
            it.title.contains(q, ignoreCase = true) || it.from.contains(q, ignoreCase = true) || Cards.plain(it.blocks).contains(q, ignoreCase = true)
        }
        return HomeInbox(
            waitingAgents.agents(), questions.chats(), toDo.cards(), finishedAgents.agents(), finishedChats.chats(),
            runningAgents.agents(), runningChats.chats(), reading.cards(), asked,
        )
    }
}

internal fun homeInbox(
    state: CompanionState,
    inbox: InboxView?,
    agents: List<ExternalAgent>,
    cards: List<PendingCard>,
    lang: UiLanguage,
    askedByCoordinators: Map<String, List<CoordinatorTask>> = emptyMap(),
): HomeInbox {
    val updates = state.updates(state.pendingApprovals, lang)
    val (toDo, reading) = cards.partition { it.kind == "act" }
    // A routine's question is a card as well: it shows once, as the card.
    val cardMessages = toDo.mapNotNullTo(mutableSetOf()) { it.messageId }
    val cardThreads = toDo.filter { it.messageId != null }.mapTo(mutableSetOf()) { it.threadId }

    fun fromRows(rows: List<InboxRow>, kind: UpdateKind, seen: MutableSet<String>): List<ChatUpdate> =
        rows.sortedByDescending { it.at }.mapNotNull { row ->
            val chat = resolveChatForInboxRow(state, row)?.takeIf { seen.add(it.conversationId) } ?: return@mapNotNull null
            ChatUpdate(chat, kind, row.text?.takeIf { it.isNotBlank() } ?: row.origin?.title.orEmpty())
        }

    val asked = updates.filter { it.kind == UpdateKind.NEEDS_YOU }
    val waitingIds = asked.mapTo(mutableSetOf()) { it.chat.conversationId }
    val rows = inbox?.rows.orEmpty()
    // A question in a chat this phone has not loaded is known only from its inbox row.
    val questionText = rows.filter { it.tab == "needs-you" && !it.text.isNullOrBlank() }.associate { it.origin?.threadId to it.text!! }
    val questions = asked.map { if (it.message == null) it.copy(line = questionText[it.chat.threadId] ?: it.line) else it }.filterNot { it.message?.id in cardMessages || (it.message == null && it.chat.threadId in cardThreads) } +
        fromRows(rows.filter { it.tab == "needs-you" && (it.origin?.messageId ?: it.id) !in cardMessages }, UpdateKind.NEEDS_YOU, waitingIds)

    val rest = updates.filter { it.kind != UpdateKind.NEEDS_YOU && it.chat.conversationId !in waitingIds }
    val shown = (waitingIds + rest.map { it.chat.conversationId }).toMutableSet()
    val byStatus = agents.sortedWith(Spaces.coordinatorFirst.thenByDescending(Spaces::updatedMs))
        .groupBy { if (it.id in askedByCoordinators) BotVisualStatus.NEEDS_ATTENTION else visualStatus(it) }
    return HomeInbox(
        waitingAgents = byStatus[BotVisualStatus.NEEDS_ATTENTION].orEmpty(),
        questions = questions,
        toDo = toDo,
        finishedAgents = byStatus[BotVisualStatus.COMPLETED].orEmpty(),
        finishedChats = rest.filter { it.kind == UpdateKind.TO_REVIEW } +
            fromRows(rows.filter { it.tab == "info" && it.unread }, UpdateKind.TO_REVIEW, shown),
        runningAgents = byStatus[BotVisualStatus.WORKING].orEmpty(),
        runningChats = rest.filter { it.kind == UpdateKind.WORKING },
        reading = reading,
        asked = askedByCoordinators,
    )
}

internal fun resolveChatForInboxRow(state: CompanionState, row: InboxRow): Chat? {
    val origin = row.origin ?: return null
    origin.groupId?.let { groupId ->
        return state.rooms.firstOrNull { it.id == groupId }
            ?.let { state.chat(ChatTarget.Room(it.id, origin.threadId)) ?: Chat.RoomChat(it) }
    }
    val bot = state.bots.firstOrNull { it.id == origin.botId } ?: return null
    return Chat.BotChat(bot.forTask(origin.threadId) ?: bot)
}
