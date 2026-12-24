package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals

class SharedMessageTest {
    @Test
    fun composerDeduplicatesVisibleContentAndEscapesOnlyTagAttributes() {
        assertEquals(
            """
            Summarize this

            <pasted-text index="1">
            A useful excerpt.
            </pasted-text>

            <pasted-text index="2">
            https://example.com/story
            </pasted-text>

            <attached-image path="/tmp/a&amp;&quot;b.png" name="Summer &amp; sun.png" />

            <attached-file path="/tmp/notes&lt;final&gt;.pdf" name="Project notes.pdf" />
            """.trimIndent(),
            SharedMessageComposer.compose(
                instruction = "  Summarize this  ",
                text = listOf("  A useful excerpt.\n", "A useful excerpt.", " "),
                urls = listOf("https://example.com/story", "https://example.com/story"),
                attachments = listOf(
                    SharedAttachmentReference(
                        "/tmp/a&\"b.png",
                        SharedAttachmentKind.IMAGE,
                        "Summer & sun.png",
                    ),
                    SharedAttachmentReference(
                        "/tmp/notes<final>.pdf",
                        SharedAttachmentKind.FILE,
                        "Project notes.pdf",
                    ),
                ),
            ),
        )
    }

    @Test
    fun sharedWordsReadOnThePhoneWithoutTheirWrappers() {
        val message = SharedMessageComposer.compose(
            instruction = "Note this",
            text = listOf("Pay on Friday\n\n<b>today</b>"),
            urls = listOf("https://example.com/story"),
            attachments = emptyList(),
        )
        assertEquals(
            "Note this\n\nPay on Friday\n\n<b>today</b>\n\nhttps://example.com/story",
            AttachedMessageContent.parse(message).text,
        )
    }

    @Test
    fun oldAttachmentsWithoutANameKeepTheOriginalTagShape() {
        assertEquals(
            "<attached-image path=\"/tmp/photo.png\" />",
            SharedMessageComposer.compose(
                instruction = "",
                text = emptyList(),
                urls = emptyList(),
                attachments = listOf(
                    SharedAttachmentReference("/tmp/photo.png", SharedAttachmentKind.IMAGE),
                ),
            ),
        )
    }
}
