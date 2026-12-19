package com.openmausbot.companion.ui.files

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight

/**
 * Lightweight per-line syntax highlighter for mobile read-only code previews.
 * Runs in O(line.length) with zero AST dependency so large files scroll smoothly in LazyColumn.
 */
object CodeSyntaxHighlighter {
    private data class Palette(
        val keyword: Color,
        val string: Color,
        val comment: Color,
        val number: Color,
        val annotation: Color,
        val key: Color,
    )

    private val LightPalette = Palette(
        keyword = Color(0xFF8839EF),
        string = Color(0xFF207843),
        comment = Color(0xFF6E7781),
        number = Color(0xFF0550AE),
        annotation = Color(0xFF9A6700),
        key = Color(0xFF0550AE),
    )

    private val DarkPalette = Palette(
        keyword = Color(0xFFCBA6F7),
        string = Color(0xFFA6E3A1),
        comment = Color(0xFF7F849C),
        number = Color(0xFF89B4FA),
        annotation = Color(0xFFF9E2AF),
        key = Color(0xFF89DCEB),
    )

    private val C_LIKE_KEYWORDS = setOf(
        "fun", "val", "var", "class", "interface", "object", "enum", "sealed", "data",
        "override", "private", "public", "internal", "protected", "open", "abstract",
        "suspend", "inline", "companion", "import", "package", "return", "if", "else",
        "when", "for", "while", "do", "try", "catch", "finally", "throw", "true", "false",
        "null", "is", "as", "in", "by", "this", "super",
        "function", "const", "let", "export", "default", "async", "await", "type",
        "extends", "implements", "new", "switch", "case", "break", "continue", "typeof",
        "from", "void", "boolean", "string", "number", "undefined", "struct", "impl",
        "trait", "fn", "pub", "mod", "use", "mut", "match", "func", "defer", "go", "chan",
        "select", "range", "static", "final", "int", "long", "float", "double", "char",
    )

    private val PYTHON_KEYWORDS = setOf(
        "def", "class", "import", "from", "as", "return", "if", "elif", "else", "for",
        "while", "in", "is", "not", "and", "or", "try", "except", "finally", "raise",
        "with", "yield", "async", "await", "lambda", "pass", "break", "continue",
        "True", "False", "None", "self", "global", "nonlocal",
    )

    private val SHELL_KEYWORDS = setOf(
        "if", "then", "else", "elif", "fi", "for", "in", "do", "done", "while",
        "case", "esac", "function", "return", "export", "local", "readonly",
        "set", "unset", "true", "false", "echo", "exit", "source",
    )

    private val SQL_KEYWORDS = setOf(
        "select", "from", "where", "join", "left", "right", "inner", "outer", "on",
        "group", "by", "order", "having", "limit", "offset", "insert", "into", "values",
        "update", "set", "delete", "create", "table", "alter", "drop", "index", "as",
        "and", "or", "not", "null", "is", "in", "distinct", "union", "all", "case",
        "when", "then", "else", "end",
    )

    private val YAML_JSON_KEYWORDS = setOf("true", "false", "null", "yes", "no")
    private val HASH_COMMENT_EXTS = setOf(
        "py", "sh", "bash", "zsh", "yaml", "yml", "toml", "rb", "r", "pl",
        "properties", "env", "conf", "cfg", "ini", "makefile", "dockerfile",
    )
    private val KEY_VALUE_EXTS = setOf("yaml", "yml", "toml", "ini", "properties", "env")
    private const val MAX_HIGHLIGHT_LINE_LENGTH = 4_000

    fun highlightLine(line: String, extension: String, isDark: Boolean): AnnotatedString {
        if (line.isEmpty()) return AnnotatedString("")
        if (line.length > MAX_HIGHLIGHT_LINE_LENGTH) return AnnotatedString(line)
        val ext = extension.lowercase()
        val palette = if (isDark) DarkPalette else LightPalette
        val keywords = when (ext) {
            "py" -> PYTHON_KEYWORDS
            "sh", "bash", "zsh", "ps1" -> SHELL_KEYWORDS
            "sql" -> SQL_KEYWORDS
            "json", "yaml", "yml", "toml" -> YAML_JSON_KEYWORDS
            else -> C_LIKE_KEYWORDS
        }
        val hashComments = ext in HASH_COMMENT_EXTS
        val dashComments = ext == "sql"
        val slashComments = !hashComments && !dashComments

        return buildAnnotatedString {
            append(line)
            var i = 0
            val n = line.length

            // Highlight YAML/TOML/properties key at start of line
            if (ext in KEY_VALUE_EXTS) {
                val trimmedStart = line.indexOfFirst { !it.isWhitespace() }
                if (trimmedStart >= 0 && line[trimmedStart] != '#' && line[trimmedStart] != '-') {
                    val sep = line.indexOfAny(charArrayOf(':', '='), startIndex = trimmedStart)
                    if (sep > trimmedStart) {
                        addStyle(SpanStyle(color = palette.key, fontWeight = FontWeight.Medium), trimmedStart, sep)
                    }
                }
            }

            while (i < n) {
                val ch = line[i]
                // Single-line comments
                if (hashComments && ch == '#') {
                    addStyle(SpanStyle(color = palette.comment, fontStyle = FontStyle.Italic), i, n)
                    break
                }
                if (dashComments && ch == '-' && i + 1 < n && line[i + 1] == '-') {
                    addStyle(SpanStyle(color = palette.comment, fontStyle = FontStyle.Italic), i, n)
                    break
                }
                if (slashComments && ch == '/' && i + 1 < n && (line[i + 1] == '/' || line[i + 1] == '*')) {
                    val end = if (line[i + 1] == '*') {
                        val close = line.indexOf("*/", i + 2)
                        if (close >= 0) close + 2 else n
                    } else {
                        n
                    }
                    addStyle(SpanStyle(color = palette.comment, fontStyle = FontStyle.Italic), i, end)
                    i = end
                    continue
                }

                // String literals ('...', "...", `...`)
                if (ch == '"' || ch == '\'' || ch == '`') {
                    val quote = ch
                    var j = i + 1
                    while (j < n) {
                        val c = line[j]
                        if (c == '\\' && j + 1 < n) {
                            j += 2
                            continue
                        }
                        if (c == quote) {
                            j++
                            break
                        }
                        j++
                    }
                    var k = j
                    while (k < n && line[k].isWhitespace()) k++
                    val isJsonKey = ext == "json" && quote == '"' && k < n && line[k] == ':'
                    addStyle(
                        SpanStyle(color = if (isJsonKey) palette.key else palette.string),
                        i,
                        j,
                    )
                    i = j
                    continue
                }

                // Annotations / decorators
                if (ch == '@' && i + 1 < n && line[i + 1].isLetter()) {
                    var j = i + 1
                    while (j < n && (line[j].isLetterOrDigit() || line[j] == '_')) j++
                    addStyle(SpanStyle(color = palette.annotation), i, j)
                    i = j
                    continue
                }

                // Numbers (standalone or preceded by non-identifier char)
                if (ch.isDigit() && (i == 0 || !isIdentChar(line[i - 1]))) {
                    var j = i + 1
                    while (j < n && (line[j].isLetterOrDigit() || line[j] == '_' || line[j] == '.')) j++
                    addStyle(SpanStyle(color = palette.number), i, j)
                    i = j
                    continue
                }

                // Identifiers / keywords
                if (isIdentStart(ch)) {
                    var j = i + 1
                    while (j < n && isIdentChar(line[j])) j++
                    val word = line.substring(i, j)
                    val lookup = if (ext == "sql") word.lowercase() else word
                    if (lookup in keywords) {
                        addStyle(SpanStyle(color = palette.keyword, fontWeight = FontWeight.Medium), i, j)
                    }
                    i = j
                    continue
                }

                i++
            }
        }
    }

    private fun isIdentStart(ch: Char): Boolean = ch.isLetter() || ch == '_'
    private fun isIdentChar(ch: Char): Boolean = ch.isLetterOrDigit() || ch == '_'
}
