package com.openmausbot.companion.ui

import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import kotlin.test.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A tap on a link in a settled bot bubble reaches the link opener.
 *
 * The bubble sits inside three gesture owners that could each take the tap
 * first: the transcript's tap-to-dismiss-keyboard detector in `ChatScreen`,
 * the row's long-press `combinedClickable` in `MessageRow` (its plain `onClick`
 * is inert), and the `SelectionContainer` that makes the settled text
 * selectable. This mounts that stack — in a `LazyColumn`, as the transcript
 * does — and taps the link itself, because the reported defect ("links in
 * chat cannot be tapped") is about the tap, not the parsing: the parser half
 * is pinned by `InlineMarkdownTest`, including the bare and `<…>` autolinks
 * a reply pastes instead of spelling `[label](url)`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MarkdownLinkTapTest {

    @get:Rule
    val compose = createComposeRule()

    /**
     * Taps [source] at [fractionOfWidth] across its paragraph and returns
     * every URL the opener was handed. [displayed] is the paragraph as
     * rendered, which for an angle autolink is the URL without its brackets.
     */
    private fun tapLink(source: String, displayed: String, fractionOfWidth: Float): List<String> {
        val opened = mutableListOf<String>()
        compose.setContent {
            CompanionTheme(darkTheme = false) {
                Box(
                    Modifier.pointerInput(Unit) {
                        detectTapGestures { }
                    },
                ) {
                    LazyColumn {
                        item {
                            Box(
                                Modifier.combinedClickable(
                                    interactionSource = MutableInteractionSource(),
                                    indication = null,
                                    onLongClick = {},
                                    onClick = {},
                                ),
                            ) {
                                SelectionContainer {
                                    MarkdownText(source = source, openLink = { opened.add(it) })
                                }
                            }
                        }
                    }
                }
            }
        }
        compose.onNodeWithText(displayed).performTouchInput {
            click(androidx.compose.ui.geometry.Offset(2f * center.x * fractionOfWidth, center.y))
        }
        return opened
    }

    @Test
    fun `a markdown link tap survives the row and transcript gesture owners`() {
        assertEquals(
            listOf("https://example.com/a"),
            tapLink("see [the docs](https://example.com/a) now", "see the docs now", 0.45f),
        )
    }

    @Test
    fun `a bare url tap opens the url`() {
        assertEquals(
            listOf("https://example.com/a"),
            tapLink("see https://example.com/a now", "see https://example.com/a now", 0.5f),
        )
    }

    @Test
    fun `an angle autolink tap opens the url`() {
        assertEquals(
            listOf("https://example.com/a"),
            tapLink("see <https://example.com/a> now", "see https://example.com/a now", 0.5f),
        )
    }

    @Test
    fun `a bare local windows path tap opens the path`() {
        val path = """C:\a\b.txt"""
        assertEquals(
            listOf(path),
            tapLink("see $path now", "see $path  now", 0.5f),
        )
    }

    @Test
    fun `an inline code local windows path tap opens the path`() {
        val path = """C:\a\b.txt"""
        assertEquals(
            listOf(path),
            tapLink("see `$path` now", "see $path  now", 0.5f),
        )
    }
}
