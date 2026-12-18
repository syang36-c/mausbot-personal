package com.openmausbot.companion.ui

import kotlin.test.Test
import kotlin.test.assertEquals

/** The quote the composer prefixes is a pure function, so it is pinned here. */
class ReplyQuoteTest {
    @Test
    fun `whitespace and newlines collapse to one space`() {
        assertEquals("a b c", ReplyQuote.snippet("a\n\n  b\t\nc"))
        assertEquals("hello world", ReplyQuote.snippet("  hello \n world  \n"))
        assertEquals("a b", ReplyQuote.snippet("a  b"))
    }

    @Test
    fun `snippet cuts at 120 characters after trim`() {
        val collapsed = " ".repeat(10) + "a".repeat(130) + "\n"
        val cut = ReplyQuote.snippet(collapsed)
        assertEquals(ReplyQuote.SNIPPET_MAX, cut.length)
        assertEquals("a".repeat(ReplyQuote.SNIPPET_MAX), cut)
        assertEquals("a".repeat(120), ReplyQuote.snippet("a".repeat(200)))
    }

    @Test
    fun `an empty snippet leaves the typed text untouched`() {
        assertEquals("hello", ReplyQuote.outgoing("", "hello"))
        assertEquals("", ReplyQuote.outgoing("", ""))
    }

    @Test
    fun `a snippet is quoted above the typed text`() {
        assertEquals("> line\n\nhello", ReplyQuote.outgoing("line", "hello"))
    }
}
