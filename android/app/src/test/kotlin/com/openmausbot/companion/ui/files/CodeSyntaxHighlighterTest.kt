package com.openmausbot.companion.ui.files

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class CodeSyntaxHighlighterTest {
    @Test
    fun highlightsKeywordsCommentsAndStringsWithoutLosingText() {
        val line = """val msg = "hello" // greet"""
        val result = CodeSyntaxHighlighter.highlightLine(line, "kt", isDark = false)
        assertEquals(line, result.text)
        assertTrue(result.spanStyles.size >= 3)
    }

    @Test
    fun highlightsJsonKeysAndValues() {
        val line = """  "enabled": true"""
        val result = CodeSyntaxHighlighter.highlightLine(line, "json", isDark = true)
        assertEquals(line, result.text)
        assertTrue(result.spanStyles.size >= 2)
    }
}
