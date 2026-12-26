package com.openmausbot.companion.core

sealed interface MarkdownBlock {
    data class Paragraph(val text: String) : MarkdownBlock
    data class Bullet(val indent: Int, val text: String) : MarkdownBlock
    data class Ordered(val indent: Int, val number: Int, val text: String) : MarkdownBlock
    data class Heading(val level: Int, val text: String) : MarkdownBlock
    data class Code(val language: String?, val text: String) : MarkdownBlock
    data class Quote(val text: String) : MarkdownBlock
    data class Table(val headers: List<String>, val rows: List<List<String>>) : MarkdownBlock
    data object Rule : MarkdownBlock
}

object Markdown {
    private val BOLD_LINE_RE = Regex("""^\*\*[^*]+\*\*[:：]?$""")

    /** ① to ⑳: a list item that starts with one needs no bullet as well. */
    fun bringsOwnMark(item: String): Boolean = item.firstOrNull() in '①'..'⑳'

    /** A heading, or a line all in bold, which chat replies use for one. */
    fun opensSection(block: MarkdownBlock): Boolean =
        block is MarkdownBlock.Heading || (block is MarkdownBlock.Paragraph && BOLD_LINE_RE.matches(block.text.lineSequence().first().trim()))

    fun blocks(source: String): List<MarkdownBlock> {
        val blocks = mutableListOf<MarkdownBlock>()
        val paragraph = mutableListOf<String>()

        fun flushParagraph() {
            if (paragraph.isEmpty()) return
            // A reply's single newline is a hard break, as on the desktop (remarkSoftBreaks).
            blocks += MarkdownBlock.Paragraph(paragraph.joinToString("\n"))
            paragraph.clear()
        }

        val lines = source
            .replace("\r\n", "\n")
            .replace("\r", "\n")
            .split('\n')
        // True while no blank line separates this line from the last block: a quote or list item may still take it.
        var adjacent = false
        var index = 0
        while (index < lines.size) {
            val line = lines[index++]
            val trimmed = line.trim()
            val follows = adjacent
            adjacent = true

            if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
                flushParagraph()
                val fenceChar = trimmed.first()
                val fenceLen = trimmed.takeWhile { it == fenceChar }.length
                val language = trimmed.drop(fenceLen).trim().ifEmpty { null }
                val body = mutableListOf<String>()
                while (index < lines.size) {
                    val next = lines[index++]
                    val nextTrimmed = next.trim()
                    val closeLen = nextTrimmed.takeWhile { it == fenceChar }.length
                    if (closeLen >= fenceLen && nextTrimmed.drop(closeLen).isEmpty()) break
                    body += next
                }
                blocks += MarkdownBlock.Code(language, body.joinToString("\n"))
                continue
            }

            if (trimmed.isEmpty()) {
                flushParagraph()
                adjacent = false
                continue
            }

            if (trimmed.length >= 3 && trimmed.first() in "-*_") {
                if (trimmed.all { it == trimmed.first() }) {
                    flushParagraph()
                    blocks += MarkdownBlock.Rule
                    continue
                }
            }

            heading(trimmed)?.let {
                flushParagraph()
                blocks += it
                continue
            }

            if (trimmed.startsWith('>')) {
                flushParagraph()
                val body = trimmed.drop(1).trim()
                val last = blocks.lastOrNull()
                if (follows && last is MarkdownBlock.Quote) {
                    blocks[blocks.lastIndex] = MarkdownBlock.Quote(last.text + "\n" + body)
                } else {
                    blocks += MarkdownBlock.Quote(body)
                }
                continue
            }

            listItem(line)?.let {
                flushParagraph()
                blocks += it
                continue
            }

            // GFM pipe table: header row + separator row (e.g. | --- | --- |) + body rows.
            if (index < lines.size && isPipeRow(trimmed) && isTableSeparator(lines[index].trim())) {
                val headers = splitTableCells(trimmed)
                val sepCells = splitTableCells(lines[index].trim())
                if (headers.isNotEmpty() && sepCells.size >= headers.size) {
                    flushParagraph()
                    index++ // consume separator row
                    val rows = mutableListOf<List<String>>()
                    while (index < lines.size) {
                        val rowTrimmed = lines[index].trim()
                        if (rowTrimmed.isEmpty() || !isPipeRow(rowTrimmed)) break
                        val cells = splitTableCells(rowTrimmed)
                        val normalized = List(headers.size) { col -> cells.getOrElse(col) { "" } }
                        rows += normalized
                        index++
                    }
                    blocks += MarkdownBlock.Table(headers, rows)
                    continue
                }
            }

            val last = blocks.lastOrNull()
            if (follows && paragraph.isEmpty()) {
                // An unblanked line under a list item continues that item.
                when (last) {
                    is MarkdownBlock.Bullet -> blocks[blocks.lastIndex] = last.copy(text = last.text + "\n" + trimmed)
                    is MarkdownBlock.Ordered -> blocks[blocks.lastIndex] = last.copy(text = last.text + "\n" + trimmed)
                    else -> paragraph += trimmed
                }
                continue
            }
            paragraph += trimmed
        }
        flushParagraph()
        return blocks
    }

    private fun heading(trimmed: String): MarkdownBlock.Heading? {
        val hashes = trimmed.takeWhile { it == '#' }.length
        if (hashes !in 1..6) return null
        val rest = trimmed.drop(hashes)
        if (!rest.startsWith(' ')) return null
        return MarkdownBlock.Heading(hashes, rest.trim())
    }

    private fun listItem(line: String): MarkdownBlock? {
        val leading = line.takeWhile { it == ' ' || it == '\t' }.length
        val indent = (leading / 2).coerceAtMost(4)
        val trimmed = line.trim()

        listOf("- ", "* ", "+ ").firstOrNull(trimmed::startsWith)?.let {
            return MarkdownBlock.Bullet(indent, trimmed.drop(2))
        }

        val digits = trimmed.takeWhile(Char::isDigit)
        if (digits.isNotEmpty() && digits.length <= 9) {
            val rest = trimmed.drop(digits.length)
            if (rest.startsWith(". ") || rest.startsWith(") ")) {
                return MarkdownBlock.Ordered(indent, digits.toIntOrNull() ?: 1, rest.drop(2))
            }
        }
        return null
    }

    private fun isPipeRow(trimmed: String): Boolean {
        var escaped = false
        for (ch in trimmed) {
            if (escaped) {
                escaped = false
                continue
            }
            if (ch == '\\') {
                escaped = true
                continue
            }
            if (ch == '|') return true
        }
        return false
    }

    private fun isTableSeparator(trimmed: String): Boolean {
        if (!trimmed.contains('|') || !trimmed.contains('-')) return false
        val cells = splitTableCells(trimmed)
        if (cells.isEmpty()) return false
        return cells.all { cell ->
            val core = cell.trim()
            core.isNotEmpty() && core.all { it == '-' || it == ':' } && core.contains('-')
        }
    }

    private fun splitTableCells(trimmed: String): List<String> {
        val noStart = if (trimmed.startsWith('|')) trimmed.drop(1) else trimmed
        val s = if (noStart.endsWith('|') && !noStart.endsWith("\\|")) noStart.dropLast(1) else noStart
        val cells = mutableListOf<String>()
        val current = StringBuilder()
        var i = 0
        while (i < s.length) {
            val ch = s[i]
            if (ch == '\\' && i + 1 < s.length && s[i + 1] == '|') {
                current.append('|')
                i += 2
                continue
            }
            if (ch == '|') {
                cells += current.toString().trim()
                current.setLength(0)
            } else {
                current.append(ch)
            }
            i++
        }
        cells += current.toString().trim()
        return cells.map { it.replace(TABLE_BREAK, "\n") }
    }

    private val TABLE_BREAK = Regex("""<br\s*/?>""", RegexOption.IGNORE_CASE)
}
