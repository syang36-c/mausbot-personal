package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertTrue
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Bot `attach_file` records (`kind: "file"`), shaped like the real thread data. */
class BotFileAttachmentTest {
    private val attachmentPath =
        """C:\Users\alice\.openmausbot\attachments\00000000-0000-4000-8000-000000000001.md"""
    private val fileName = "日本語ドキュメント-2026-01-01-draft.md"
    private val realMessageJson =
        """{"id":"00000000-0000-4000-8000-000000000003","at":1700000000000,"parentId":"00000000-0000-4000-8000-000000000004","role":"bot","kind":"text","text":"","attachments":[{"kind":"file","path":"C:\\Users\\alice\\.openmausbot\\attachments\\00000000-0000-4000-8000-000000000001.md","mime":"text/markdown","name":"日本語ドキュメント-2026-01-01-draft.md","source":"C:\\Users\\alice\\.openmausbot\\workspaces\\00000000-0000-4000-8000-000000000002\\sample\\reports\\日本語ドキュメント-2026-01-01-draft.md"}],"sentInTurn":"00000000-0000-4000-8000-000000000005"}"""

    private val expected = DisplayedMessageAttachment(
        kind = DisplayedMessageAttachment.Kind.FILE,
        name = fileName,
        path = attachmentPath,
    )

    @Test
    fun realBotFileAttachmentDecodesRoundTripsThroughCacheAndExtractsFileCard() {
        val message = CompanionJson.decodeFromString<Message>(realMessageJson)
        assertEquals(Message.Role.BOT, message.role)
        assertEquals(Message.Kind.TEXT, message.kind)
        assertEquals("", message.text)
        val wire = message.attachments?.single()
        assertEquals("file", wire?.kind)
        assertEquals(attachmentPath, wire?.path)
        assertEquals("text/markdown", wire?.mime)
        assertEquals(fileName, wire?.name)
        assertEquals(listOf(expected), message.attachedFiles)

        val encoded = CompanionJson.encodeToString(message)
        val encodedAttachment = CompanionJson.parseToJsonElement(encoded)
            .jsonObject["attachments"]?.jsonArray?.single()?.jsonObject
        assertEquals(fileName, encodedAttachment?.get("name")?.jsonPrimitive?.content)
        assertEquals(attachmentPath, encodedAttachment?.get("path")?.jsonPrimitive?.content)
        assertFalse(encodedAttachment?.containsKey("source") == true)
        assertFalse("sentInTurn" in CompanionJson.parseToJsonElement(encoded).jsonObject)

        val cached = CompanionJson.decodeFromString<Message>(encoded)
        assertEquals(message, cached)
        assertEquals(listOf(expected), cached.attachedFiles)
    }

    @Test
    fun lateAttachmentPatchKeepsTheFileCardOnTheStoredMessage() {
        val message = CompanionJson.decodeFromString<Message>(realMessageJson)
        val state = CompanionState()
            .apply(Frame.Message("thread", message.copy(attachments = null)))
            .apply(Frame.MessagePatch("thread", message))
        assertEquals(listOf(expected), state.transcript("thread").single().attachedFiles)
    }

    @Test
    fun attachedFilesExcludesOtherKindsAndBlankPathsDedupesAndSanitisesNames() {
        val source = """
            {"id":"mixed","role":"bot","kind":"text","at":1,"text":"","attachments":[
              {"kind":"image","path":"C:\\tmp\\photo.png","name":"photo.png"},
              {"kind":"audio","path":"/tmp/note.mp3"},
              {"kind":"file","path":"   ","name":"blank.md"},
              {"kind":"file","name":"missing-path.md"},
              {"kind":"file","path":"C:\\tmp\\first.md","name":"First.md"},
              {"kind":"file","path":"C:\\tmp\\first.md","name":"Second.md"},
              {"kind":"file","path":"C:\\Users\\Maus\\reports\\report.md"},
              {"kind":"file","path":"C:\\tmp\\traversal.md","name":"../private/Project.pdf"},
              {"kind":"file","path":"C:\\tmp\\unsafe.md","name":"\u202EProject\u0000.pdf"}
            ]}
        """.trimIndent()
        val message = CompanionJson.decodeFromString<Message>(source)

        assertEquals(
            listOf(
                DisplayedMessageAttachment(
                    DisplayedMessageAttachment.Kind.FILE,
                    "First.md",
                    """C:\tmp\first.md""",
                ),
                DisplayedMessageAttachment(
                    DisplayedMessageAttachment.Kind.FILE,
                    "report.md",
                    """C:\Users\Maus\reports\report.md""",
                ),
                DisplayedMessageAttachment(
                    DisplayedMessageAttachment.Kind.FILE,
                    "Project.pdf",
                    """C:\tmp\traversal.md""",
                ),
                DisplayedMessageAttachment(
                    DisplayedMessageAttachment.Kind.FILE,
                    "Project .pdf",
                    """C:\tmp\unsafe.md""",
                ),
            ),
            message.attachedFiles,
        )
    }

    @Test
    fun fileAttachmentMessageStaysSingleInEveryActivityModeBesideTerminalTurnMessage() {
        val attachment = CompanionJson.decodeFromString<Message>(realMessageJson)
        val terminal = Message(
            id = "terminal",
            role = Message.Role.BOT,
            kind = Message.Kind.TEXT,
            at = attachment.at + 1_000,
            text = "Draft ready.",
            turnId = "00000000-0000-4000-8000-000000000005",
            turnTerminal = true,
        )
        val messages = listOf(attachment, terminal)

        for (detail in ActivityDetail.entries) {
            val rows = transcriptRows(messages, detail)
            assertEquals(listOf(attachment.id, terminal.id), rows.map { it.id }, "detail=$detail")
            assertTrue(rows.all { it is TranscriptRow.Single }, "detail=$detail")
            val fileRow = assertIs<TranscriptRow.Single>(rows.first())
            assertEquals(listOf(expected), fileRow.message.attachedFiles)
        }
    }

    @Test
    fun resilientThreadPageSerializerKeepsTheFileAttachmentMessage() {
        val raw = """
            {"messages":[
              $realMessageJson,
              {"id":"malformed","parentId":"00000000-0000-4000-8000-000000000003","role":"bot","kind":"text","at":2,"text":"salvaged","from":"not-a-sender"}
            ],"hasMore":true}
        """.trimIndent()

        val page = CompanionJson.decodeFromString<ThreadPage>(raw)
        assertEquals(2, page.messages.size)
        val fileMessage = page.messages.first()
        assertEquals("00000000-0000-4000-8000-000000000003", fileMessage.id)
        assertEquals(fileName, fileMessage.attachments?.single()?.name)
        assertEquals(listOf(expected), fileMessage.attachedFiles)
        assertEquals("malformed", page.messages[1].id)
        assertEquals("salvaged", page.messages[1].text)
    }
}
