package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatSummary
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.CompanionJson
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.DraftProvenance
import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.Reaction
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.SecretCardPayload
import com.openmausbot.companion.core.Sender
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.target
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Regression for the cold-start notification tap: an empty pre-hydrate state is
 * "not yet", not "deleted". Concluding the latter popped the chat screen the
 * instant it opened, so the tap led back to the roster.
 */
class ThreadResolutionTest {
    private val hydratedEmpty = CompanionState(cursor = "stream-1:12")

    @Test
    fun `an empty state before the first hello is not an answer`() {
        assertEquals(
            ThreadResolution.Result.Waiting,
            ThreadResolution.resolve(CompanionState(), "thread-bot-1"),
        )
        assertNull(ThreadResolution.chatOrNull(CompanionState(), "thread-bot-1"))
    }

    @Test
    fun `a hydrated fleet without the thread means it is gone`() {
        assertEquals(
            ThreadResolution.Result.Gone,
            ThreadResolution.resolve(hydratedEmpty, "thread-bot-1"),
        )
    }

    @Test
    fun `a cursor is not the only proof of hydration`() {
        // A stream resumed from a cursor that was never committed still has bots.
        val withBots = CompanionState(bots = listOf(bot()))
        assertEquals(
            ThreadResolution.Result.Gone,
            ThreadResolution.resolve(withBots, "thread-missing"),
        )
        assertTrue(ThreadResolution.hydrated(withBots))
        assertFalse(ThreadResolution.hydrated(CompanionState()))
    }

    @Test
    fun `a known bot thread resolves to its chat`() {
        val state = CompanionState(bots = listOf(bot()), cursor = "stream-1:1")
        val resolved = ThreadResolution.resolve(state, "thread-bot-1")
        assertEquals(Chat.BotChat(bot()), (resolved as ThreadResolution.Result.Open).chat)
    }

    @Test
    fun `a remote task switch keeps the original task open`() {
        val tasks = listOf(
            BotTask(threadId = "thread-bot-1", title = "First", createdAt = 0.0),
            BotTask(threadId = "thread-two", title = "Second", createdAt = 1.0),
        )
        // The chat was opened on the bot's first task.
        val before = CompanionState(bots = listOf(bot().copy(tasks = tasks)), cursor = "s:1")
        assertEquals(
            "thread-bot-1",
            ThreadResolution.chatOrNull(before, "thread-bot-1")?.threadId,
        )

        // A desktop switch moves its pointer, not this phone's destination.
        val after = CompanionState(
            bots = listOf(bot().copy(threadId = "thread-two", tasks = tasks)),
            cursor = "s:2",
        )
        val resolved = ThreadResolution.resolve(after, "thread-bot-1")
        assertTrue(resolved is ThreadResolution.Result.Open, "resolved to $resolved")
        assertEquals("thread-bot-1", (resolved as ThreadResolution.Result.Open).chat.threadId)
        assertEquals("bot-1", resolved.chat.id)
    }

    @Test
    fun `a thread belonging to no bot's tasks is still gone`() {
        val state = CompanionState(
            bots = listOf(
                bot().copy(
                    tasks = listOf(BotTask("thread-bot-1", "First", 0.0)),
                ),
            ),
            cursor = "s:1",
        )
        assertEquals(ThreadResolution.Result.Gone, ThreadResolution.resolve(state, "thread-alien"))
    }

    @Test
    fun `the open thread wins over a task list that also contains it`() {
        // Two bots, one of which lists the other's thread — the live owner wins.
        val state = CompanionState(
            bots = listOf(
                bot(id = "bot-2").copy(
                    threadId = "thread-shared",
                    tasks = listOf(BotTask("thread-shared", "Mine", 0.0)),
                ),
                bot(id = "bot-1").copy(
                    threadId = "thread-elsewhere",
                    tasks = listOf(BotTask("thread-shared", "Stale", 0.0)),
                ),
            ),
            cursor = "s:1",
        )
        assertEquals("bot-2", ThreadResolution.chatOrNull(state, "thread-shared")?.id)
    }

    @Test
    fun `a known room thread resolves to its chat`() {
        val state = CompanionState(rooms = listOf(room()), cursor = "stream-1:1")
        assertEquals(
            Chat.RoomChat(room()),
            ThreadResolution.chatOrNull(state, "thread-room-1"),
        )
    }
}

/** The local task stays addressed by both owner and thread, including deletion. */
class ConversationResolutionTest {
    private val hydrated = "stream-1:1"

    @Test
    fun `deleting the open task closes it without choosing another`() {
        val bot = bot().copy(
            threadId = "task-2",
            tasks = listOf(BotTask("task-1", "First", 0.0), BotTask("task-2", "Second", 1.0)),
        )
        val opened = Destination.Chat(Chat.BotChat(bot).target)

        // The desktop deleted task-2, the one on screen, and selected task-1.
        val after = CompanionState(
            bots = listOf(bot.copy(threadId = "task-1", tasks = listOf(BotTask("task-1", "First", 0.0)))),
            cursor = hydrated,
        )

        val resolved = ThreadResolution.resolve(after, opened)
        assertEquals(ThreadResolution.Result.Gone, resolved)
    }

    @Test
    fun `a bot that was removed closes the chat`() {
        val opened = Destination.Chat(Chat.BotChat(bot()).target)
        val after = CompanionState(bots = listOf(bot(id = "bot-2")), cursor = hydrated)
        assertEquals(ThreadResolution.Result.Gone, ThreadResolution.resolve(after, opened))
    }

    @Test
    fun `a restored stack waits for the fleet rather than closing itself`() {
        val opened = Destination.Chat(Chat.BotChat(bot()).target)
        assertEquals(
            ThreadResolution.Result.Waiting,
            ThreadResolution.resolve(CompanionState(), opened),
        )
    }

    @Test
    fun `an addressed chat never picks another owner that holds the same thread`() {
        val opened = Destination.Chat(ChatTarget.Bot("bot-1", "thread-shared"))
        val state = CompanionState(
            bots = listOf(
                bot(id = "bot-2").copy(
                    threadId = "thread-shared",
                    tasks = listOf(BotTask("thread-shared", "Mine", 0.0)),
                ),
            ),
            cursor = hydrated,
        )
        assertEquals(ThreadResolution.Result.Gone, ThreadResolution.resolve(state, opened))
    }

    @Test
    fun `a room is addressed by its own id`() {
        val opened = Destination.Chat(Chat.RoomChat(room()).target)
        val state = CompanionState(rooms = listOf(room()), cursor = hydrated)
        assertEquals(
            Chat.RoomChat(room()),
            (ThreadResolution.resolve(state, opened) as ThreadResolution.Result.Open).chat,
        )
        assertEquals(
            ThreadResolution.Result.Gone,
            ThreadResolution.resolve(CompanionState(rooms = emptyList(), cursor = hydrated), opened),
        )
    }

    @Test
    fun `a room destination follows its shared task while explicit history targets stay pinned`() {
        val original = room().copy(tasks = listOf(
            BotTask("thread-room-1", "First", 0.0), BotTask("next", "Next", 1.0),
        ))
        val destination = Destination.Chat(Chat.RoomChat(original).target)
        val live = original.copy(threadId = "next", busyBotId = "bot-2", unread = true)
        val state = CompanionState(rooms = listOf(live), cursor = hydrated)

        val resolved = (ThreadResolution.resolve(state, destination) as ThreadResolution.Result.Open).chat
        assertEquals(Chat.RoomChat(live), resolved)
        assertTrue(resolved.busy)
        assertTrue(resolved.unread)
        assertEquals("thread-room-1", state.chat(destination.target)?.threadId)
        assertEquals("thread-room-1", ThreadResolution.chatOrNull(state, "thread-room-1")?.threadId)

        // Deleting the formerly selected room task also keeps the channel open.
        val removed = state.copy(rooms = listOf(live.copy(tasks = live.tasks?.filter { it.threadId == "next" })))
        assertEquals("next", (ThreadResolution.resolve(removed, destination) as ThreadResolution.Result.Open).chat.threadId)
    }

    @Test
    fun `an addressed bot destination stays local when the desktop selects a sibling`() {
        val original = bot().copy(tasks = listOf(
            BotTask("thread-bot-1", "First", 0.0, busy = true), BotTask("next", "Next", 1.0, busy = false),
        ))
        val destination = Destination.Chat(Chat.BotChat(original).target)
        val state = CompanionState(bots = listOf(original.copy(threadId = "next", busy = false)), cursor = hydrated)
        val resolved = (ThreadResolution.resolve(state, destination) as ThreadResolution.Result.Open).chat
        assertEquals("thread-bot-1", resolved.threadId)
        assertTrue(resolved.busy)
    }

    @Test
    fun `a notification resolves to its exact task and owner`() {
        val bot = bot().copy(
            threadId = "task-1",
            tasks = listOf(BotTask("task-1", "First", 0.0), BotTask("task-2", "Second", 1.0)),
        )
        val state = CompanionState(bots = listOf(bot), cursor = hydrated)

        val resolved = ThreadResolution.resolve(state, Destination.Thread("task-2"))
        assertTrue(resolved is ThreadResolution.Result.Open, "resolved to $resolved")
        assertEquals(
            ChatTarget.Bot("bot-1", "task-2"),
            (resolved as ThreadResolution.Result.Open).chat.target,
        )
    }
}

class TranscriptLayoutTest {
    private fun message(id: String, at: Double) = Message(
        id = id,
        role = Message.Role.BOT,
        kind = Message.Kind.TEXT,
        at = at,
    )

    @Test
    fun `the first message always opens a stretch`() {
        assertTrue(TranscriptLayout.startsNewStretch(listOf(message("a", 0.0)), 0))
    }

    @Test
    fun `messages closer than thirty minutes share a stretch`() {
        val messages = listOf(message("a", 0.0), message("b", 29 * 60 * 1000.0))
        assertFalse(TranscriptLayout.startsNewStretch(messages, 1))
    }

    @Test
    fun `exactly thirty minutes is not yet a gap`() {
        val messages = listOf(message("a", 0.0), message("b", 30 * 60 * 1000.0))
        assertFalse(TranscriptLayout.startsNewStretch(messages, 1))
    }

    @Test
    fun `more than thirty minutes opens a new stretch`() {
        val messages = listOf(message("a", 0.0), message("b", 30 * 60 * 1000.0 + 1))
        assertTrue(TranscriptLayout.startsNewStretch(messages, 1))
    }

    @Test
    fun `an index past the end is not a stretch`() {
        assertFalse(TranscriptLayout.startsNewStretch(listOf(message("a", 0.0)), 4))
    }
}

class SearchPolicyTest {
    @Test
    fun `one character never reaches the computer`() {
        assertEquals(SearchPolicy.Decision.Clear, SearchPolicy.decide(""))
        assertEquals(SearchPolicy.Decision.Clear, SearchPolicy.decide("a"))
        assertEquals(SearchPolicy.Decision.Clear, SearchPolicy.decide("  a  "))
    }

    @Test
    fun `two characters do, and the raw query is what is sent`() {
        assertEquals(SearchPolicy.Decision.Remote("ab"), SearchPolicy.decide("ab"))
        assertEquals(SearchPolicy.Decision.Remote(" ab "), SearchPolicy.decide(" ab "))
    }

    @Test
    fun `the debounce matches the desktop`() {
        assertEquals(250L, SearchPolicy.DEBOUNCE_MILLIS)
        assertEquals(2, SearchPolicy.MIN_LENGTH)
    }

    @Test
    fun `local filtering looks at name, role chip and preview`() {
        val summary = summary(name = "Scout", title = "research", preview = "found the invoice")
        assertTrue(SearchPolicy.matches(summary, "sco"))
        assertTrue(SearchPolicy.matches(summary, "RESEARCH"))
        assertTrue(SearchPolicy.matches(summary, "invoice"))
        assertFalse(SearchPolicy.matches(summary, "zebra"))
    }

    @Test
    fun `an empty query keeps everything`() {
        val all = listOf(summary("Scout", "research", "x"), summary("Ada", "builds", "y"))
        assertEquals(all, SearchPolicy.filter(all, ""))
    }

    private fun summary(name: String, title: String, preview: String) = ChatSummary(
        chat = Chat.BotChat(bot(name = name, title = title)),
        preview = preview,
        lastActivity = 0.0,
        pinned = false,
    )
}

private fun allowChoice(options: List<String>): String? =
    ApprovalChoices.alwaysAllowChoice(OptionCard(options = options, requestId = "req", tool = "shell", allowKey = "key"))?.label

class ApprovalChoicesTest {
    @Test
    fun outboundReviewShowsEveryRecipientAndAttachment() {
        val card = CompanionJson.decodeFromString<OptionCard>(
            """{"tool":"send","requestId":"r","options":["Allow","Deny"],
                "subtitle":"Gmail · Send\n\nOutlook · Forward\nUploads a.pdf, b.csv\n${"x".repeat(400)}… [arguments truncated]",
                "held":"Gives the bot a link",
                "outboundRequest":{"tool":"send","app":"Gmail","calls":[
                  {"app":"Gmail","label":"Send","review":{"to":"one@example.org","subject":"First"}},
                  {"app":"Outlook","label":"Forward","review":{"to":"two@example.org","cc":"copy@example.org",
                   "bcc":"hidden@example.org","subject":"Second","attachments":"a.pdf, b.csv"}}
                ]}}""",
        )
        val details = ApprovalChoices.reviewDetails(card, UiLanguage.EN)
        assertEquals(
            "Gmail · Send\nTo · one@example.org\nSubject · First\n\n" +
                "Outlook · Forward\nTo · two@example.org\nCc · copy@example.org\nBcc · hidden@example.org\n" +
                "Subject · Second\nAttachments · a.pdf, b.csv\n\n" + card.subtitle,
            details,
        )
        assertTrue(ApprovalChoices.reviewDetails(card, UiLanguage.ZH).contains("密送 · hidden@example.org"))
        val other = CompanionJson.decodeFromString<OptionCard>(
            """{"tool":"fetch","requestId":"f","options":["Allow","Deny"],"subtitle":"Drive · Get file\nAnyone with the link",
                "outboundRequest":{"tool":"fetch","app":"Drive","calls":[{"app":"Drive","label":"Get file"}]}}""",
        )
        assertEquals(other.subtitle, ApprovalChoices.reviewDetails(other, UiLanguage.EN))
        assertEquals("allow", other.responseBehavior("Allow"))
        val missing = card.copy(outboundRequest = card.outboundRequest!!.copy(calls = emptyList()), allowKey = "key")
        assertNull(missing.responseBehavior("Allow"))
        assertNull(ApprovalChoices.alwaysAllowChoice(missing))
        assertEquals("deny", missing.responseBehavior("Deny"))
    }

    @Test
    fun unknownPermissionDoesNotGrantAccess() {
        val unknown = card("shell:ls").copy(options = listOf("Maybe", "Later"))
        assertNull(ApprovalChoices.alwaysAllowChoice(unknown))
        assertNull(allowChoice(unknown.options))
        for (choice in unknown.options) assertTrue(unknown.responseBehavior(choice) != "allow")

        for ((tool, label) in listOf("mcp_server" to "Turn on", "delete_bot" to "Delete bot", "set_up_team" to "Apply setup")) {
            val scoped = unknown.copy(tool = tool, options = listOf(label, "Cancel"))
            assertEquals("allow", scoped.responseBehavior(label))
            assertEquals("deny", scoped.responseBehavior("Cancel"))
            assertNull(unknown.responseBehavior(label))
        }

        val unstructured = unknown.copy(options = listOf("Save", "Skip"))
        assertNull(ApprovalChoices.alwaysAllowChoice(unstructured))
        assertNull(unstructured.responseBehavior("Save"))
        val missing = card("key").copy(tool = "outside_write")
        assertNull(missing.responseBehavior("Allow"))
        assertNull(ApprovalChoices.alwaysAllowChoice(missing))
        val unaddressed = card("key").copy(requestId = null)
        assertNull(ApprovalChoices.alwaysAllowChoice(unaddressed))
        assertNull(unaddressed.responseBehavior("Allow"))
        assertNull(unknown.standingGrantKey)

        for (options in listOf("""["Save"]""", """["","Skip"]""", """["Save","Save"]""", """["Save","Skip","More"]""")) {
            val incomplete = CompanionJson.decodeFromString<OptionCard>(
                """{"tool":"outside_write","requestId":"w","allowKey":"key","options":$options,
                    "outsideWrite":{"kind":"memory","action":"append","text":"fact"}}""",
            )
            assertNull(ApprovalChoices.alwaysAllowChoice(incomplete))
            for (choice in incomplete.options) assertTrue(incomplete.responseBehavior(choice) != "allow")
        }
    }

    @Test
    fun `the conventional label wins when the card offers it`() {
        assertEquals("Allow", allowChoice(listOf("Allow", "Deny")))
        assertEquals("allow", allowChoice(listOf("Deny", "allow")))
    }

    @Test
    fun `otherwise the first option that is not the refusal`() {
        assertEquals("Approve", allowChoice(listOf("Approve", "Deny")))
        assertEquals("Yes", allowChoice(listOf("Deny", "Yes", "Maybe")))
    }

    @Test
    fun `a card offering only a refusal has no allow choice`() {
        assertNull(allowChoice(listOf("Deny")))
        assertNull(allowChoice(emptyList()))
    }

    @Test
    fun `deny is the refusal, case-insensitively and after trimming`() {
        // `OptionCard.isRefusal` in `ios/Sources/CompanionCore/Models.swift`
        // trims `.whitespacesAndNewlines` before comparing, so padding is not a
        // different answer.
        for (deny in listOf("Deny", "DENY", " deny ", "\nDeNy\t", "\r\ndeny")) {
            assertTrue(ApprovalChoices.isRefusal(deny), deny)
        }
        assertFalse(ApprovalChoices.isRefusal("Decline"))
        assertFalse(ApprovalChoices.isRefusal("Deny once"))
    }

    @Test
    fun `a padded refusal is not mistaken for the allow choice`() {
        assertEquals("Approve", allowChoice(listOf(" deny ", "Approve")))
        assertNull(allowChoice(listOf(" deny ", "\nDENY\n")))
    }

    @Test
    fun `always allow needs a key from the card and a bot to hang it on`() {
        val withKey = card(allowKey = "shell:ls")
        val withoutKey = card(allowKey = null)
        assertTrue(ApprovalChoices.standingGrant(withKey, Chat.BotChat(bot())) != null)
        assertFalse(ApprovalChoices.standingGrant(withoutKey, Chat.BotChat(bot())) != null)
        // A room shows the card but never a standing grant (§12).
        assertFalse(ApprovalChoices.standingGrant(withKey, Chat.RoomChat(room())) != null)
    }

    @Test
    fun `an answered card offers no standing grant`() {
        val answered = card(allowKey = "shell:ls").copy(answered = "Allow")
        assertFalse(ApprovalChoices.standingGrant(answered, Chat.BotChat(bot())) != null)
        assertNull(ApprovalChoices.alwaysAllowChoice(answered))
    }

    @Test
    fun `always allow answers with an option the card offered`() {
        val expected = mapOf(
            listOf("Allow", "Deny") to "Allow",
            listOf("allow", "Deny") to "allow",
            listOf("Approve", "Deny") to "Approve",
            listOf("Always allow", "Allow once", "Deny") to "Always allow",
            listOf("Yes", "No") to "Yes",
        )
        for ((options, choice) in expected) {
            assertEquals(
                choice,
                ApprovalChoices.alwaysAllowChoice(
                    card(allowKey = "shell:ls").copy(options = options),
                )?.label,
                "options $options",
            )
        }
    }

    @Test
    fun `a card that offered no way to say yes hides the standing grant`() {
        for (options in listOf(listOf("Deny"), listOf(" deny "), emptyList())) {
            val card = card(allowKey = "shell:ls").copy(options = options)
            assertNull(ApprovalChoices.alwaysAllowChoice(card), "options $options")
            assertFalse(ApprovalChoices.standingGrant(card, Chat.BotChat(bot())) != null, "options $options")
        }
    }

    @Test
    fun `a question card may only answer with one of its own options`() {
        val question = OptionCard(
            title = "Which branch?",
            subtitle = "",
            options = listOf("main", "Deny"),
            requestId = "req-1",
            tool = null,
            allowKey = "question:1",
        )
        assertEquals("main", ApprovalChoices.alwaysAllowChoice(question)?.label)
        assertNull(ApprovalChoices.standingGrant(question, Chat.BotChat(bot())))
        assertNull(ApprovalChoices.alwaysAllowChoice(question.copy(options = listOf("Deny"))))
    }

    private fun card(allowKey: String?) = OptionCard(
        title = "Run a command",
        subtitle = "ls -la",
        options = listOf("Allow", "Deny"),
        requestId = "req-1",
        tool = "shell",
        allowKey = allowKey,
    )
}

class ReactionsTest {
    @Test
    fun `reactions group by emoji, sorted, with yours flagged`() {
        val grouped = Reactions.group(
            listOf(
                Reaction("👍", "user"),
                Reaction("👍", "bot-1"),
                Reaction("🎉", "bot-1"),
            ),
        )
        assertEquals(2, grouped.size)
        val thumbs = grouped.first { it.emoji == "👍" }
        assertEquals(2, thumbs.count)
        assertTrue(thumbs.mine)
        assertFalse(grouped.first { it.emoji == "🎉" }.mine)
    }

    @Test
    fun `the five choices match the desktop`() {
        assertEquals(listOf("👍", "❤️", "😂", "🎉", "👀"), Reactions.CHOICES)
    }
}

internal fun bot(
    id: String = "bot-1",
    name: String = "Scout",
    title: String = "research",
    busy: Boolean? = null,
) = Bot(
    id = id,
    threadId = "thread-$id",
    name = name,
    title = title,
    description = "",
    notifications = true,
    color = "green",
    unread = false,
    modelSelection = ModelSelection("instance-1", "model-1"),
    createdAt = 0.0,
    busy = busy,
)

internal fun room(id: String = "room-1") = Room(
    id = id,
    threadId = "thread-$id",
    name = "Standup",
    memberIds = listOf("bot-1", "bot-2"),
    defaultResponder = GroupResponder("auto"),
    bulletin = "",
    unread = false,
    createdAt = 0.0,
)

class SearchNothingToShowTest {
    private val botRow = ChatSummary(Chat.BotChat(bot(id = "b1")), preview = "", lastActivity = 0.0, pinned = false)

    @Test
    fun `a search still waiting on the computer never reads as empty`() {
        assertFalse(SearchPolicy.nothingToShow(SearchFilter.MESSAGES, emptyList(), emptyList(), fetching = true))
        assertTrue(SearchPolicy.nothingToShow(SearchFilter.MESSAGES, emptyList(), emptyList(), fetching = false))
    }

    @Test
    fun `emptiness follows the chosen scope, not everything the query matched`() {
        // Only a local bot matched: the Messages scope has nothing, and says so instead of going blank.
        assertTrue(SearchPolicy.nothingToShow(SearchFilter.MESSAGES, listOf(botRow), emptyList(), fetching = false))
        assertFalse(SearchPolicy.nothingToShow(SearchFilter.BOTS, listOf(botRow), emptyList(), fetching = false))
        assertTrue(SearchPolicy.nothingToShow(SearchFilter.GROUPS, listOf(botRow), emptyList(), fetching = false))
        assertFalse(SearchPolicy.nothingToShow(SearchFilter.ALL, listOf(botRow), emptyList(), fetching = false))
    }
}

/** GAP-03: the role a hit carries must survive into what the row shows. */
class SearchHitRoleTest {
    @Test
    fun `a user hit and a bot hit are told apart`() {
        assertTrue(SearchHitRole.isFromUser(Message.Role.USER))
        assertFalse(SearchHitRole.isFromUser(Message.Role.BOT))
    }

    @Test
    fun `the glyph carries a description, because it carries meaning`() {
        assertEquals("Your message", SearchHitRole.contentDescription(Message.Role.USER, "Scout"))
        assertEquals(
            "Message from Scout",
            SearchHitRole.contentDescription(Message.Role.BOT, "Scout"),
        )
    }

    @Test
    fun `a hit on another version says opening it switches to that version`() {
        assertEquals(null, SearchHitRole.otherVersionNote(onActivePath = true, lang = UiLanguage.EN))
        assertEquals("other version", SearchHitRole.otherVersionNote(onActivePath = false, lang = UiLanguage.EN))
        assertEquals("其他版本", SearchHitRole.otherVersionNote(onActivePath = false, lang = UiLanguage.ZH))
    }

    @Test
    fun `an unknown role is attributed to the bot, never to you`() {
        // Message.Role decodes anything unrecognised as BOT (§8), and the row
        // must not claim you said something you did not.
        assertFalse(SearchHitRole.isFromUser(Message.Role.BOT))
    }
}

/** GAP-05: the refusal is the one option that does not get accent weight. */
class OptionEmphasisTest {
    private fun emphasis(label: String) = ApprovalChoices.emphasis(OptionCard(tool = "shell", requestId = "r", options = listOf(label)).choice(label))

    @Test
    fun `deny is secondary, case-insensitively and after trimming`() {
        for (deny in listOf("Deny", "deny", "DENY", "DeNy", " deny ", "\nDeNy\t")) {
            assertEquals(OptionEmphasis.SECONDARY, emphasis(deny), deny)
        }
    }

    @Test
    fun `the tint and the answer read the same refusal`() {
        // A padded refusal must not be drawn with accent weight while
        // `OptionCard.responseBehavior` puts it on the wire as a deny.
        for (option in listOf("Deny", " deny ", "\nDENY\n", "Approve", " Approve ")) {
            val secondary = emphasis(option) == OptionEmphasis.SECONDARY
            val denied = OptionCard.responseBehavior(option, isPermission = true) == "deny"
            assertEquals(denied, secondary, option)
        }
    }

    @Test
    fun `everything else keeps accent weight`() {
        for (option in listOf("Allow", "allow", "Approve", "Yes", "Allow once", "Deny once")) {
            assertEquals(OptionEmphasis.PRIMARY, emphasis(option), option)
        }
    }

    @Test
    fun `the same isRefusal drives both the choice and the styling`() {
        val options = listOf("Approve", "Deny")
        val allow = allowChoice(options)
        assertEquals("Approve", allow)
        // The option that means "go ahead" is the one drawn with accent weight.
        assertEquals(OptionEmphasis.PRIMARY, emphasis(allow!!))
        assertEquals(
            OptionEmphasis.SECONDARY,
            emphasis(options.first { ApprovalChoices.isRefusal(it) }),
        )
    }

    @Test
    fun `a card with no refusal draws every option the same`() {
        for (option in listOf("Yes", "Later")) {
            assertEquals(OptionEmphasis.PRIMARY, emphasis(option))
        }
    }
}

/** GAP-04: what the Copy action puts on the clipboard. */
class MessageActionsTest {
    private fun message(
        kind: Message.Kind,
        text: String? = null,
        card: OptionCard? = null,
    ) = Message(id = "m1", role = Message.Role.BOT, kind = kind, at = 0.0, text = text, card = card)

    @Test
    fun `settled text is copyable`() {
        assertEquals("ls -la", MessageActions.copyableText(message(Message.Kind.TEXT, "ls -la")))
    }

    @Test
    fun `copy and selection text omit attachment transport paths`() {
        val attached = message(
            Message.Kind.TEXT,
            """Please review this.
<attached-file path="/Users/alice/private/report.md" name="report.md" />""",
        )

        assertEquals("Please review this.", MessageActions.copyableText(attached))
        assertFalse(MessageActions.copyableText(attached).orEmpty().contains("/Users/alice"))
    }

    @Test
    fun `an attachment-only message offers no raw transport text to copy`() {
        val attached = message(
            Message.Kind.TEXT,
            """<attached-image path="C:\\Users\\alice\\secret.png" name="secret.png" />""",
        )

        assertNull(MessageActions.copyableText(attached))
    }

    @Test
    fun `an unknown kind carrying text is copyable, like it is renderable`() {
        assertEquals("hello", MessageActions.copyableText(message(Message.Kind.UNKNOWN, "hello")))
    }

    @Test
    fun `empty or absent text offers nothing`() {
        assertNull(MessageActions.copyableText(message(Message.Kind.TEXT, null)))
        assertNull(MessageActions.copyableText(message(Message.Kind.TEXT, "   ")))
    }

    @Test
    fun `an approval card copies what it is asking to do`() {
        val card = OptionCard(
            title = "Run a command",
            subtitle = "rm -rf build",
            options = listOf("Allow", "Deny"),
            requestId = "r1",
            tool = "shell",
        )
        assertEquals(
            "Run a command\n\nrm -rf build",
            MessageActions.copyableText(message(Message.Kind.OPTIONS, card = card)),
        )
    }

    @Test
    fun `a card with only a subtitle copies just that`() {
        val card = OptionCard(title = "", subtitle = "Which branch?", options = listOf("main"))
        assertEquals(
            "Which branch?",
            MessageActions.copyableText(message(Message.Kind.OPTIONS, card = card)),
        )
    }

    @Test
    fun `a tool chip and a screenshot offer nothing to copy`() {
        assertNull(MessageActions.copyableText(message(Message.Kind.ACTIVITY, "shell")))
        assertNull(MessageActions.copyableText(message(Message.Kind.SCREEN)))
    }

    @Test
    fun `plain user text can be edited but attachment messages cannot`() {
        val plain = Message(
            id = "plain",
            role = Message.Role.USER,
            kind = Message.Kind.TEXT,
            at = 0.0,
            text = "Try this again",
        )
        val attached = plain.copy(
            id = "attached",
            text = """Try this again
<attached-file path="/Users/alice/private/report.md" name="report.md" />""",
        )

        assertEquals("Try this again", MessageActions.editableText(plain))
        assertNull(MessageActions.editableText(attached))
        assertNull(MessageActions.editableText(plain.copy(role = Message.Role.BOT)))
    }
}

/**
 * The round action at the composer's end: busy stops the turn, input sends,
 * and neither sends twice. Busy outranks a draft — a send offered mid-turn
 * would only earn a 409.
 */
class ComposerModeRulesTest {
    @Test
    fun `busy with input sends, and busy without input interrupts`() {
        assertEquals(
            ComposerMode.SEND,
            ComposerModeRules.mode(busy = true, canInterrupt = true, draft = "hi", attached = 0, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.SEND,
            ComposerModeRules.mode(busy = true, canInterrupt = true, draft = "", attached = 1, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.INTERRUPT,
            ComposerModeRules.mode(busy = true, canInterrupt = true, draft = "", attached = 0, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.INTERRUPT,
            ComposerModeRules.mode(busy = true, canInterrupt = true, draft = "  ", attached = 0, preparing = false, sending = false),
        )
    }

    @Test
    fun `idle with input sends, without input idles`() {
        assertEquals(
            ComposerMode.SEND,
            ComposerModeRules.mode(busy = false, canInterrupt = true, draft = "hi", attached = 0, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.SEND,
            ComposerModeRules.mode(busy = false, canInterrupt = true, draft = "", attached = 1, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.IDLE,
            ComposerModeRules.mode(busy = false, canInterrupt = true, draft = "  ", attached = 0, preparing = false, sending = false),
        )
    }

    @Test
    fun `in-flight sends idle instead of doubling`() {
        assertEquals(
            ComposerMode.IDLE,
            ComposerModeRules.mode(busy = false, canInterrupt = true, draft = "hi", attached = 0, preparing = true, sending = false),
        )
        assertEquals(
            ComposerMode.IDLE,
            ComposerModeRules.mode(busy = false, canInterrupt = true, draft = "hi", attached = 0, preparing = false, sending = true),
        )
    }

    @Test
    fun `busy with no stoppable turn falls back to the send rules`() {
        assertEquals(
            ComposerMode.SEND,
            ComposerModeRules.mode(busy = true, canInterrupt = false, draft = "hi", attached = 0, preparing = false, sending = false),
        )
        assertEquals(
            ComposerMode.IDLE,
            ComposerModeRules.mode(busy = true, canInterrupt = false, draft = "", attached = 0, preparing = false, sending = false),
        )
    }
}

class ScrollFollowPolicyTest {
    @Test
    fun `a reader scrolling stops follow even while still at the bottom`() {
        assertFalse(ScrollFollowPolicy.followAfterScroll(userScrolling = true, canScrollForward = false, following = true))
        assertFalse(ScrollFollowPolicy.followAfterScroll(userScrolling = true, canScrollForward = true, following = true))
    }

    @Test
    fun `follow resumes at the bottom and ignores a list that grew under it`() {
        assertTrue(ScrollFollowPolicy.followAfterScroll(userScrolling = false, canScrollForward = false, following = false))
        assertTrue(ScrollFollowPolicy.followAfterScroll(userScrolling = false, canScrollForward = true, following = true))
        assertFalse(ScrollFollowPolicy.followAfterScroll(userScrolling = false, canScrollForward = true, following = false))
    }

    @Test
    fun `update scroll requires settled, autoFollow, and non-empty items`() {
        assertTrue(ScrollFollowPolicy.shouldScrollOnUpdate(settled = true, autoFollow = true, itemCount = 5))
        assertFalse(ScrollFollowPolicy.shouldScrollOnUpdate(settled = false, autoFollow = true, itemCount = 5))
        assertFalse(ScrollFollowPolicy.shouldScrollOnUpdate(settled = true, autoFollow = false, itemCount = 5))
        assertFalse(ScrollFollowPolicy.shouldScrollOnUpdate(settled = true, autoFollow = true, itemCount = 0))
    }

    @Test
    fun `jump to bottom button stays visible whenever list can scroll forward even in short landscape viewports`() {
        assertFalse(ScrollFollowPolicy.shouldShowJumpToBottom(settled = false, autoFollow = false, canScrollForward = true))
        assertFalse(ScrollFollowPolicy.shouldShowJumpToBottom(settled = true, autoFollow = true, canScrollForward = false))
        assertTrue(ScrollFollowPolicy.shouldShowJumpToBottom(settled = true, autoFollow = true, canScrollForward = true))
        assertTrue(ScrollFollowPolicy.shouldShowJumpToBottom(settled = true, autoFollow = false, canScrollForward = true))
    }
}

class FirstPagePolicyTest {
    @Test
    fun `a failed first page keeps its retry row above a roster preview`() {
        assertTrue(FirstPagePolicy.showsRow(transcriptEmpty = true, pageLoaded = false, loadFailed = false))
        assertFalse(FirstPagePolicy.showsRow(transcriptEmpty = false, pageLoaded = false, loadFailed = false))
        assertTrue(FirstPagePolicy.showsRow(transcriptEmpty = false, pageLoaded = false, loadFailed = true))
        assertFalse(FirstPagePolicy.showsRow(transcriptEmpty = false, pageLoaded = true, loadFailed = true))
    }
}

class ComposerDraftPolicyTest {
    @Test
    fun `a failed send gives the words back in front of what was typed since`() {
        assertEquals("hello", ComposerDraftPolicy.afterFailedSend("hello", ""))
        assertEquals("hello\nnext", ComposerDraftPolicy.afterFailedSend("hello", "next"))
        assertEquals("next", ComposerDraftPolicy.afterFailedSend("", "next"))
    }

    @Test
    fun `leaving mid-send saves only the typed half of the cleared draft`() {
        val spoken = DraftProvenance(typedSnapshot = "typed ", contaminated = true)

        val saved = ComposerDraftPolicy.provenanceAfterFailedSend(spoken, DraftProvenance())

        assertEquals("typed ", saved.typedSnapshot)
        assertTrue(saved.contaminated)
    }
}

class ChatHeaderPolicyTest {
    @Test
    fun `back button stays on the single-pane chat and is hidden when the roster is beside it`() {
        assertTrue(ChatHeaderPolicy.shouldShowBackButton(twoPane = false))
        assertFalse(ChatHeaderPolicy.shouldShowBackButton(twoPane = true))
    }
}

class SecretCardPolicyTest {
    @Test
    fun `draws secret card only when kind is SECRET and payload is present`() {
        val valid = Message(
            id = "s1",
            role = Message.Role.BOT,
            kind = Message.Kind.SECRET,
            at = 1.0,
            secret = SecretCardPayload(target = "customSecret", label = "API Key"),
        )
        val missingPayload = Message(
            id = "s2",
            role = Message.Role.BOT,
            kind = Message.Kind.SECRET,
            at = 2.0,
        )
        assertTrue(SecretCardPolicy.drawsSecretCard(valid))
        assertFalse(SecretCardPolicy.drawsSecretCard(missingPayload))
    }

    @Test
    fun `resolves target bot id for both DM and room secret cards`() {
        val dmBot = Bot(id = "bot-dm", name = "DM", threadId = "t-dm")
        val room = room(id = "room-1")
        val dmMsg = Message(id = "m1", role = Message.Role.BOT, kind = Message.Kind.SECRET, at = 1.0)
        val roomMsg = Message(
            id = "m2",
            role = Message.Role.BOT,
            kind = Message.Kind.SECRET,
            at = 2.0,
            from = Sender(botId = "bot-builder", name = "Builder"),
        )
        assertEquals("bot-dm", SecretCardPolicy.targetBotId(Chat.BotChat(dmBot), dmMsg))
        assertEquals("bot-builder", SecretCardPolicy.targetBotId(Chat.RoomChat(room), roomMsg))
        assertNull(SecretCardPolicy.targetBotId(Chat.RoomChat(room), dmMsg))
    }

    @Test
    fun `mobile submission allowed only for pending custom secret cards`() {
        val pendingCustom = SecretCardPayload(target = "customSecret", label = "Password")
        val savedCustom = SecretCardPayload(target = "customSecret", label = "Password", provided = true)
        val dismissedCustom = SecretCardPayload(target = "customSecret", label = "Password", dismissed = true)
        val settingsCard = SecretCardPayload(target = "openaiApiKey", label = "OpenAI API Key")

        assertTrue(SecretCardPolicy.canSubmitFromMobile(pendingCustom))
        assertTrue(SecretCardPolicy.canDismiss(pendingCustom))
        assertFalse(SecretCardPolicy.canSubmitFromMobile(savedCustom))
        assertFalse(SecretCardPolicy.canDismiss(savedCustom))
        assertFalse(SecretCardPolicy.canSubmitFromMobile(dismissedCustom))
        assertFalse(SecretCardPolicy.canSubmitFromMobile(settingsCard))
        assertTrue(SecretCardPolicy.canDismiss(settingsCard))
    }
}
