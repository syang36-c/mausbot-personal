package com.openmausbot.companion.storage

import android.content.Context
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.ThreadOpener
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.ui.bot
import com.openmausbot.companion.ui.room
import com.openmausbot.companion.core.ActivityDetail
import com.openmausbot.companion.core.QuickReply
import kotlin.test.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Local chat choices survive the Activity/process boundary and stay non-secret. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ChatPreferencesTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private fun store(name: String): ChatPreferences = ChatPreferences(
        context.getSharedPreferences(name, Context.MODE_PRIVATE),
    )

    @Test
    fun `activity detail survives a new preferences instance`() {
        val name = "chat-activity-detail"
        store(name).setActivityDetail(ActivityDetail.HIDDEN)

        assertEquals(ActivityDetail.HIDDEN, store(name).activityDetail.value)
    }

    @Test
    fun `an intentionally empty quick reply list stays empty after relaunch`() {
        val name = "chat-empty-quick-replies"
        store(name).setQuickReplies(emptyList())

        assertEquals(emptyList(), store(name).quickReplies.value)
    }

    @Test
    fun `custom quick replies persist in their selected order`() {
        val name = "chat-custom-quick-replies"
        val replies = listOf(
            QuickReply(id = "deploy", title = "Deploy", prompt = "Deploy staging", icon = "send"),
            QuickReply(id = "logs", title = "Logs", prompt = "Show logs", icon = "document"),
        )
        store(name).setQuickReplies(replies)

        assertEquals(replies, store(name).quickReplies.value)
    }

    @Test
    fun `the commands last used are kept per program, newest first`() {
        val name = "chat-recent-commands"
        val prefs = store(name)
        listOf("/model", "/compact", "/model").forEach { prefs.rememberCommand("claude", it) }
        prefs.rememberCommand("codex", "\$tdd")

        assertEquals(listOf("/model", "/compact"), store(name).recentCommands("claude"))
        assertEquals(listOf("\$tdd"), store(name).recentCommands("codex"))
        assertEquals(emptyList(), store(name).recentCommands("antigravity"))
    }

    @Test
    fun `last share destination is remembered per computer`() {
        val name = "chat-share-destination"
        val prefs = store(name)
        assertEquals(null, prefs.lastShareDestination("air"))
        prefs.setLastShareDestination("air", "bot:vision")
        prefs.setLastShareDestination("pro", "channel:team")
        assertEquals("bot:vision", store(name).lastShareDestination("air"))
        assertEquals("channel:team", store(name).lastShareDestination("pro"))
    }
    @Test
    fun `last bot thread survives relaunch and is isolated per computer and bot`() {
        val name = "chat-last-thread"
        val bot = bot().copy(tasks = listOf(BotTask(threadId = "chosen", title = "Chosen", createdAt = 0.0)))
        val chat = Chat.BotChat(bot)
        store(name).rememberThread(Chat.BotChat(bot.forTask("chosen")!!), "computer-one")
        val restored = store(name)
        assertEquals("chosen", restored.restoringThread(chat, "computer-one").threadId)
        assertEquals(chat.threadId, restored.restoringThread(chat, "computer-two").threadId)
        assertEquals(chat.threadId, restored.restoringThread(Chat.BotChat(bot.copy(id = "other")), "computer-one").threadId)
        assertEquals(chat.threadId, restored.restoringThread(chat, null).threadId)
    }

    @Test
    fun `a bot's name opens its main chat rather than one a bot or a routine opened`() {
        val prefs = store("chat-bot-opened")
        val mine = BotTask(threadId = "mine", createdAt = 1.0)
        val main = BotTask(threadId = "main", createdAt = 0.0)
        val failures = BotTask(threadId = "failures", createdAt = 2.0, openedBy = ThreadOpener(botId = "chief", name = "MausBot"))
        val bot = bot().copy(mainThreadId = "main", tasks = listOf(main, mine, failures))
        fun opens(selected: String) = prefs.restoringThread(Chat.BotChat(bot.forTask(selected)!!), "computer").threadId
        assertEquals("main", opens("failures"))
        prefs.rememberThread(Chat.BotChat(bot.forTask("failures")!!), "computer")
        assertEquals("main", opens("mine"))
        prefs.rememberThread(Chat.BotChat(bot.forTask("mine")!!), "computer")
        assertEquals("mine", opens("main"))
    }

    @Test
    fun `the standing quick replies are the two anyone can use`() {
        assertEquals(listOf("继续", "总结一下"), ChatPreferences.defaultQuickReplies(AppLanguage.ZH).map { it.title })
        assertEquals(listOf("Continue", "Summarize"), ChatPreferences.defaultQuickReplies(AppLanguage.EN).map { it.title })
    }

    @Test
    fun `deleted threads fall back and room navigation remains shared`() {
        val prefs = store("chat-deleted-thread")
        val bot = bot().copy(tasks = listOf(BotTask(threadId = "deleted", title = "Deleted", createdAt = 0.0)))
        prefs.rememberThread(Chat.BotChat(bot.forTask("deleted")!!), "computer")
        assertEquals(bot.threadId, prefs.restoringThread(Chat.BotChat(bot.copy(tasks = listOf(BotTask(threadId = bot.threadId, title = "Default", createdAt = 0.0)))), "computer").threadId)
        val room = Chat.RoomChat(room())
        prefs.rememberThread(room, "computer")
        assertEquals(room, prefs.restoringThread(room, "computer"))
    }

    @Test
    fun `send only with shift enter defaults to false and persists`() {
        val name = "chat-shift-enter"
        val prefs = store(name)
        assertEquals(false, prefs.sendOnlyWithShiftEnter.value)

        prefs.setSendOnlyWithShiftEnter(true)
        assertEquals(true, prefs.sendOnlyWithShiftEnter.value)
        assertEquals(true, store(name).sendOnlyWithShiftEnter.value)

        prefs.setSendOnlyWithShiftEnter(false)
        assertEquals(false, store(name).sendOnlyWithShiftEnter.value)
    }

}
