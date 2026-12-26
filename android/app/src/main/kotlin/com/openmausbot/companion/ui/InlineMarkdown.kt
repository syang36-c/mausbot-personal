package com.openmausbot.companion.ui

import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.Markdown
import com.openmausbot.companion.core.MarkdownBlock
import com.openmausbot.companion.core.Spaces
import java.util.Locale

/** Paths of the image files on the computer that a reply links to, in order. */
internal fun linkedImagePaths(source: String): List<String> = Markdown.blocks(source)
    .flatMap { block ->
        when (block) {
            is MarkdownBlock.Paragraph -> listOf(block.text)
            is MarkdownBlock.Bullet -> listOf(block.text)
            is MarkdownBlock.Ordered -> listOf(block.text)
            is MarkdownBlock.Heading -> listOf(block.text)
            is MarkdownBlock.Quote -> listOf(block.text)
            is MarkdownBlock.Table -> block.headers + block.rows.flatten()
            is MarkdownBlock.Code, MarkdownBlock.Rule -> emptyList()
        }
    }
    .flatMap(InlineMarkdown::parse)
    .filterNot { span -> InlineStyle.CODE in span.styles && !InlineMarkdown.isAbsolutePath(span.text) }
    .mapNotNull { span -> span.link?.let(LocalMessageLink::resolve) as? LocalMessageLink.DesktopFile }
    .map { it.path }
    .filter { it.substringAfterLast('.').lowercase(Locale.ROOT) in FilePreviewRules.IMAGE_EXTENSIONS }
    .distinct()

/** One styled run of inline text. */
data class InlineSpan(
    val text: String,
    val styles: Set<InlineStyle> = emptySet(),
    val link: String? = null,
)

enum class InlineStyle { BOLD, ITALIC, CODE, STRIKE }

/**
 * The inline half of markdown, in-house.
 *
 * `Markdown.blocks` (`:core`) already split the source into paragraphs, headings,
 * list items, quotes and fences; this walks one block's text and produces styled
 * runs. iOS hands the same job to Foundation
 * (`AttributedString(markdown:options:.inlineOnlyPreservingWhitespace)`), whose
 * supported set is bold, italic, code spans, strikethrough and links — so that is
 * exactly the set understood here, plus the autolinks Foundation attaches to a
 * bare or `<…>`-wrapped URL. Markwon would be a 300KB dependency and a
 * second block parser competing with `:core`'s.
 *
 * Two rules matter more than completeness, because this renders a reply while it
 * is still being typed:
 *
 * - An **unterminated** marker is literal text. A half-written `[label](` shows
 *   the characters the model has sent so far rather than vanishing until the
 *   bracket closes.
 * - Code-span content is never re-parsed, so a snippet full of `*` stays a
 *   snippet.
 */
object InlineMarkdown {

    fun parse(source: String): List<InlineSpan> =
        merge(render(source, emptySet(), null))

    /** Flatten the runs back to the text they render. */
    fun plain(spans: List<InlineSpan>): String = spans.joinToString("") { it.text }

    private fun render(source: String, styles: Set<InlineStyle>, link: String?): List<InlineSpan> {
        val out = mutableListOf<InlineSpan>()
        val buffer = StringBuilder()
        var index = 0

        fun flush() {
            if (buffer.isEmpty()) return
            out += InlineSpan(buffer.toString(), styles, link)
            buffer.setLength(0)
        }

        while (index < source.length) {
            val character = source[index]

            // UNC paths (`\\server\share\file`) start with `\\`, which would otherwise
            // be consumed as an escaped backslash below.
            if (link == null &&
                character == '\\' &&
                index + 1 < source.length &&
                source[index + 1] == '\\' &&
                autolinkBoundary(source, index)
            ) {
                val auto = bareUncPath(source, index)
                if (auto != null) {
                    flush()
                    out += InlineSpan(auto.text, styles, auto.url)
                    index = auto.end + 1
                    continue
                }
            }

            // Escapes first: a backslashed punctuation mark is that character.
            if (character == '\\' && index + 1 < source.length && source[index + 1] in ESCAPABLE) {
                buffer.append(source[index + 1])
                index += 2
                continue
            }

            if (character == '`') {
                val fence = runLength(source, index, '`')
                val close = findCodeClose(source, index + fence, fence)
                if (close >= 0) {
                    flush()
                    val codeText = stripCodeSpacing(source.substring(index + fence, close))
                    out += InlineSpan(
                        codeText,
                        styles + InlineStyle.CODE,
                        link ?: localPathInCodeSpan(codeText),
                    )
                    index = close + fence
                    continue
                }
                buffer.append(character)
                index += 1
                continue
            }

            if (character == '~' && runLength(source, index, '~') >= 2) {
                val close = findRun(source, index + 2, '~', 2)
                if (close > index + 2) {
                    flush()
                    out += render(source.substring(index + 2, close), styles + InlineStyle.STRIKE, link)
                    index = close + 2
                    continue
                }
                buffer.append(character)
                index += 1
                continue
            }

            if (character == '*' || character == '_') {
                val run = runLength(source, index, character)
                val width = minOf(run, 3)
                // `_` does not open or close inside a word — snake_case_names are
                // not emphasis. `*` may, exactly as GFM has it.
                val opensHere = character == '*' || !isWordCharacter(source.getOrNull(index - 1))
                val closeStart = if (opensHere) {
                    findEmphasisClose(source, index + width, character, width)
                } else {
                    -1
                }
                // Close at the *end* of the closing run, so a longer run leaves
                // its surplus inside: `**bold *and italic***` is bold wrapping
                // an italic, not bold followed by a stray asterisk.
                val close = if (closeStart < 0) {
                    -1
                } else {
                    closeStart + (runLength(source, closeStart, character) - width)
                }
                if (close >= index + width) {
                    val inner = source.substring(index + width, close)
                    if (inner.isNotEmpty()) {
                        flush()
                        out += render(inner, styles + emphasisStyles(width), link)
                        index = close + width
                        continue
                    }
                }
                buffer.append(character)
                index += 1
                continue
            }

            // An image reads as a link to its file; the picture itself is drawn below the message.
            if (character == '!' && source.getOrNull(index + 1) == '[') {
                val labelEnd = findLabelClose(source, index + 2)
                val tail = if (labelEnd >= 0 && source.getOrNull(labelEnd + 1) == '(') parseLinkTail(source, labelEnd + 2) else null
                if (tail != null) {
                    flush()
                    val label = source.substring(index + 2, labelEnd).ifBlank { Spaces.leafName(tail.destination) }
                    out += render(label, styles, tail.destination)
                    index = tail.end + 1
                    continue
                }
            }

            if (character == '[') {
                val labelEnd = findLabelClose(source, index + 1)
                if (labelEnd >= 0 && source.getOrNull(labelEnd + 1) == '(') {
                    val tail = parseLinkTail(source, labelEnd + 2)
                    if (tail != null) {
                        flush()
                        out += render(source.substring(index + 1, labelEnd), styles, tail.destination)
                        index = tail.end + 1
                        continue
                    }
                }
                buffer.append(character)
                index += 1
                continue
            }

            // Autolinks: a reply that pastes a bare `https://…` (or writes
            // `<https://…>`) never spells it `[label](url)`, so without this
            // the URL renders as plain text and a tap on it does nothing —
            // the reported "links cannot be tapped", while the spelled-out
            // markdown links beside it work. Inside a link label the outer
            // destination already owns the run; inside a code span this loop
            // never sees the characters at all.
            if (link == null && character == '<') {
                val auto = angleAutolink(source, index)
                if (auto != null) {
                    flush()
                    out += InlineSpan(auto.text, styles, auto.url)
                    index = auto.end + 1
                    continue
                }
            }
            if (link == null && autolinkBoundary(source, index)) {
                val auto = when {
                    character == 'h' || character == 'H' || character == 'w' || character == 'W' ||
                        character == 'f' || character == 'F' ->
                        bareAutolink(source, index) ?: bareWindowsPath(source, index)
                    character.isLetter() && character.code < 128 -> bareWindowsPath(source, index)
                    character == '/' -> barePosixPath(source, index)
                    else -> null
                }
                if (auto != null) {
                    flush()
                    out += InlineSpan(auto.text, styles, auto.url)
                    index = auto.end + 1
                    continue
                }
            }

            buffer.append(character)
            index += 1
        }

        flush()
        return out
    }

    private fun emphasisStyles(width: Int): Set<InlineStyle> = when (width) {
        1 -> setOf(InlineStyle.ITALIC)
        2 -> setOf(InlineStyle.BOLD)
        else -> setOf(InlineStyle.BOLD, InlineStyle.ITALIC)
    }

    private fun merge(spans: List<InlineSpan>): List<InlineSpan> {
        val out = mutableListOf<InlineSpan>()
        for (span in spans) {
            if (span.text.isEmpty()) continue
            val last = out.lastOrNull()
            if (last != null && last.styles == span.styles && last.link == span.link) {
                out[out.lastIndex] = last.copy(text = last.text + span.text)
            } else {
                out += span
            }
        }
        return out
    }

    private fun runLength(source: String, from: Int, character: Char): Int {
        var length = 0
        while (from + length < source.length && source[from + length] == character) length += 1
        return length
    }

    /** A code span closes on a backtick run of exactly the opening length. */
    private fun findCodeClose(source: String, from: Int, fence: Int): Int {
        var index = from
        while (index < source.length) {
            if (source[index] == '`') {
                val run = runLength(source, index, '`')
                if (run == fence) return index
                index += run
                continue
            }
            index += 1
        }
        return -1
    }

    /** Next run of [character] at least [width] long, skipping escapes and code spans. */
    private fun findRun(source: String, from: Int, character: Char, width: Int): Int {
        var index = from
        while (index < source.length) {
            val current = source[index]
            if (current == '\\' && index + 1 < source.length) {
                index += 2
                continue
            }
            if (current == '`') {
                val fence = runLength(source, index, '`')
                val close = findCodeClose(source, index + fence, fence)
                index = if (close >= 0) close + fence else index + fence
                continue
            }
            if (current == character) {
                val run = runLength(source, index, character)
                if (run >= width) return index
                index += run
                continue
            }
            index += 1
        }
        return -1
    }

    /** As [findRun], plus the `_` intraword rule on the closing side. */
    private fun findEmphasisClose(source: String, from: Int, character: Char, width: Int): Int {
        var search = from
        while (search < source.length) {
            val at = findRun(source, search, character, width)
            if (at < 0) return -1
            val closesHere = character == '*' ||
                !isWordCharacter(source.getOrNull(at + runLength(source, at, character)))
            if (closesHere) return at
            search = at + runLength(source, at, character)
        }
        return -1
    }

    private fun isWordCharacter(character: Char?): Boolean =
        character != null && (character.isLetterOrDigit() || character == '_')

    private fun findLabelClose(source: String, from: Int): Int {
        var depth = 0
        var index = from
        while (index < source.length) {
            val current = source[index]
            // A bracket inside a code span is text, not structure: the label of
            // [see `a]b`](url) ends at the second `]`, not the first.
            if (current == '`') {
                val fence = runLength(source, index, '`')
                val close = findCodeClose(source, index + fence, fence)
                index = if (close >= 0) close + fence else index + fence
                continue
            }
            when {
                current == '\\' && index + 1 < source.length -> index += 1
                current == '[' -> depth += 1
                current == ']' -> {
                    if (depth == 0) return index
                    depth -= 1
                }
            }
            index += 1
        }
        return -1
    }


    private data class LinkTail(val destination: String, val end: Int)

    /**
     * CommonMark's inline-link tail — `'(' ws? destination? (ws title)? ws? ')'`
     * — read in one pass from just after the `(`, ending at the index of the
     * closing `)`.
     *
     * One pass, rather than "find the closing paren, then parse what is inside",
     * because a `)` is only the closing paren when it is not inside an angle
     * destination or a quoted title. `[a](<b)c>)`, `[link](<foo(and(bar)>)` and
     * `[x](/url "a)b")` are all links the desktop renders, and scanning for the
     * bracket first rejected every one of them.
     *
     * Returning null is how a not-a-link renders as the characters it is made
     * of, which is the invariant a half-typed reply depends on.
     */
    private fun parseLinkTail(source: String, from: Int): LinkTail? {
        var index = skipSeparators(source, from) ?: return null
        val destination: String

        if (index < source.length && source[index] == '<') {
            // Angle destinations may hold anything but an unescaped `<` or `>`
            // and a line ending — parentheses and spaces included.
            var scan = index + 1
            var close = -1
            while (scan < source.length) {
                val current = source[scan]
                // Rejected before any escape is consumed: a backslash may hide a
                // `>` but it may not hide a line ending, and `\` + newline would
                // otherwise smuggle one past this check.
                if (current == '<' || isLineEnding(current)) return null
                if (current == '\\' &&
                    scan + 1 < source.length &&
                    source[scan + 1] in ESCAPABLE
                ) {
                    scan += 2
                    continue
                }
                if (current == '>') {
                    close = scan
                    break
                }
                scan += 1
            }
            if (close < 0) return null
            destination = unescape(source.substring(index + 1, close))
            index = close + 1
        } else {
            // A bare destination runs to whitespace or to the `)` that closes the
            // link, and may hold parentheses only in balanced pairs or escaped.
            val start = index
            var depth = 0
            loop@ while (index < source.length) {
                val current = source[index]
                when {
                    current == '\\' && index + 1 < source.length && source[index + 1] in ESCAPABLE ->
                        index += 2
                    // Only the grammar's separators end a destination. A
                    // non-breaking space is an ordinary character and belongs to
                    // the URL, exactly as the desktop reads it.
                    isSeparator(current) || isLineEnding(current) -> break@loop
                    isControl(current) -> return null
                    current == '(' -> {
                        depth += 1
                        index += 1
                    }
                    current == ')' -> {
                        if (depth == 0) break@loop
                        depth -= 1
                        index += 1
                    }
                    else -> index += 1
                }
            }
            if (depth != 0) return null
            destination = unescape(source.substring(start, index))
        }

        // An empty destination is legal: `[x]()` and `[x](<>)` are links on the
        // desktop, and rejecting them would drop the label.
        val afterDestination = index
        index = skipSeparators(source, index) ?: return null
        if (index > afterDestination && index < source.length && source[index] in TITLE_OPENERS) {
            index = titleEnd(source, index) ?: return null
        }
        index = skipSeparators(source, index) ?: return null
        return if (index < source.length && source[index] == ')') {
            LinkTail(destination, index)
        } else {
            null
        }
    }

    private data class Autolink(val text: String, val url: String, val end: Int)

    /**
     * A bare `http://` / `https://` / `www.` run starting at [from], in the
     * GFM autolink shape: it runs to whitespace, and sentence punctuation
     * clinging to its tail (the full stop of the sentence it ends, a closing
     * bracket that belongs to the prose around it) is not part of the
     * destination. Returns null for anything that is not a URL with a host,
     * so a half-typed `https://` stays literal text while it grows.
     */
    private fun bareAutolink(source: String, from: Int): Autolink? {
        val www = source.regionMatches(from, "www.", 0, 4, ignoreCase = true)
        val file = source.regionMatches(from, "file://", 0, 7, ignoreCase = true)
        val schemeLength = when {
            source.regionMatches(from, "https://", 0, 8, ignoreCase = true) -> 8
            source.regionMatches(from, "http://", 0, 7, ignoreCase = true) -> 7
            file -> 7
            www -> 4
            else -> return null
        }
        val end = scanAutolinkEnd(source, from)
        val text = source.substring(from, end)
        if (file) {
            if (text.length <= schemeLength) return null
            return Autolink(text, text, end - 1)
        }
        val host = text.substring(schemeLength).takeWhile { it != '/' && it != '?' && it != '#' }
        if (host.isEmpty()) return null
        // `www.` alone is not a host: GFM wants a further dot in the domain.
        if (www && '.' !in text.substring(4).takeWhile { it != '/' && it != '?' && it != '#' }) return null
        return Autolink(text, if (www) "https://$text" else text, end - 1)
    }

    private fun bareWindowsPath(source: String, from: Int): Autolink? {
        if (from + 2 >= source.length) return null
        val drive = source[from]
        if (!drive.isLetter() || drive.code >= 128 || source[from + 1] != ':' || source[from + 2] != '\\') {
            return null
        }
        val end = scanAutolinkEnd(source, from)
        val text = source.substring(from, end)
        if (!WINDOWS_PATH_REGEX.matches(text)) return null
        return Autolink(text, text, end - 1)
    }

    private fun barePosixPath(source: String, from: Int): Autolink? {
        if (from + 1 >= source.length || source[from] != '/' || source[from + 1] == '/') return null
        val end = scanAutolinkEnd(source, from)
        val text = source.substring(from, end)
        if (!isPosixPath(text)) return null
        return Autolink(text, text, end - 1)
    }

    private fun bareUncPath(source: String, from: Int): Autolink? {
        if (from + 2 >= source.length || source[from] != '\\' || source[from + 1] != '\\' || source[from + 2] == '\\') {
            return null
        }
        val end = scanAutolinkEnd(source, from)
        val text = source.substring(from, end)
        if (!UNC_PATH_REGEX.matches(text)) return null
        return Autolink(text, text, end - 1)
    }

    private fun localPathInCodeSpan(text: String): String? = when {
        text.startsWith("file://", ignoreCase = true) && text.length > 7 && text.none(Char::isWhitespace) -> text
        text.any { it in "*?<>|\"$" } || " -" in text || " /" in text -> null
        isAbsolutePath(text) || HOME_PATH_REGEX.matches(text) -> text
        // `Main.kt:42` would read as a URL scheme.
        isRelativePath(text) -> if ('/' in text) text else "./$text"
        else -> null
    }

    internal fun isAbsolutePath(text: String): Boolean =
        WINDOWS_PATH_REGEX.matches(text) || UNC_PATH_REGEX.matches(text) || isPosixPath(text)

    /** A server's route such as `/api/bots` has the shape of a path, so the first folder or the file's ending must be a known one. */
    private fun isPosixPath(text: String): Boolean = POSIX_PATH_REGEX.matches(text) &&
        (text.substring(1).substringBefore('/') in POSIX_ROOTS || isPreviewableDesktopFile(text))

    private fun isRelativePath(text: String): Boolean {
        if (!RELATIVE_PATH_REGEX.matches(text)) return false
        if ('/' !in text) return isPreviewableDesktopFile(text) && !PROPERTY_OR_LIBRARY_REGEX.matches(text)
        return (text.endsWith('/') || isPreviewableDesktopFile(text)) && !WEB_HOST_REGEX.containsMatchIn(text)
    }

    private fun scanAutolinkEnd(source: String, from: Int): Int {
        var end = from
        while (end < source.length && !isAutolinkStop(source[end])) end += 1
        // Sentence punctuation and brackets unbalanced within the run belong
        // to the surrounding prose (`see https://e/a.` / `(https://e/a)`).
        while (end > from) {
            val last = source[end - 1]
            when {
                last in AUTOLINK_TRAILING_PUNCTUATION -> end -= 1
                last == ')' && countIn(source, from, end, ')') > countIn(source, from, end, '(') -> end -= 1
                last == ']' && countIn(source, from, end, ']') > countIn(source, from, end, '[') -> end -= 1
                last == '}' && countIn(source, from, end, '}') > countIn(source, from, end, '{') -> end -= 1
                else -> break
            }
        }
        return end
    }

    /** `<https://…>` — the brackets are syntax, so the run shows the URL itself. */
    private fun angleAutolink(source: String, from: Int): Autolink? {
        val start = from + 1
        val file = source.regionMatches(start, "file://", 0, 7, ignoreCase = true)
        val schemeLength = when {
            source.regionMatches(start, "https://", 0, 8, ignoreCase = true) -> 8
            source.regionMatches(start, "http://", 0, 7, ignoreCase = true) -> 7
            file -> 7
            else -> return null
        }
        var end = start
        while (end < source.length && source[end] != '>' && !isAutolinkStop(source[end])) end += 1
        if (end >= source.length || source[end] != '>' || end <= start + schemeLength) return null
        val text = source.substring(start, end)
        if (!file) {
            val host = text.substring(schemeLength).takeWhile { it != '/' && it != '?' && it != '#' }
            if (host.isEmpty()) return null
        }
        return Autolink(text, text, end)
    }

    /**
     * An autolink opens at the start of a run of text or after whitespace or
     * an opening bracket/quote — never glued to the word before it, so
     * `ahttps://e` stays the word it looks like. Inside emphasis the run
     * arrives as its own substring, whose start is a boundary by construction.
     */
    private fun autolinkBoundary(source: String, from: Int): Boolean {
        if (from == 0) return true
        val before = source[from - 1]
        return before.isWhitespace() || before in AUTOLINK_OPENERS
    }

    /**
     * Where a bare URL ends: whitespace, a control, the `<` of following
     * markup, or Japanese prose punctuation — a URL pasted into a Japanese
     * sentence is followed by `。` or `」` with no space to stop at.
     */
    private fun isAutolinkStop(character: Char): Boolean =
        character.isWhitespace() || isControl(character) || character == '<' || character in AUTOLINK_STOPS

    private fun countIn(source: String, from: Int, until: Int, character: Char): Int {
        var count = 0
        for (index in from until until) if (source[index] == character) count += 1
        return count
    }

    private val AUTOLINK_OPENERS = setOf('(', '[', '{', '"', '\'', '*', '_', '~', '`', '「', '『', '（', '【')
    private val AUTOLINK_STOPS = setOf('、', '。', '，', '．', '：', '；', '！', '？', '「', '」', '『', '』', '（', '）', '【', '】', '・')
    private val AUTOLINK_TRAILING_PUNCTUATION = setOf('?', '!', '.', ',', ':', '*', '_', '~', '"', '\'')
    private val POSIX_PATH_REGEX = Regex("^/(?:[^\\s/][^/]*/)+[^/]*$")
    private val POSIX_ROOTS = setOf(
        "home", "root", "tmp", "mnt", "etc", "var", "opt", "usr", "srv", "media", "workspace", "repo", "Users", "Volumes", "private",
    )
    private val HOME_PATH_REGEX = Regex("^~/(?:[^\\s/][^/]*/)*[^/]*$")
    private val WINDOWS_PATH_REGEX = Regex("""^[A-Za-z]:[\\/][^\\/]+(?:[\\/][^\\/]+)*[\\/]?$""")
    private val RELATIVE_PATH_REGEX = Regex("""^[\p{L}\p{N}_.][\p{L}\p{N}_.@+~-]*(?:/[\p{L}\p{N}_.@+~-]+)*/?(?:(?<!/):\d+(?:[:-]\d+)?)?$""")
    /** `process.env`, `console.log`, `Node.js`: these end like a file and are none. */
    private val PROPERTY_OR_LIBRARY_REGEX = Regex("""^(?:.+\.(?:env|log|properties|r)|[A-Z]\w*\.js)$""")
    private val WEB_HOST_REGEX = Regex("""^[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|io|dev|ai|cn)/""")
    private val UNC_PATH_REGEX = Regex("^\\\\\\\\[^\\\\]+(?:\\\\[^\\\\]+)+$")

    /**
     * The index just past a title beginning at [from], or null when it never
     * closes — so `[x](/url "a" junk ")` is text, not a link that swallows
     * `junk`.
     */
    private fun titleEnd(source: String, from: Int): Int? {
        val open = source[from]
        val close = if (open == '(') ')' else open
        var index = from + 1
        while (index < source.length) {
            val current = source[index]
            if (current == '\\' && index + 1 < source.length && source[index + 1] in ESCAPABLE) {
                index += 2
                continue
            }
            if (current == close) return index + 1
            // A parenthesised title may hold neither bracket unescaped.
            if (open == '(' && current == '(') return null
            index += 1
        }
        return null
    }

    /**
     * The separators the link grammar allows between components: spaces, tabs,
     * and at most one line ending. Returns null when more than one line ending
     * was crossed — that is a blank line, which ends the link.
     *
     * Deliberately not `Char.isWhitespace()`, which also matches a non-breaking
     * space; CommonMark counts that as an ordinary character, so `[x](/url "t")`
     * written with a NBSP is one long destination, not a destination and a title.
     */
    private fun skipSeparators(source: String, from: Int): Int? {
        var index = from
        var lineEndings = 0
        while (index < source.length) {
            val current = source[index]
            when {
                isSeparator(current) -> index += 1
                current == '\r' -> {
                    lineEndings += 1
                    index += 1
                    if (index < source.length && source[index] == '\n') index += 1
                }
                current == '\n' -> {
                    lineEndings += 1
                    index += 1
                }
                else -> return if (lineEndings > 1) null else index
            }
        }
        return if (lineEndings > 1) null else index
    }

    private fun isSeparator(character: Char): Boolean = character == ' ' || character == '\t'

    private fun isLineEnding(character: Char): Boolean = character == '\n' || character == '\r'

    private fun isControl(character: Char): Boolean =
        character.code < 0x20 || character.code == 0x7F

    private val TITLE_OPENERS = setOf('"', '\'', '(')


    /** Backslash escapes are resolved in destinations, as CommonMark resolves them. */
    private fun unescape(source: String): String {
        if ('\\' !in source) return source
        val out = StringBuilder(source.length)
        var index = 0
        while (index < source.length) {
            val current = source[index]
            if (current == '\\' && index + 1 < source.length && source[index + 1] in ESCAPABLE) {
                out.append(source[index + 1])
                index += 2
                continue
            }
            out.append(current)
            index += 1
        }
        return out.toString()
    }

    /** CommonMark: one space is stripped from each end when both are present. */
    private fun stripCodeSpacing(raw: String): String {
        if (raw.length >= 2 && raw.first() == ' ' && raw.last() == ' ' && raw.isNotBlank()) {
            return raw.substring(1, raw.length - 1)
        }
        return raw
    }

    private val ESCAPABLE: Set<Char> =
        "\\`*_{}[]()#+-.!|~<>\"'$%&,/:;=?@^".toSet()
}
