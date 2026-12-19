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

    @Test
    fun highlightsPythonHashCommentsAndSkipsHugeLines() {
        val pyLine = "x = 42 # comment"
        val pyResult = CodeSyntaxHighlighter.highlightLine(pyLine, "py", isDark = false)
        assertEquals(pyLine, pyResult.text)
        assertTrue(pyResult.spanStyles.size >= 2)

        val hugeLine = "val x = 1; ".repeat(450)
        val hugeResult = CodeSyntaxHighlighter.highlightLine(hugeLine, "kt", isDark = false)
        assertEquals(hugeLine, hugeResult.text)
        assertTrue(hugeResult.spanStyles.isEmpty())
    }
}
