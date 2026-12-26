package com.openmausbot.companion.core

import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

class CardsTest {
    private lateinit var server: MockWebServer
    private lateinit var client: CompanionClient

    @BeforeTest
    fun setUp() {
        server = MockWebServer().apply { start() }
        client = CompanionClient(requireNotNull(Connection.parse(server.url("/").toString())), "device-token")
    }

    @AfterTest
    fun tearDown() = server.shutdown()

    private val view = """{"zone":"Asia/Hong_Kong","reports":{"m1":{"kind":"act","total":1,"left":1}},"cards":[
        {"id":"c1","kind":"act","from":"督学官","botId":"b1","threadId":"t1","messageId":"m1","title":"选一个日期","state":"open","createdAt":1766700000000,
         "choices":["周六","留：<用在哪>"],"talkThreadId":"t9",
         "blocks":[{"kind":"links","parts":[{"text":"原文 · BBC","href":"https://bbc.com/a"}]},
           {"kind":"heading","parts":[{"text":"怎么做"}]},
           {"kind":"text","parts":[{"text":"先跑 "},{"text":"npm_test *","code":true},{"text":"，再看"},{"text":"结果","strong":true},{"text":"[1]"}]},
           {"kind":"item","parts":[{"text":"① 报名"}]},
           {"kind":"code","parts":[{"text":"git status"}]},
           {"kind":"later","parts":[{"text":"新种类"}]}]}]}"""

    @Test
    fun `cards are read as the computer lists them and their text is markdown the chat can draw`() = runBlocking {
        server.enqueue(MockResponse().setBody(view))
        val card = client.cards().single()
        assertEquals("/api/cards", server.takeRequest().path)
        assertEquals("督学官", card.from)
        assertEquals("t9", card.talkThreadId)
        val (links, body) = card.blocks.partition { it.kind == "links" }
        assertEquals("https://bbc.com/a", links.single().parts.single().href)
        assertEquals(
            listOf(
                MarkdownBlock.Heading(3, "怎么做"),
                MarkdownBlock.Paragraph("先跑 `npm_test *`，再看**结果**\\[1\\]"),
                MarkdownBlock.Bullet(0, "① 报名"),
                MarkdownBlock.Code(null, "git status"),
                MarkdownBlock.Paragraph("新种类"),
            ),
            Markdown.blocks(Cards.markdown(body)),
        )
        assertEquals("• 复习", Cards.plain(listOf(CardBlock("item", listOf(CardPart("复习"))))))
        assertEquals("怎么做\n先跑 npm_test *，再看结果[1]\n① 报名\ngit status\n新种类", Cards.plain(body))
    }

    @Test
    fun `an answer to finish is not sent as it stands`() {
        assertTrue(Cards.isOpenChoice("留：<用在哪>"))
        assertTrue(!Cards.isOpenChoice("周六"))
    }

    @Test
    fun `a press posts the action and returns the new list`() = runBlocking {
        server.enqueue(MockResponse().setBody("""{"zone":"","cards":[],"reports":{}}"""))
        assertEquals(emptyList(), client.changeCard("c1", "done"))
        val request = server.takeRequest()
        assertEquals("POST /api/cards/c1", "${request.method} ${request.path}")
        assertEquals("""{"action":"done"}""", request.body.readUtf8())
    }

    @Test
    fun `a reminder answer names the ring it was pressed on`() = runBlocking {
        val reminder = ReminderRef("todo-1", "ring-1", 2)
        server.enqueue(MockResponse().setBody("""{"results":[{"opId":"x","status":"applied"}]}"""))
        client.answerReminder(reminder, snoozeMinutes = null)
        val done = server.takeRequest()
        assertEquals("POST /api/todos/ops", "${done.method} ${done.path}")
        val body = done.body.readUtf8()
        assertTrue(""""kind":"done"""" in body && """"target":{"id":"todo-1","ringId":"ring-1","attempt":2}""" in body, body)
        server.enqueue(MockResponse().setBody("""{"results":[{"opId":"x","status":"already"}]}"""))
        client.answerReminder(reminder, snoozeMinutes = 10)
        assertTrue(""""kind":"snooze"""" in server.takeRequest().body.readUtf8().also { assertTrue(""""fields":{"minutes":10}""" in it, it) })
        server.enqueue(MockResponse().setBody("""{"results":[{"opId":"x","status":"rejected"}]}"""))
        assertTrue(runCatching { client.answerReminder(reminder, null) }.isFailure)
    }

    @Test
    fun `the stream says a terminal waits, that cards changed, and which ring a reminder is`() {
        fun frame(json: String) = CompanionJson.decodeFromString<StreamFrame>(json).frame
        assertEquals(Frame.TerminalWaits("w1", "a1", "修手机页面"), frame("""{"kind":"terminal.waits","seq":3,"id":"w1","agentId":"a1","title":"修手机页面"}"""))
        assertEquals(Frame.Cards, frame("""{"kind":"cards","seq":4}"""))
        val reminder = """{"kind":"notify","notification":{"kind":"reminder","botId":"b","botName":"督学官","threadId":"t","title":"吃药","body":"吃药","todoId":"todo-1","ringId":"ring-1","attempt":1}}"""
        assertEquals(ReminderRef("todo-1", "ring-1", 1), (frame(reminder) as Frame.Notify).notification.reminder)
        assertNull((frame(reminder.replace(""","ringId":"ring-1"""", "")) as Frame.Notify).notification.reminder)
    }
}
