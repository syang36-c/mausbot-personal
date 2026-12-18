package com.openmausbot.companion.core

import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WidgetAndResilienceTest {
    @Test
    fun decodesWidgetMessageWithTreeAndSettledPayload() {
        val raw = """
        {
          "id": "w1",
          "role": "bot",
          "kind": "widget",
          "at": 1786742450000,
          "serverCard": true,
          "widget": {
            "v": 1,
            "rev": 2,
            "root": {
              "type": "Card",
              "title": "Pick a deploy target",
              "status": {"text": "Ready", "icon": "check"},
              "confirm": {"label": "Deploy", "action": {"type": "confirm_deploy", "payload": {"env": "prod"}}},
              "cancel": {"label": "Cancel", "action": {"type": "cancel_deploy"}},
              "children": [
                {
                  "type": "Form",
                  "id": "deploy-form",
                  "onSubmitAction": {"type": "submit_form"},
                  "children": [
                    {
                      "type": "Select",
                      "name": "region",
                      "label": "Region",
                      "defaultValue": "ap-northeast-1",
                      "options": [
                        {"value": "ap-northeast-1", "label": "Tokyo"},
                        {"value": "us-east-1", "label": "Virginia", "disabled": true}
                      ]
                    },
                    {
                      "type": "RadioGroup",
                      "name": "tier",
                      "allowOther": true,
                      "options": ["canary", "full"]
                    },
                    {
                      "type": "Checkbox",
                      "name": "notify",
                      "label": "Notify team",
                      "defaultChecked": true
                    },
                    {
                      "type": "Row",
                      "gap": 8,
                      "children": [
                        {"type": "Button", "label": "Run", "submit": true, "style": "primary", "onClickAction": {"type": "run_now"}}
                      ]
                    }
                  ]
                },
                {
                  "type": "ListView",
                  "limit": 5,
                  "children": [
                    {"type": "ListViewItem", "title": "v1.2.3", "meta": "2m ago"}
                  ]
                }
              ]
            },
            "settled": {
              "ref": "confirm_deploy",
              "label": "Deploy",
              "tone": "success",
              "at": 1786742460000,
              "sendId": "send-123",
              "values": {"region": "ap-northeast-1", "notify": true},
              "other": {"tier": "staging"},
              "queueId": "q-1"
            }
          }
        }
        """.trimIndent()

        val message = CompanionJson.decodeFromString<Message>(raw)
        assertEquals(Message.Kind.WIDGET, message.kind)
        assertEquals(true, message.serverCard)
        val widget = assertNotNull(message.widget)
        assertEquals(1, widget.v)
        assertEquals(2, widget.rev)

        val root = assertNotNull(widget.parsedRoot)
        assertEquals("Card", root.type)
        assertEquals("Pick a deploy target", root.title)
        assertEquals("Ready", root.status?.text)
        assertEquals("check", root.status?.icon)
        assertEquals("Deploy", root.confirm?.label)
        assertEquals("confirm_deploy", root.confirm?.action?.type)
        assertEquals("Cancel", root.cancel?.label)
        assertEquals(2, root.children.size)

        val form = root.children[0]
        assertEquals("Form", form.type)
        assertEquals("submit_form", form.onSubmitAction?.type)
        assertEquals(4, form.children.size)

        val select = form.children[0]
        assertEquals("Select", select.type)
        assertEquals("ap-northeast-1", select.defaultStringValue)
        assertEquals(2, select.options.size)
        assertEquals("Tokyo", select.options[0].label)
        assertTrue(select.options[1].disabled)

        val radio = form.children[1]
        assertEquals("RadioGroup", radio.type)
        assertEquals(true, radio.allowOther)
        assertEquals(listOf("canary", "full"), radio.options.map { it.value })

        val checkbox = form.children[2]
        assertEquals("Checkbox", checkbox.type)
        assertEquals(true, checkbox.defaultChecked)

        val row = form.children[3]
        assertEquals("Row", row.type)
        assertEquals(8, row.gap)
        val button = row.children.single()
        assertEquals("Button", button.type)
        assertEquals(true, button.submit)
        assertEquals("run_now", button.onClickAction?.type)

        val listView = root.children[1]
        assertEquals("ListView", listView.type)
        assertEquals(5, listView.limit)
        assertEquals("v1.2.3", listView.children.single().title)

        val settled = assertNotNull(widget.settled)
        assertEquals("confirm_deploy", settled.ref)
        assertEquals("Deploy", settled.label)
        assertEquals("success", settled.tone)
        assertEquals("send-123", settled.sendId)
        assertEquals("staging", settled.other?.get("tier"))
        assertEquals("q-1", settled.queueId)
    }

    @Test
    fun fleetSerializerKeepsBotWhenMessagesOrTasksContainMalformedEntries() {
        val raw = """
        {
          "bots": [
            {
              "id": "newscaster",
              "threadId": "t-news",
              "name": "ニュースキャスター",
              "title": "Daily briefing",
              "description": "Reads the news",
              "notifications": true,
              "color": "#336699",
              "unread": false,
              "modelSelection": {"instanceId": "claude", "model": "sonnet"},
              "createdAt": 1700000000000,
              "tasks": [
                {"threadId": "t-news", "title": "Main", "createdAt": 1700000000000},
                {"threadId": 99999, "title": "Corrupted task"},
                {"threadId": "t-extra", "title": "Extra", "createdAt": 1700000001000}
              ],
              "messages": [
                {"id": "m1", "role": "user", "kind": "text", "at": 1, "text": "朝のニュースを教えて"},
                {"id": "m2", "parentId": "m1", "role": "bot", "kind": "options", "at": 2, "text": "速報です", "card": "not-an-object"},
                {"id": "m3", "parentId": "m2", "role": "bot", "kind": "text", "at": 3, "text": "以上です"}
              ],
              "activeLeafId": "m3",
              "hasMore": false
            }
          ],
          "groups": []
        }
        """.trimIndent()

        val fleet = CompanionJson.decodeFromString<Fleet>(raw)
        assertEquals(1, fleet.bots.size)
        val bot = fleet.bots.single()
        assertEquals("ニュースキャスター", bot.name)
        assertEquals(listOf("t-news", "t-extra"), bot.tasks?.map(BotTask::threadId))

        val messages = assertNotNull(bot.messages)
        assertEquals(listOf("m1", "m2", "m3"), messages.map(Message::id))
        assertEquals("m1", messages[1].parentId)
        assertEquals("速報です", messages[1].text)
        assertNull(messages[1].card)
    }

    @Test
    fun threadPageResilientlySalvagesMalformedMessageWithoutFailingPage() {
        val raw = """
        {
          "messages": [
            {"id": "m1", "role": "user", "kind": "text", "at": 10, "text": "hello"},
            {"id": "m2", "parentId": "m1", "role": "bot", "kind": "compaction", "at": 20, "text": "salvaged text", "compaction": 12345},
            {"role": "bot", "kind": "text", "at": 25, "text": "no id so skipped"},
            {"id": "m3", "parentId": "m2", "role": "bot", "kind": "text", "at": 30, "text": "world"}
          ],
          "hasMore": true,
          "activeLeafId": "m3"
        }
        """.trimIndent()

        val page = CompanionJson.decodeFromString<ThreadPage>(raw)
        assertEquals(true, page.hasMore)
        assertEquals("m3", page.activeLeafId)
        assertEquals(listOf("m1", "m2", "m3"), page.messages.map(Message::id))
        val salvaged = page.messages[1]
        assertEquals("m1", salvaged.parentId)
        assertEquals(Message.Role.BOT, salvaged.role)
        assertEquals(Message.Kind.COMPACTION, salvaged.kind)
        assertEquals("salvaged text", salvaged.text)
        assertEquals(20.0, salvaged.at)
    }

    @Test
    fun optionCardPendingPassiveExpiredAndStoppedFlagsWork() {
        val passive = OptionCard(
            title = "Choose next step",
            subtitle = "Pick one",
            options = listOf("Option A", "Option B"),
            requestId = null,
        )
        assertTrue(passive.isPending)
        assertTrue(passive.isPassiveOptions)
        assertFalse(passive.copy(expired = true).isPending)
        assertFalse(passive.copy(stopped = true).isPending)
        assertFalse(passive.copy(answered = "Option A").isPending)
        assertFalse(passive.copy(dismissed = true).isPending)

        val emptyPassive = OptionCard(title = "Empty", subtitle = "", options = emptyList(), requestId = null)
        assertFalse(emptyPassive.isPending)
        assertFalse(emptyPassive.isPassiveOptions)

        val approval = OptionCard(
            title = "Approve?",
            subtitle = "ls",
            options = listOf("Allow", "Deny"),
            requestId = "req-1",
            tool = "Bash",
            fixedOptions = true,
            requestType = "permission",
        )
        assertTrue(approval.isPending)
        assertFalse(approval.isPassiveOptions)
        assertFalse(approval.copy(expired = true).isPending)
        assertFalse(approval.copy(stopped = true).isPending)
    }

    @Test
    fun askQuestionDecodesCustomOptionalAndDeclinable() {
        val raw = """
        {
          "version": 1,
          "declinable": true,
          "questions": [
            {
              "question": "Which color?",
              "header": "Color",
              "custom": false,
              "optional": true,
              "options": [{"label": "Red"}, {"label": "Blue", "description": "Calm"}]
            }
          ]
        }
        """.trimIndent()

        val data = CompanionJson.decodeFromString<QuestionRequestCardData>(raw)
        assertEquals(true, data.declinable)
        val q = data.questions.single()
        assertEquals(false, q.custom)
        assertEquals(true, q.optional)
        assertEquals(2, q.options.size)
    }

    @Test
    fun widgetActionRequestSerializesWithoutNullFields() {
        val req = WidgetActionRequest(
            messageId = "w1",
            ref = "confirm",
            rev = 3,
            values = mapOf("k" to JsonPrimitive("v")),
        )
        val encoded = CompanionJson.encodeToString(req)
        assertTrue("\"messageId\":\"w1\"" in encoded)
        assertTrue("\"ref\":\"confirm\"" in encoded)
        assertTrue("\"rev\":3" in encoded)
        assertFalse("\"other\"" in encoded)
    }
}
