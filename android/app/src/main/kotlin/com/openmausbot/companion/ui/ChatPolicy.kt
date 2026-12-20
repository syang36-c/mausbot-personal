package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.AttachedMessageContent
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.DraftProvenance
import com.openmausbot.companion.core.CardAction
import com.openmausbot.companion.core.CardChoice
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatSummary
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.PendingApproval
import com.openmausbot.companion.core.Reaction
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.SearchHit
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.TranscriptRow
import com.openmausbot.companion.core.isArchived
import com.openmausbot.companion.core.isClosed
import com.openmausbot.companion.core.isUserAuthored
import com.openmausbot.companion.core.peerAskContent
import com.openmausbot.companion.core.webhookContent
import com.openmausbot.companion.storage.AppLanguage
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Turning a chat destination into a chat, honestly.
 *
 * A notification tap can arrive at a cold start, before the stream has said
 * hello and the fleet has been hydrated — and so can a navigation stack restored
 * after the process was killed. At that moment nothing exists, and treating "not
 * found" as "deleted" would bounce the reader straight back to the roster — the
 * tap would open nothing, which is the one thing the notification promised.
 *
 * `cursor` is the honest signal: `Session` commits `resetCursor` only after a
 * cold hydrate succeeds, and a fresh process starts with none.
 */
object ThreadResolution {
    sealed interface Result {
        data class Open(val chat: Chat) : Result

        /** Nothing has been hydrated yet — wait, do not conclude anything. */
        data object Waiting : Result

        /** The fleet is known and this thread is not in it. */
        data object Gone : Result
    }

    fun hydrated(state: CompanionState): Boolean =
        state.cursor != null || state.bots.isNotEmpty() || state.rooms.isNotEmpty()

    /** The chat behind a thread id, or null while it is unknown either way. */
    fun chatOrNull(state: CompanionState, threadId: String): Chat? =
        (resolve(state, threadId) as? Result.Open)?.chat

    /** Bot selection is local; a room follows its shared current conversation. */
    fun resolve(state: CompanionState, destination: Destination.Conversation): Result =
        when (destination) {
            is Destination.Chat -> when (val target = destination.target) {
                is ChatTarget.Bot -> state.chat(target)
                is ChatTarget.Room -> state.rooms.firstOrNull { it.id == target.roomId }?.let(Chat::RoomChat)
            }?.let(Result::Open) ?: unknown(state)
            is Destination.Thread -> resolve(state, destination.threadId)
        }

    fun resolve(state: CompanionState, threadId: String): Result {
        state.botForThread(threadId)?.let { return Result.Open(Chat.BotChat(it)) }
        state.roomForThread(threadId)?.let { return Result.Open(Chat.RoomChat(it)) }
        state.rooms
            .firstOrNull { room -> room.tasks.orEmpty().any { it.threadId == threadId } }
            ?.let { room -> state.chat(ChatTarget.Room(room.id, threadId)) }
            ?.let { return Result.Open(it) }
        return unknown(state)
    }

    private fun unknown(state: CompanionState): Result =
        if (hydrated(state)) Result.Gone else Result.Waiting
}

/** A gap in time is worth marking; a timestamp on every message is just noise. */
object TranscriptLayout {
    /** iOS: `messages[i].at - messages[i - 1].at > 30 * 60 * 1000`. */
    const val GAP_MILLIS: Double = 30.0 * 60.0 * 1000.0

    fun startsNewStretch(messages: List<Message>, index: Int): Boolean {
        if (index <= 0) return true
        if (index >= messages.size) return false
        return messages[index].at - messages[index - 1].at > GAP_MILLIS
    }

    /** Same rule after [TranscriptRow.ActivityRun] has folded several receipts. */
    fun startsNewRowStretch(rows: List<TranscriptRow>, index: Int): Boolean {
        if (index <= 0) return true
        if (index >= rows.size) return false
        return rows[index].at - rows[index - 1].endAt > GAP_MILLIS
    }

    /**
     * True when the next message is from someone else (or there is none), which is
     * where a run of bubbles gets its tail — one per run, like every messaging app,
     * rather than one per bubble. The port of `endsRun` in `ios/App/ChatView.swift`.
     *
     * The three ways a run breaks, in the Swift's order: the role changes, the
     * speaker's name changes, or the next row is not text — a card or a tool chip
     * between two texts breaks the run visually. What this message itself is is
     * deliberately not asked: only [TextBubble] draws a tail, so an activity chip
     * that is followed by more text costs the run nothing.
     */
    fun endsRun(messages: List<Message>, index: Int): Boolean {
        val next = messages.getOrNull(index + 1) ?: return true
        val current = messages.getOrNull(index) ?: return true
        if (current.role != next.role) return true
        // A peer ask / incident report is another bot's voice inside a USER
        // line (PC 0.1.206 sends group=null, so role and sender cannot tell
        // it apart). It breaks the run on either side so an adjacent person
        // bubble keeps its tail instead of merging into it.
        if (current.peerAskContent != null || next.peerAskContent != null) return true
        if (current.from?.name != next.from?.name) return true
        return next.kind != Message.Kind.TEXT
    }

    /** A folded activity run is one non-text neighbour for bubble-tail purposes. */
    fun endsRowRun(rows: List<TranscriptRow>, index: Int): Boolean {
        val next = rows.getOrNull(index + 1) ?: return true
        val current = rows.getOrNull(index) ?: return true
        if (current.role != next.role) return true
        // Same rule as [endsRun], read through the row's head message.
        if (current.head.peerAskContent != null || next.head.peerAskContent != null) return true
        if (current.senderName != next.senderName) return true
        return next.kind != Message.Kind.TEXT
    }

    /** Which side the tail hangs from, or none while the run continues. */
    fun tail(message: Message, endsRun: Boolean): BubbleTail = when {
        !endsRun -> BubbleTail.NONE
        // Peer-ask / incident-report lines arrive as role USER but render as someone else's message.
        message.isUserAuthored -> BubbleTail.TRAILING
        else -> BubbleTail.LEADING
    }
}

/**
 * Roster search. Local filtering always; the remote `GET /api/search` only past
 * two characters and after a 250ms quiet period (§10).
 */
object SearchPolicy {
    const val MIN_LENGTH: Int = 2
    const val DEBOUNCE_MILLIS: Long = 250L

    sealed interface Decision {
        /** Too short — drop any hits and stop showing the spinner. */
        data object Clear : Decision

        /** Long enough — spin, wait out the debounce, then ask the computer. */
        data class Remote(val query: String) : Decision
    }

    fun decide(raw: String): Decision =
        if (raw.trim().length >= MIN_LENGTH) Decision.Remote(raw) else Decision.Clear

    /** Local filter: name, role chip, preview — case-insensitive, like iOS. */
    fun matches(summary: ChatSummary, query: String): Boolean {
        if (query.isEmpty()) return true
        return summary.chat.name.contains(query, ignoreCase = true) ||
            summary.chat.subtitle.contains(query, ignoreCase = true) ||
            summary.preview.contains(query, ignoreCase = true)
    }

    fun filter(summaries: List<ChatSummary>, query: String): List<ChatSummary> =
        if (query.isEmpty()) summaries else summaries.filter { matches(it, query) }

    /**
     * Whether the chosen scope has nothing to list. A search still waiting on the
     * computer has not answered yet, so it never counts as empty.
     */
    internal fun nothingToShow(filter: SearchFilter, rows: List<ChatSummary>, hits: List<SearchHit>, fetching: Boolean): Boolean {
        if (fetching) return false
        val chats = rows.any {
            when (filter) {
                SearchFilter.ALL -> true
                SearchFilter.MESSAGES -> false
                SearchFilter.BOTS -> it.chat is Chat.BotChat
                SearchFilter.GROUPS -> it.chat is Chat.RoomChat
            }
        }
        val messages = (filter == SearchFilter.ALL || filter == SearchFilter.MESSAGES) && hits.isNotEmpty()
        return !chats && !messages
    }
}

/**
 * Everything the composer's + can do — the port of `plusActions` in
 * `ios/App/ChatView.swift`.
 *
 * One list, one door. The name pill stopped being a second one when it became
 * the way into an agent's profile, so every action lives here, including both
 * export formats. The computer and interrupt remain bot ideas; non-DM rooms
 * with a task list get the same task controls as an agent. Exporting is not a
 * bot idea — a room has a transcript like anything else.
 */
enum class ChatActionId { PHOTOS, FILES, NEW_TASK, TASKS, WATCH_COMPUTER, SETTINGS, SHARE_MARKDOWN, SHARE_JSON, INTERRUPT }

data class ChatAction(
    val id: ChatActionId,
    val title: String,
    /** The line under the title, which the sheet has room for. */
    val subtitle: String,
    val destructive: Boolean = false,
    val enabled: Boolean = true,
)

object ChatActions {
    /**
     * What the + opens, in the Swift's order.
     *
     * [hasPendingApproval] is deliberately without a default: it is read only by
     * the channel's "New task", and a call site that forgot it would offer a
     * fresh thread over the one question on screen that only a person can
     * answer.
     */
    fun sheet(
        chat: Chat,
        hasPendingApproval: Boolean,
        canAddAttachment: Boolean,
        strings: AppStrings = AppStrings.forLanguage(AppLanguage.EN),
    ): List<ChatAction> {
        val bot = (chat as? Chat.BotChat)?.bot
        val out = mutableListOf<ChatAction>()
        // Attachments first, for a bot and a room alike — the order of iOS's
        // `plusActions`. [canAddAttachment] is false at the four-item cap and
        // while a send or an import is in flight.
        out += ChatAction(
            id = ChatActionId.PHOTOS,
            title = strings.plusPhotosTitle,
            subtitle = strings.plusPhotosSubtitle,
            enabled = canAddAttachment,
        )
        out += ChatAction(
            id = ChatActionId.FILES,
            title = strings.plusFilesTitle,
            subtitle = strings.plusFilesSubtitle,
            enabled = canAddAttachment,
        )
        if (bot != null) {
            out += ChatAction(
                id = ChatActionId.NEW_TASK,
                title = strings.plusNewThreadTitle,
                subtitle = strings.plusNewThreadBotSubtitle(bot.name),
                enabled = TaskRules.canCreate(bot),
            )
            out += ChatAction(
                id = ChatActionId.TASKS,
                title = strings.plusThreadsTitle,
                subtitle = strings.plusThreadsSubtitle,
            )
            out += ChatAction(
                id = ChatActionId.SETTINGS,
                title = strings.plusBotSettingsTitle,
                subtitle = strings.plusBotSettingsSubtitle,
            )
            out += ChatAction(
                id = ChatActionId.WATCH_COMPUTER,
                title = strings.plusWatchComputerTitle,
                subtitle = strings.plusWatchComputerSubtitle(bot.name),
            )
        } else if (chat.supportsTasks) {
            out += ChatAction(
                id = ChatActionId.NEW_TASK,
                title = strings.plusNewThreadTitle,
                subtitle = strings.plusNewThreadRoomSubtitle(chat.name),
                // iOS: `disabled: current.busy || hasPendingApproval`, on the room
                // branch only — a channel waiting on an answer does not get a
                // second thread started over it.
                enabled = !chat.busy && !hasPendingApproval,
            )
            out += ChatAction(
                id = ChatActionId.TASKS,
                title = strings.plusThreadsTitle,
                subtitle = strings.plusThreadsSubtitle,
            )
        }
        out += ChatAction(
            id = ChatActionId.SHARE_MARKDOWN,
            title = strings.plusShareMarkdownTitle,
            subtitle = strings.plusShareMarkdownSubtitle,
        )
        out += ChatAction(
            id = ChatActionId.SHARE_JSON,
            title = strings.plusShareJsonTitle,
            subtitle = strings.plusShareJsonSubtitle,
        )
        if (chat.busy && bot != null) {
            out += ChatAction(
                id = ChatActionId.INTERRUPT,
                title = strings.plusInterruptTitle,
                subtitle = strings.plusInterruptSubtitle,
                destructive = true,
            )
        }
        return out
    }
}

/**
 * How the roster arranges itself — the port of `ios/App/ChatListView.swift`.
 *
 * Messages-shaped: your groups across the top, every bot below, and a floating
 * bar at the bottom whose pill is Updates. Which chats are rows and which are
 * tiles is decided here rather than in the composable, because it is a rule and
 * not a layout.
 */
object RosterLayout {
    /**
     * What a search shows: every kind of chat the query matches. Only a search
     * asks — an unsearched roster is assembled section by section from the
     * fleet's own partition, so there is no list to filter there.
     */
    fun rows(summaries: List<ChatSummary>, query: String): List<ChatSummary> =
        SearchPolicy.filter(summaries, query)

    /**
     * Whether the unsearched roster has any row at all. Rooms live in the strip
     * and tiles are not rows, so "no bots yet" is about bots — which is also
     * what the empty state says.
     */
    fun listsAnyBot(summaries: List<ChatSummary>): Boolean =
        summaries.any { it.chat is Chat.BotChat }

    /** The strip is part of the roster, not of a search result. */
    fun showsGroups(query: String): Boolean = query.isEmpty()

    /**
     * The chats a pending approval is waiting in — what puts "Waiting on you" on a
     * row. [pending] is passed in because [CompanionState.pendingApprovals] walks
     * every thread's transcript and the screen already holds the answer.
     */
    fun waitingChats(state: CompanionState, pending: List<PendingApproval>): Set<String> {
        // A task the computer reports as waiting also counts: a pending card in a thread this phone
        // has not loaded is not in any transcript, but the task's own activity still says so.
        val waitingTasks = (state.bots.flatMap { it.tasks.orEmpty() } + state.rooms.flatMap { it.tasks.orEmpty() })
            .filter { it.activity == "waiting-on-you" && !it.isClosed && !it.isArchived }
            .map { it.threadId }
        return (pending.map { it.threadId } + waitingTasks).mapNotNullTo(mutableSetOf()) {
            ThreadResolution.chatOrNull(state, it)?.id
        }
    }

    /** The first two of these are the faces a group tile stacks. */
    fun memberBots(state: CompanionState, room: Room): List<Bot> =
        room.memberIds.mapNotNull { state.bot(it) }

    /**
     * What a collapsed department header should say about the work inside it.
     * Unread and working travel with the visible rows themselves; waiting means
     * one of them holds a pending card ([waitingChatIds] uses chat ids, the same
     * set the rows use for "Waiting on you").
     */
    data class SectionAttentionState(
        val unread: Boolean = false,
        val waiting: Boolean = false,
        val working: Boolean = false,
    ) {
        val showsDot: Boolean get() = unread || waiting || working
    }

    fun sectionAttentionState(
        bots: List<Bot>,
        rooms: List<Room>,
        waitingChatIds: Set<String>,
    ): SectionAttentionState = SectionAttentionState(
        unread = bots.any { bot -> bot.unread || bot.tasks.orEmpty().any { it.unread == true } } ||
            rooms.any { it.unread },
        waiting = bots.any { it.id in waitingChatIds } || rooms.any { it.id in waitingChatIds },
        working = bots.any { it.busy == true } ||
            rooms.any { it.working || it.busyBotId != null },
    )

    /**
     * A department group chat stays in its sidebar section only when it has
     * something to say — the desktop's `departmentRoomShown` rule: messages,
     * unread, working, a busy bot, more than one thread, or the selected room.
     */
    fun departmentRoomShown(
        room: Room,
        selectedRoomId: String?,
        hasMessages: Boolean,
    ): Boolean =
        hasMessages ||
            room.unread ||
            room.working ||
            room.busyBotId != null ||
            (room.tasks?.size ?: 1) > 1 ||
            room.id == selectedRoomId

    /** Home's room groups, split the way the desktop sidebar's `gh()` splits them. */
    data class HomeRooms(val channels: List<Room>, val botChats: List<Room>)

    /**
     * Channels (Everyone and unsectioned rooms) stay apart from bot-to-bot
     * threads (DM rooms). The desktop gives bot chats their own heading
     * (`sidebar.section.botChats`) instead of mixing them into channels.
     */
    fun homeRooms(rooms: List<Room>): HomeRooms = HomeRooms(
        channels = rooms.filter { it.dm != true && !it.belongsToDepartmentSection() },
        botChats = rooms.filter { it.dm == true },
    )

    /** The desktop's own heading for DM rows. */
    fun botChatsSectionLabel(lang: UiLanguage): String =
        lang.pick(en = "Bot threads", zh = "机器人对话")

    /** The header's second line: who this phone is paired with, and how it is doing. */
    fun headerSubtitle(
        connectionName: String?,
        status: Session.Status,
        lang: UiLanguage = UiLanguage.EN,
    ): String {
        val notPaired = lang.pick(en = NOT_PAIRED, zh = "未配对")
        val name = connectionName ?: notPaired
        return when (status) {
            Session.Status.Live -> "$name · ${lang.pick(en = "connected", zh = "已连接")}"
            Session.Status.Connecting -> "$name · ${lang.pick(en = "connecting…", zh = "连接中…")}"
            is Session.Status.Offline -> "$name · ${lang.pick(en = "offline", zh = "离线")}"
            Session.Status.Unauthorized -> "$name · ${lang.pick(en = "unpaired", zh = "未配对")}"
            // The one branch that drops the name: unpaired has no computer to name.
            Session.Status.Unpaired -> notPaired
        }
    }

    /** What the confirm dialogs for permanent deletion say, matching the desktop's `sidebar.confirm.deleteBody` and `sidebar.room.deleteChannelBody`. */
    fun deleteBotBody(name: String, lang: UiLanguage): String = lang.pick(
        en = "This permanently deletes $name, its conversations, files, memory, automations and any desktop it owns, including the files and browser logins on those desktops. Desktops shared by a department stay. This cannot be undone.",
        zh = "这会永久删除 $name、它的对话、文件、记忆、自动化，以及该机器人拥有的所有桌面，包括这些桌面上的文件和浏览器登录信息。部门共享的桌面会保留。此操作无法撤销。",
    )

    fun deleteRoomBody(name: String, lang: UiLanguage): String = lang.pick(
        en = "This permanently deletes the $name group chat, its messages, and every thread in it, and turns off the routines that run there. The bots in it are not deleted. This cannot be undone.",
        zh = "这会永久删除群组聊天 $name、其中的消息以及里面的所有对话，并停止在那里运行的例行任务。其中的机器人不会被删除。此操作无法撤销。",
    )

    /**
     * A section heading. Uppercased by the invariant rules, which is what Swift's
     * `uppercased()` does — a reader in `tr-TR` must still read BOTS, not BOTS
     * spelled with a dotted capital.
     */
    fun sectionLabel(text: String): String = text.uppercase()

    private const val NOT_PAIRED = "Not paired"
}

/**
 * The floating bar's two faces: Updates beside the two round actions, or the
 * search field beside Cancel (`bottomBar` in `ios/App/ChatListView.swift`).
 *
 * Cancel takes the query with it, which is what returns the list to bots-only and
 * puts the groups strip back — so the two are one state, not two.
 */
data class RosterBar(val searchOpen: Boolean = false, val query: String = "") {
    fun openSearch(): RosterBar = copy(searchOpen = true)

    fun cancelSearch(): RosterBar = RosterBar(searchOpen = false, query = "")

    fun typed(text: String): RosterBar = copy(query = text)

    /** iOS clears the field without closing it; Cancel is what closes it. */
    fun clearQuery(): RosterBar = copy(query = "")
}

/** How much visual weight an approval option carries. */
enum class OptionEmphasis {
    /** The accented, filled button — anything that lets the bot continue. */
    PRIMARY,

    /** Quieter, for the refusal. */
    SECONDARY,
}

internal class InboxApproval(update: ChatUpdate) {
    private val threadId = update.chat.threadId
    private val messageId = update.message?.id
    private val card = update.card

    private sealed interface State {
        data class Confirming(val choice: CardChoice) : State
        data class Sending(val choice: CardChoice) : State
    }

    private var state by mutableStateOf<State?>(null)
    val confirmation get() = (state as? State.Confirming)?.choice
    val sending get() = state is State.Sending

    fun select(choice: CardChoice) {
        if (state == null) state = State.Confirming(choice)
    }

    fun dismiss() {
        if (!sending) state = null
    }

    fun begin(current: CompanionState, choice: CardChoice): Boolean {
        when (val active = state) {
            null -> if (choice.action != CardAction.DENY) return false
            is State.Confirming -> if (active.choice != choice) return false
            is State.Sending -> return false
        }
        val latest = current.pendingApprovals.firstOrNull { it.threadId == threadId }
        dismiss()
        if (latest == null || latest.message.id != messageId || latest.message.card != card ||
            card == null || choice !in card.choices || choice.action == CardAction.UNAVAILABLE
        ) return false
        state = State.Sending(choice)
        return true
    }

    fun finish(choice: CardChoice) {
        if (state == State.Sending(choice)) state = null
    }
}

object ApprovalChoices {
    fun reviewDetails(card: OptionCard, lang: UiLanguage): String {
        if (card.reviewCommand != null) return buildList {
            add(card.reviewCommand)
            card.reviewReason?.takeIf { it.isNotBlank() }?.let { add("${lang.pick("Reason", "原因")} · $it") }
        }.joinToString("\n\n")
        if (card.tool == "shell" && card.isPending) return lang.pick(
            "Full command details are unavailable. Deny this request and ask for it again.",
            "完整命令详情不可用。请拒绝此请求并让机器人重新发送。",
        )
        val calls = card.outboundRequest?.calls ?: return card.subtitle
        if (calls.none { it.review != null }) return card.subtitle
        val reviews = calls.map { call ->
            buildList {
                add(listOfNotNull(call.app, call.label).joinToString(" · "))
                fun field(name: String, value: String?) {
                    if (!value.isNullOrBlank()) add("$name · $value")
                }
                call.review?.let {
                    field(lang.pick("To", "收件人"), it.to)
                    field(lang.pick("Cc", "抄送"), it.cc)
                    field(lang.pick("Bcc", "密送"), it.bcc)
                    field(lang.pick("Subject", "主题"), it.subject)
                    field(lang.pick("Attachments", "附件"), it.attachments)
                }
            }.joinToString("\n")
        }
        return (reviews + card.subtitle).joinToString("\n\n")
    }

    fun isRefusal(option: String): Boolean = OptionCard.isRefusal(option)

    fun emphasis(option: CardChoice): OptionEmphasis =
        if (option.action == CardAction.DENY) OptionEmphasis.SECONDARY else OptionEmphasis.PRIMARY

    fun alwaysAllowChoice(card: OptionCard): CardChoice? {
        if (!card.isPending || card.allowKey.isNullOrBlank() || card.requestType == "question") return null
        if (!card.isPermission) return card.choices.firstOrNull { !isRefusal(it.label) }
        if (card.standingGrantKey == null) return null
        val allows = card.choices.filter { it.action.behavior == "allow" }
        return allows.firstOrNull { it.label.equals("Allow", ignoreCase = true) } ?: allows.firstOrNull()
    }

    fun standingGrant(card: OptionCard, chat: Chat): CardChoice? =
        if (chat is Chat.BotChat && card.standingGrantKey != null) alwaysAllowChoice(card) else null
}

/**
 * What a search hit shows about who said it — `ios/App/ChatListView.swift` puts a
 * person glyph on a user hit and a speech bubble on a bot one, so two hits with
 * the same words are still told apart.
 */
object SearchHitRole {
    fun isFromUser(role: Message.Role): Boolean = role == Message.Role.USER

    /** The glyph carries meaning, so it carries a description too. */
    fun contentDescription(role: Message.Role, name: String, lang: UiLanguage = UiLanguage.EN): String =
        if (isFromUser(role)) {
            lang.pick(en = "Your message", zh = "你的消息")
        } else {
            lang.pick(en = "Message from $name", zh = "来自 $name 的消息")
        }

    /** Opening a hit off the saved branch makes that branch the one the bot continues from, as on the desktop (`search.otherVersion`). */
    fun otherVersionNote(onActivePath: Boolean, lang: UiLanguage): String? =
        if (onActivePath) null else lang.pick(en = "other version", zh = "其他版本")
}

/**
 * What a message offers the clipboard.
 *
 * The long press belongs to the message menu. Body text is selectable only
 * while that one message is the selection target, so the two gestures never
 * share a press. Copy is still in the menu for the reader who wants the
 * command, the URL or the approval detail without selecting it.
 */
object MessageActions {
    /** The text worth putting on the clipboard, or null when there is none. */
    fun copyableText(message: Message): String? = when (message.kind) {
        Message.Kind.TEXT, Message.Kind.UNKNOWN -> message.peerAskContent?.body
            ?.takeIf { it.isNotBlank() }
            ?: message.text
                ?.let { message.webhookContent?.task ?: AttachedMessageContent.parse(it).text }
                ?.takeIf { it.isNotBlank() }
        // An approval card is worth copying for what it is asking to do.
        Message.Kind.OPTIONS -> message.card
            ?.let { card -> listOf(card.title, card.subtitle).filter { it.isNotBlank() } }
            ?.takeIf { it.isNotEmpty() }
            ?.joinToString("\n\n")
        // A tool chip is context, a screenshot is pixels, a digest is a log line.
        Message.Kind.ACTIVITY, Message.Kind.SCREEN, Message.Kind.DIGEST -> null
        Message.Kind.COMPACTION -> message.compaction?.summary ?: message.text?.takeIf { it.isNotBlank() }
        Message.Kind.WIDGET, Message.Kind.SIGNIN, Message.Kind.CONNECTOR -> message.text?.takeIf { it.isNotBlank() }
        Message.Kind.SECRET -> message.secret
            ?.let { s -> listOf(s.label, s.description).filter { it.isNotBlank() } }
            ?.takeIf { it.isNotEmpty() }
            ?.joinToString("\n\n")
            ?: message.text?.takeIf { it.isNotBlank() }
    }

    /**
     * Original user text can be retried only when it has no uploaded payload.
     * Retrying an attachment message would either leak its computer-local path
     * or silently resend a message without the file. Peer-ask / incident-report
     * lines are other bots' messages, never the person's own edit to retry.
     */
    fun editableText(message: Message): String? {
        if (!message.isUserAuthored || message.kind != Message.Kind.TEXT) return null
        if (message.webhookContent != null) return null
        val raw = message.text ?: return null
        if (AttachedMessageContent.parse(raw).attachments.isNotEmpty()) return null
        return raw
    }
}

/** The message the composer will quote. [snippet] is already collapsed. */
data class ReplyTarget(val messageId: String, val snippet: String)

/**
 * The quote prefixed to an outgoing chat message. Pure: the composer calls
 * [outgoing] with the snippet it is showing and the text the person typed.
 */
object ReplyQuote {
    const val SNIPPET_MAX: Int = 120

    private val COLLAPSE_WHITESPACE = Regex("\\s+")

    /** Newlines and runs of whitespace become one space, then trim, then cut. */
    fun snippet(text: String): String =
        COLLAPSE_WHITESPACE.replace(text, " ").trim().take(SNIPPET_MAX)

    /** Empty [snippet] leaves [typed] untouched. Otherwise a markdown quote. */
    fun outgoing(snippet: String, typed: String): String =
        if (snippet.isEmpty()) typed else "> $snippet\n\n$typed"
}

/** Reactions, grouped for display. `by == "user"` is yours. */
data class ReactionGroup(val emoji: String, val count: Int, val mine: Boolean)

object Reactions {
    val CHOICES: List<String> = listOf("👍", "❤️", "😂", "🎉", "👀")

    fun group(reactions: List<Reaction>): List<ReactionGroup> =
        reactions.groupBy { it.emoji }
            .map { (emoji, all) -> ReactionGroup(emoji, all.size, all.any { it.by == "user" }) }
            .sortedBy { it.emoji }
}

/** What the round action at the composer's end does. Non-empty input
 * sends even while busy (steering or queuing on the server); otherwise
 * a running stoppable turn interrupts, and an empty idle composer idles. */
enum class ComposerMode { INTERRUPT, SEND, IDLE }

object ComposerModeRules {
    /**
     * Sendable input takes precedence over [busy]: when text or attachments are
     * present and nothing is in flight, the composer offers Send (which steers
     * or queues on the server). Otherwise, if [busy] and [canInterrupt], it
     * offers Interrupt; otherwise Idle.
     */
    fun mode(
        busy: Boolean,
        canInterrupt: Boolean,
        draft: String,
        attached: Int,
        preparing: Boolean,
        sending: Boolean,
    ): ComposerMode = when {
        AttachmentImportRules.canSend(draft, attached, preparing, sending) -> ComposerMode.SEND
        busy && canInterrupt -> ComposerMode.INTERRUPT
        else -> ComposerMode.IDLE
    }
}

/** The five commands, by what selecting one does rather than by its label. */
enum class SlashCommandId { COMPUTER, TASKS, DIFF, RETRY, STEER }

/**
 * What a command *is*, which is not always a message.
 *
 * iOS carries a `command: String` on every item and then switches on the id
 * before deciding whether to send it, which leaves `/computer` holding a string
 * that must never reach the wire. Modelling the outcome instead makes that
 * impossible: only [Send] carries a prompt, so there is nothing to send by
 * accident.
 */
sealed interface SlashEffect {
    data object OpenComputer : SlashEffect

    data object OpenTasks : SlashEffect

    /** Sent immediately, exactly as typing it would have been. */
    data class Send(val prompt: String) : SlashEffect
}

data class SlashCommand(
    val id: SlashCommandId,
    /** The literal command, which is also what the card reads. */
    val title: String,
    val description: String,
    val effect: SlashEffect,
)

/**
 * The slash-command HUD — the port of `CommandSkillHUDView` in
 * `ios/App/Composer/CommandSkillHUDView.swift` and the composer that drives it.
 *
 * Local, and deliberately so: these five are the phone's own shortcuts into
 * navigation it already has and prompts the bot already understands. There is no
 * skills endpoint behind them and there must not be one — a HUD that had to ask
 * the computer what it could offer would be empty in exactly the situation the
 * shortcuts exist for.
 */
object SlashCommands {
    val ALL: List<SlashCommand> = listOf(
        SlashCommand(
            id = SlashCommandId.COMPUTER,
            title = "/computer",
            description = "Open live screen & desktop controls",
            effect = SlashEffect.OpenComputer,
        ),
        SlashCommand(
            id = SlashCommandId.TASKS,
            title = "/threads",
            description = "View and manage threads",
            effect = SlashEffect.OpenTasks,
        ),
        SlashCommand(
            id = SlashCommandId.DIFF,
            title = "/diff",
            description = "Inspect latest git changes and patches",
            effect = SlashEffect.Send("Show git diff and list modified files"),
        ),
        SlashCommand(
            id = SlashCommandId.RETRY,
            title = "/retry",
            description = "Retry the last turn with fresh context",
            effect = SlashEffect.Send("Please retry the last turn"),
        ),
        SlashCommand(
            id = SlashCommandId.STEER,
            title = "/steer",
            description = "Steer and redirect active execution",
            effect = SlashEffect.Send("Pause and explain your current plan"),
        ),
    )

    /** What is left once the computer-only shortcut is gone. */
    val IN_ROOM: List<SlashCommand> = ALL.filterNot { it.id == SlashCommandId.COMPUTER }

    /** Older sidecars omit room tasks and cannot accept the task routes. */
    val IN_LEGACY_ROOM: List<SlashCommand> = IN_ROOM.filterNot { it.id == SlashCommandId.TASKS }

    /**
     * The computer is bot-only. A non-DM room exposes tasks when the paired
     * desktop advertises them through a non-null task list.
     *
     * Both answers are constants, so the composer can ask on every recomposition
     * without allocating a list per streamed token.
     */
    fun forChat(chat: Chat): List<SlashCommand> = when (chat) {
        is Chat.BotChat -> ALL
        is Chat.RoomChat -> if (chat.supportsTasks) IN_ROOM else IN_LEGACY_ROOM
    }

    fun forChat(chat: Chat, lang: UiLanguage): List<SlashCommand> {
        val base = forChat(chat)
        if (lang == UiLanguage.EN) return base
        return base.map { cmd ->
            when (cmd.id) {
                SlashCommandId.COMPUTER -> cmd.copy(description = "打开实时屏幕与电脑控制")
                SlashCommandId.TASKS -> cmd.copy(description = "查看与管理对话线程")
                SlashCommandId.DIFF -> cmd.copy(description = "查看最新 git 变更与补丁")
                SlashCommandId.RETRY -> cmd.copy(description = "使用新上下文重试上一轮")
                SlashCommandId.STEER -> cmd.copy(description = "引导并调整当前执行")
            }
        }
    }

    /**
     * Typing a `/` is the other way in — and typing anything else is the way
     * out, which is why this is the whole answer and not just "should it open".
     */
    fun opensOnDraft(draft: String): Boolean = draft.startsWith("/")

    /**
     * The HUD state a chat opens with, given the draft it opens with.
     *
     * Mount is not a special case, and that is the whole point. iOS keeps
     * `draft` and `showCommandHUD` together in one `ChatView` for as long as the
     * chat is on screen, so presenting Computer over it cannot separate them.
     * Android takes `ChatScreen` out of composition for that push and restores
     * the draft from the holder on the way back, and rebuilds it from the typed
     * snapshot after the process was recreated — so the panel has to be derived
     * from the text rather than assumed shut, or the chat comes back with `/dif`
     * in the field and nothing above it.
     *
     * Named apart from [opensOnDraft] only so the entry path is something a test
     * can hold: the rule is deliberately the same one.
     */
    fun openOnEntry(restoredDraft: String): Boolean = opensOnDraft(restoredDraft)

    /**
     * Filtered by what is after the `/`, over the title *and* the description —
     * so `/git` finds `/diff` by what it does, not only by what it is called. A
     * lone `/` filters nothing.
     */
    fun matching(commands: List<SlashCommand>, draft: String): List<SlashCommand> {
        if (!draft.startsWith("/") || draft.length <= 1) return commands
        val query = draft.drop(1).lowercase()
        return commands.filter {
            it.title.lowercase().contains(query) || it.description.lowercase().contains(query)
        }
    }

    /**
     * Closing the HUD takes back the `/` it opened on and nothing else. A draft
     * of `/dif` is four characters someone typed; deleting three of them because
     * a panel closed would be the panel editing the message.
     */
    fun draftAfterClose(draft: String): String = if (draft == "/") "" else draft
}

/** One of the four standing prompts under an empty composer. */
data class PredictiveChip(val title: String, val prompt: String, val icon: String? = null)

/**
 * The port of `PredictiveActionChipsView` in
 * `ios/App/Composer/PredictiveActionChipsView.swift`: four things worth asking
 * at the start of a turn, each sent the moment it is tapped.
 */
object PredictiveChips {
    val ALL: List<PredictiveChip> = listOf(
        PredictiveChip("Show diff", "Show latest git diff", "diff"),
        PredictiveChip("Run tests", "Run all automated tests", "tests"),
        PredictiveChip("Explain steps", "Explain the changes in detail", "explain"),
        PredictiveChip("What's next?", "What should we do next?", "next"),
    )
}

/** What sits above the composer pill, if anything. */
enum class ComposerAccessory { HUD, CHIPS, NONE }

object ComposerAccessories {
    /** iOS: `messages.contains { $0.card?.isPending == true }`. */
    fun hasPendingApproval(messages: List<Message>): Boolean =
        messages.any { it.card?.isPending == true }

    /**
     * The HUD wins when it is open; otherwise the chips, but only on an empty
     * draft, only while the bot is idle, and only with nothing waiting to be
     * approved. All three matter: a chip sends immediately, so offering one
     * beside half a sentence would throw the sentence away, offering one to a
     * busy bot earns a 409, and offering one over a pending approval buries the
     * question the screen exists to ask.
     *
     * [hasQuickReplies] carries no default for the same reason [PredictiveChipsRow]
     * no longer does: the reader can empty the row, and a call site that forgot
     * to say so would put chips back over an emptied composer.
     */
    fun accessory(
        hudOpen: Boolean,
        draft: String,
        busy: Boolean,
        pendingApproval: Boolean,
        hasQuickReplies: Boolean,
        /** A pending attachment is half a message too; a chip would send without it. */
        hasAttachments: Boolean,
    ): ComposerAccessory = when {
        hudOpen -> ComposerAccessory.HUD
        draft.isEmpty() && !hasAttachments && !busy && !pendingApproval && hasQuickReplies -> ComposerAccessory.CHIPS
        else -> ComposerAccessory.NONE
    }
}

object FirstPagePolicy {
    /** A roster preview row is not the page: a failed load of the real one keeps its retry row above whatever is already shown. */
    fun showsRow(transcriptEmpty: Boolean, pageLoaded: Boolean, loadFailed: Boolean): Boolean =
        !pageLoaded && (transcriptEmpty || loadFailed)
}

object ComposerDraftPolicy {
    /** A failed send puts the words back in front of whatever the reader has typed since. */
    fun afterFailedSend(original: String, typedSince: String): String = when {
        original.isEmpty() -> typedSince
        typedSince.isEmpty() -> original
        else -> original + "\n" + typedSince
    }

    /** The same merge for the typed-only half, so words that were dictated stay out of what is saved. */
    fun provenanceAfterFailedSend(original: DraftProvenance, since: DraftProvenance): DraftProvenance = DraftProvenance(
        typedSnapshot = afterFailedSend(original.typedSnapshot, since.typedSnapshot),
        contaminated = original.contaminated || since.contaminated,
    )
}

/**
 * Auto-follow rules for transcript and room-feed lists: follow new messages and
 * streaming deltas while the user is near the bottom, and never yank them back
 * down when they scrolled up to read history.
 */
object ScrollFollowPolicy {
    /**
     * Follow stops the moment the reader scrolls and resumes when they are back at the bottom;
     * a list that grew under them (canScrollForward flipping before the follow scroll lands)
     * changes nothing. Position, not item index: a last bubble taller than the screen is
     * "visible" long after the reader has left its end.
     */
    fun followAfterScroll(userScrolling: Boolean, canScrollForward: Boolean, following: Boolean): Boolean = when {
        userScrolling -> false
        !canScrollForward -> true
        else -> following
    }

    fun shouldScrollOnUpdate(
        settled: Boolean,
        autoFollow: Boolean,
        itemCount: Int,
    ): Boolean = settled && autoFollow && itemCount > 0

    fun shouldShowJumpToBottom(
        settled: Boolean,
        autoFollow: Boolean,
        canScrollForward: Boolean,
    ): Boolean = settled && (!autoFollow || canScrollForward)
}

/** Visibility rules for the floating chat header controls. */
object ChatHeaderPolicy {
    /**
     * A chat pane that sits beside the roster does not need its own way back:
     * the roster is already on screen. Single-pane keeps the back button, which
     * is the only way out of a chat on a phone in portrait or a narrow landscape.
     */
    fun shouldShowBackButton(twoPane: Boolean = false): Boolean = !twoPane
}

/**
 * How wide the chat column is allowed to grow.
 *
 * Portrait keeps the phone-width column (560dp, centred) the transcript has
 * always used. A landscape or otherwise wide window gives the column the whole
 * pane instead, because the width is the point of turning the phone sideways.
 */
object ChatLayoutPolicy {
    val PORTRAIT_CONTENT_MAX_WIDTH: Dp = 560.dp

    fun contentMaxWidth(availableWidth: Dp, availableHeight: Dp): Dp =
        if (availableWidth > availableHeight) availableWidth
        else minOf(availableWidth, PORTRAIT_CONTENT_MAX_WIDTH)
}

/**
 * Whether a room gets the PC's thread feed. DMs are one conversation and never
 * get one, even if an older payload carries a task list; the same `supportsTasks`
 * gate the slash commands use answers it.
 */
object RoomFeedPolicy {
    fun usesThreadFeed(chat: Chat): Boolean = chat.supportsTasks
}

/** The PC header's member faces: up to three, with the remainder counted. */
data class MemberFacePreview(val shown: List<Bot>, val overflow: Int)

object RoomHeaderPolicy {
    const val MAX_MEMBER_FACES = 3

    fun memberFacePreview(
        members: List<Bot>,
        max: Int = MAX_MEMBER_FACES,
    ): MemberFacePreview {
        val shown = members.take(max.coerceAtLeast(0))
        return MemberFacePreview(shown, members.size - shown.size)
    }
}

/** Copy the PC's DM room uses where Android has the matching surface. */
object RoomCopy {
    fun emptyHint(lang: UiLanguage): String = lang.pick(
        en = "Reply here to continue the bot-to-bot conversation.",
        zh = "在这里回复，继续机器人之间的对话。",
    )

    fun dmPlaceholder(name: String, lang: UiLanguage): String = lang.pick(
        en = "Message $name (continue the conversation)",
        zh = "给 $name 发消息（继续对话）",
    )
}

/** Rules for the sign-in and connector cards: which bot to settle them as, and which actions are open. */
object RequestCardPolicy {
    fun targetBotId(chat: Chat, message: Message): String? =
        (chat as? Chat.BotChat)?.bot?.id ?: message.from?.botId

    fun drawsSignIn(message: Message): Boolean = message.kind == Message.Kind.SIGNIN && message.signIn != null

    fun drawsConnector(message: Message): Boolean = message.kind == Message.Kind.CONNECTOR && message.connector != null
}

/** Rules for rendering and submitting `kind == "secret"` credential cards. */
object SecretCardPolicy {
    fun drawsSecretCard(message: Message): Boolean =
        message.kind == Message.Kind.SECRET && message.secret != null

    fun targetBotId(chat: Chat, message: Message): String? =
        (chat as? Chat.BotChat)?.bot?.id ?: message.from?.botId

    fun canSubmitFromMobile(secret: com.openmausbot.companion.core.SecretCardPayload): Boolean =
        secret.isPending && secret.isCustom

    fun canDismiss(secret: com.openmausbot.companion.core.SecretCardPayload): Boolean =
        secret.isPending
}
