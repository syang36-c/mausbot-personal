package com.openmausbot.companion.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The inline pass renders every bot message, so it gets the thorough tests.
 *
 * The supported set mirrors Foundation's `.inlineOnlyPreservingWhitespace`, which
 * is what `ios/App/MarkdownText.swift` hands its runs to: bold, italic, code
 * spans, strikethrough, links.
 */
class InlineMarkdownTest {

    private fun styles(source: String): List<Pair<String, Set<InlineStyle>>> =
        InlineMarkdown.parse(source).map { it.text to it.styles }

    @Test
    fun `plain text is one unstyled run`() {
        assertEquals(listOf("hello there" to emptySet<InlineStyle>()), styles("hello there"))
    }

    @Test
    fun `empty source produces nothing`() {
        assertEquals(emptyList(), InlineMarkdown.parse(""))
    }

    @Test
    fun `double asterisks are bold`() {
        assertEquals(
            listOf("a " to emptySet(), "b" to setOf(InlineStyle.BOLD), " c" to emptySet()),
            styles("a **b** c"),
        )
    }

    @Test
    fun `single asterisks are italic`() {
        assertEquals(listOf("b" to setOf(InlineStyle.ITALIC)), styles("*b*"))
    }

    @Test
    fun `triple asterisks are bold and italic`() {
        assertEquals(
            listOf("b" to setOf(InlineStyle.BOLD, InlineStyle.ITALIC)),
            styles("***b***"),
        )
    }

    @Test
    fun `underscores emphasise like asterisks`() {
        assertEquals(listOf("b" to setOf(InlineStyle.ITALIC)), styles("_b_"))
        assertEquals(listOf("b" to setOf(InlineStyle.BOLD)), styles("__b__"))
    }

    @Test
    fun `underscores inside a word are literal`() {
        assertEquals(listOf("snake_case_name" to emptySet<InlineStyle>()), styles("snake_case_name"))
    }

    @Test
    fun `emphasis nests`() {
        assertEquals(
            listOf(
                "bold " to setOf(InlineStyle.BOLD),
                "and italic" to setOf(InlineStyle.BOLD, InlineStyle.ITALIC),
            ),
            styles("**bold *and italic***"),
        )
    }

    @Test
    fun `strikethrough uses a double tilde`() {
        assertEquals(
            listOf("gone" to setOf(InlineStyle.STRIKE), " here" to emptySet()),
            styles("~~gone~~ here"),
        )
    }

    @Test
    fun `a single tilde is literal`() {
        assertEquals(listOf("~home" to emptySet<InlineStyle>()), styles("~home"))
    }

    @Test
    fun `code spans are monospaced and not reparsed`() {
        assertEquals(
            listOf("**not bold**" to setOf(InlineStyle.CODE)),
            styles("`**not bold**`"),
        )
    }

    @Test
    fun `double backticks let a backtick appear inside`() {
        assertEquals(listOf("a ` b" to setOf(InlineStyle.CODE)), styles("``a ` b``"))
    }

    @Test
    fun `one space is stripped from each end of a code span`() {
        assertEquals(listOf("`" to setOf(InlineStyle.CODE)), styles("`` ` ``"))
    }

    @Test
    fun `links carry a destination`() {
        val spans = InlineMarkdown.parse("see [the docs](https://example.com/a) now")
        assertEquals("the docs", spans[1].text)
        assertEquals("https://example.com/a", spans[1].link)
        assertNull(spans[0].link)
    }

    @Test
    fun `link titles are dropped`() {
        val spans = InlineMarkdown.parse("[x](https://example.com \"Title\")")
        assertEquals("https://example.com", spans.single().link)
    }

    @Test
    fun `angle bracket link destinations are unwrapped`() {
        val spans = InlineMarkdown.parse("[x](<https://example.com/a b>)")
        assertEquals("https://example.com/a b", spans.single().link)
    }

    // Autolinks: most replies paste the URL itself rather than spelling
    // `[label](url)`, and a bare URL rendered as plain text is a link nobody
    // can tap.

    @Test
    fun `a bare https url is a link`() {
        val spans = InlineMarkdown.parse("see https://example.com/a now")
        assertEquals("https://example.com/a", spans[1].text)
        assertEquals("https://example.com/a", spans[1].link)
        assertNull(spans[0].link)
        assertNull(spans[2].link)
    }

    @Test
    fun `a bare http url with a port is a link`() {
        val spans = InlineMarkdown.parse("http://localhost:3000/x?y=1")
        assertEquals("http://localhost:3000/x?y=1", spans.single().link)
    }

    @Test
    fun `a bare www url links to https`() {
        val spans = InlineMarkdown.parse("see www.example.com/a now")
        val linked = spans.single { it.link != null }
        assertEquals("www.example.com/a", linked.text)
        assertEquals("https://www.example.com/a", linked.link)
    }

    @Test
    fun `an angle wrapped url is a link without the brackets`() {
        val spans = InlineMarkdown.parse("see <https://example.com/a> now")
        val linked = spans.single { it.link != null }
        assertEquals("https://example.com/a", linked.text)
        assertEquals("https://example.com/a", linked.link)
        assertEquals("see https://example.com/a now", InlineMarkdown.plain(spans))
    }

    @Test
    fun `sentence punctuation after a bare url is not part of it`() {
        val spans = InlineMarkdown.parse("see https://example.com/a. Then go.")
        val linked = spans.single { it.link != null }
        assertEquals("https://example.com/a", linked.text)
        assertEquals("https://example.com/a", linked.link)
        assertEquals("see https://example.com/a. Then go.", InlineMarkdown.plain(spans))
    }

    @Test
    fun `a closing bracket belonging to the prose is not part of a bare url`() {
        val spans = InlineMarkdown.parse("(https://example.com/a) and (https://e/foo(bar))")
        assertEquals(
            listOf("https://example.com/a", "https://e/foo(bar)"),
            spans.mapNotNull { it.link },
        )
        assertEquals("(https://example.com/a) and (https://e/foo(bar))", InlineMarkdown.plain(spans))
    }

    @Test
    fun `a bare url in a code span stays code`() {
        val spans = InlineMarkdown.parse("`https://example.com/a`")
        assertEquals(listOf("https://example.com/a" to setOf(InlineStyle.CODE)), styles("`https://example.com/a`"))
        assertTrue(spans.all { it.link == null })
    }

    @Test
    fun `a url glued to a word is not an autolink`() {
        val spans = InlineMarkdown.parse("ahttps://example.com")
        assertTrue(spans.all { it.link == null })
        assertEquals("ahttps://example.com", InlineMarkdown.plain(spans))
    }

    @Test
    fun `a bare url inside a link label keeps the label destination`() {
        val spans = InlineMarkdown.parse("[https://inner.example](https://outer.example)")
        assertEquals("https://outer.example", spans.single().link)
        assertEquals("https://inner.example", spans.single().text)
    }

    @Test
    fun `a bare url inside emphasis is a link`() {
        val spans = InlineMarkdown.parse("**https://example.com/a**")
        assertEquals("https://example.com/a", spans.single().text)
        assertEquals("https://example.com/a", spans.single().link)
        assertEquals(setOf(InlineStyle.BOLD), spans.single().styles)
    }

    @Test
    fun `a hostless scheme is not an autolink`() {
        assertTrue(InlineMarkdown.parse("https://").all { it.link == null })
        assertTrue(InlineMarkdown.parse("https:// next").all { it.link == null })
        assertTrue(InlineMarkdown.parse("www.localhost").all { it.link == null })
    }

    @Test
    fun `growing a bare url loses nothing at any prefix`() {
        val full = "see https://example.com/a?b=1 now"
        for (length in 0..full.length) {
            val prefix = full.take(length)
            assertEquals(
                prefix,
                InlineMarkdown.plain(InlineMarkdown.parse(prefix)),
                "prefix of $length characters was not rendered verbatim",
            )
        }
    }

    @Test
    fun `link labels may carry emphasis`() {
        val spans = InlineMarkdown.parse("[**bold link**](https://example.com)")
        assertEquals("bold link", spans.single().text)
        assertEquals(setOf(InlineStyle.BOLD), spans.single().styles)
        assertEquals("https://example.com", spans.single().link)
    }

    @Test
    fun `escaped punctuation is literal`() {
        assertEquals(listOf("*not italic*" to emptySet<InlineStyle>()), styles("\\*not italic\\*"))
    }

    // Streaming: a reply grows one character at a time, and every prefix has to
    // render as the characters typed so far.

    @Test
    fun `an unterminated bold marker is literal`() {
        assertEquals(listOf("**half" to emptySet<InlineStyle>()), styles("**half"))
    }

    @Test
    fun `an unterminated code span is literal`() {
        assertEquals(listOf("`half" to emptySet<InlineStyle>()), styles("`half"))
    }

    @Test
    fun `an unterminated link is literal`() {
        // The bracketed label never becomes a link, and no character is lost.
        // The half-typed destination is a bare URL in plain text, so it does
        // autolink on its own — the same run the finished link will own.
        val spans = InlineMarkdown.parse("[label](https://ex")
        assertEquals("[label](https://ex", InlineMarkdown.plain(spans))
        assertEquals(listOf(null, "https://ex"), spans.map { it.link })
        assertEquals(listOf("[label" to emptySet<InlineStyle>()), styles("[label"))
    }

    @Test
    fun `empty emphasis is literal`() {
        assertEquals(listOf("**" to emptySet<InlineStyle>()), styles("**"))
        assertEquals(listOf("****" to emptySet<InlineStyle>()), styles("****"))
    }

    @Test
    fun `growing a reply one character at a time never loses content characters`() {
        // The streaming invariant from `MarkdownTests.swift`: every prefix must
        // render, and the characters that are not syntax must all survive.
        val full = "Here is **bold**, `code`, ~~gone~~ and _more_ after."
        val markers = "*`~_".toSet()
        for (length in 0..full.length) {
            val prefix = full.take(length)
            val rendered = InlineMarkdown.plain(InlineMarkdown.parse(prefix))
            assertEquals(
                prefix.filterNot { it in markers },
                rendered.filterNot { it in markers },
                "prefix of $length characters lost or invented content: <$rendered>",
            )
        }
    }

    @Test
    fun `a link renders its label at every prefix`() {
        val full = "see [the docs](https://example.com/a) now"
        for (length in 0..full.length) {
            val rendered = InlineMarkdown.plain(InlineMarkdown.parse(full.take(length)))
            assertTrue(
                rendered.isNotEmpty() || length <= 1,
                "prefix of $length characters rendered nothing",
            )
            assertTrue(rendered.startsWith("see".take(maxOf(0, minOf(3, length)))))
        }
    }

    // Regression: a destination with an unescaped space is not a link. Accepting
    // one swallowed the text after it the moment `)` arrived, which is exactly
    // the content loss the streaming renderer must never cause.

    @Test
    fun `a destination containing a space is not a link`() {
        val spans = InlineMarkdown.parse("[x](https://e trailing text)")
        assertEquals("[x](https://e trailing text)", InlineMarkdown.plain(spans))
        // Not a markdown link — but the bare URL inside the literal text is
        // still an autolink, exactly as GFM treats it, and only that run is.
        assertEquals(listOf("https://e"), spans.mapNotNull { it.link })
    }

    @Test
    fun `a malformed link loses nothing at any prefix`() {
        val full = "before [x](https://e trailing text) after"
        for (length in 0..full.length) {
            val prefix = full.take(length)
            assertEquals(
                prefix,
                InlineMarkdown.plain(InlineMarkdown.parse(prefix)),
                "prefix of $length characters was not rendered verbatim",
            )
        }
    }

    @Test
    fun `an empty destination is still a link`() {
        // CommonMark and the desktop both accept these; rejecting them would
        // have shown the brackets instead of the label.
        for (source in listOf("[x]()", "[x](<>)", "[x](  )")) {
            val spans = InlineMarkdown.parse(source)
            assertEquals("x", InlineMarkdown.plain(spans), source)
            assertEquals("", spans.single().link, source)
        }
    }

    @Test
    fun `a parenthesis inside an angle destination does not close the link`() {
        assertEquals("b)c", InlineMarkdown.parse("[a](<b)c>)").single().link)
        assertEquals("a", InlineMarkdown.plain(InlineMarkdown.parse("[a](<b)c>)")))
    }

    @Test
    fun `unbalanced parentheses inside an angle destination are kept`() {
        val spans = InlineMarkdown.parse("[link](<foo(and(bar)>)")
        assertEquals("foo(and(bar)", spans.single().link)
        assertEquals("link", InlineMarkdown.plain(spans))
    }

    @Test
    fun `a parenthesis inside a quoted title does not close the link`() {
        val spans = InlineMarkdown.parse("""[x](/url "a)b")""")
        assertEquals("/url", spans.single().link)
        assertEquals("x", InlineMarkdown.plain(spans))
    }

    @Test
    fun `balanced parentheses are part of a bare destination`() {
        assertEquals(
            "https://e/foo(bar)",
            InlineMarkdown.parse("[x](https://e/foo(bar))").single().link,
        )
    }

    @Test
    fun `an unbalanced bare destination is not a link`() {
        val source = "[x](https://e/foo(bar)"
        assertEquals(source, InlineMarkdown.plain(InlineMarkdown.parse(source)))
    }

    @Test
    fun `a non-breaking space belongs to the destination`() {
        // CommonMark separators are spaces, tabs and line endings. A NBSP is an
        // ordinary character, so this is one long destination and no title.
        val nbsp = '\u00A0'
        val spans = InlineMarkdown.parse("[x](/url$nbsp\"title\")")
        assertEquals("/url$nbsp\"title\"", spans.single().link)
        assertEquals("x", InlineMarkdown.plain(spans))
    }

    @Test
    fun `a tab separates a destination from its title`() {
        assertEquals("/url", InlineMarkdown.parse("[x](/url\t\"title\")").single().link)
    }

    @Test
    fun `other Unicode spaces belong to the destination too`() {
        for (space in listOf('\u2007', '\u202F', '\u2009')) {
            val spans = InlineMarkdown.parse("[x](/url${space}tail)")
            assertEquals("/url${space}tail", spans.single().link, "U+%04X".format(space.code))
        }
    }

    @Test
    fun `a line ending inside an angle destination is not a link`() {
        for (source in listOf("[x](<foo\nbar>)", "[x](<foo\rbar>)")) {
            val spans = InlineMarkdown.parse(source)
            assertEquals(source, InlineMarkdown.plain(spans), source)
            assertTrue(spans.all { it.link == null }, source)
        }
    }

    @Test
    fun `a backslash cannot smuggle a line ending into an angle destination`() {
        // `\\` + LF is not an escape (a line ending is not escapable punctuation),
        // and the line ending is rejected before any escape is consumed.
        for (source in listOf("[x](<foo\\\nbar>)", "[x](<foo\\\rbar>)")) {
            val spans = InlineMarkdown.parse(source)
            assertTrue(spans.all { it.link == null }, source.replace("\n", "\\n"))
            assertEquals(source, InlineMarkdown.plain(spans))
        }
    }

    @Test
    fun `a backslash still escapes a closing angle bracket`() {
        assertEquals("foo>bar", InlineMarkdown.parse("""[x](<foo\>bar>)""").single().link)
    }

    @Test
    fun `a control character in a bare destination is not a link`() {
        val source = "[x](/ur\u0007l)"
        assertEquals(source, InlineMarkdown.plain(InlineMarkdown.parse(source)))
    }

    @Test
    fun `a single line ending may separate the components`() {
        assertEquals("/url", InlineMarkdown.parse("[x](/url\n\"title\")").single().link)
    }

    @Test
    fun `a blank line ends the link`() {
        val source = "[x](/url\n\n\"title\")"
        assertEquals(source, InlineMarkdown.plain(InlineMarkdown.parse(source)))
    }

    @Test
    fun `whitespace around the destination is allowed`() {
        assertEquals(
            "https://e",
            InlineMarkdown.parse("[x](  https://e  )").single().link,
        )
    }

    @Test
    fun `a quoted or parenthesised title after the destination is still a link`() {
        for (source in listOf(
            "[x](https://e \"t\")",
            "[x](https://e 't')",
            "[x](https://e (t))",
        )) {
            val spans = InlineMarkdown.parse(source)
            assertEquals("https://e", spans.single().link, source)
        }
    }

    @Test
    fun `a title must be exactly one title and nothing else`() {
        // Title-shaped only from its ends: the inner unescaped quote closes it,
        // and `junk "` is left over, so none of this is a link.
        for (source in listOf(
            """[x](https://e "t" junk ")""",
            """[x](https://e 't' junk ')""",
            """[x](https://e (t) junk (b))""",
            """[x](https://e "t" "u")""",
            """[x](https://e "t"junk)""",
            """[x](https://e junk "t")""",
        )) {
            val spans = InlineMarkdown.parse(source)
            assertEquals(source, InlineMarkdown.plain(spans), source)
            // The malformed markdown link invents no destination; the bare
            // URL in the literal text autolinks to itself and no further.
            assertEquals(listOf("https://e"), spans.mapNotNull { it.link }, source)
        }
    }

    @Test
    fun `an escaped delimiter inside a title is still one title`() {
        val spans = InlineMarkdown.parse("""[x](https://e "a \" b")""")
        assertEquals("https://e", spans.single().link)
    }

    @Test
    fun `a malformed title loses nothing at any prefix`() {
        val full = """before [x](https://e "t" junk ") after"""
        for (length in 0..full.length) {
            val prefix = full.take(length)
            assertEquals(
                prefix,
                InlineMarkdown.plain(InlineMarkdown.parse(prefix)),
                "prefix of $length characters was not rendered verbatim",
            )
        }
    }

    @Test
    fun `an escaped angle bracket does not close the destination`() {
        val spans = InlineMarkdown.parse("""[x](<foo\>bar>)""")
        assertEquals("foo>bar", spans.single().link)
        assertEquals("x", InlineMarkdown.plain(spans))
    }

    @Test
    fun `an unclosed angle destination is literal`() {
        val source = "[x](<foo bar)"
        assertEquals(source, InlineMarkdown.plain(InlineMarkdown.parse(source)))
        assertTrue(InlineMarkdown.parse(source).all { it.link == null })
    }

    @Test
    fun `an escaped bracket that never closes the destination is not a link`() {
        // The backslash is markdown syntax and is consumed as an escape, so the
        // text shows `>` — but no character of content is lost and no link is
        // invented from a destination that never closed.
        val spans = InlineMarkdown.parse("""[x](<foo\>bar)""")
        assertTrue(spans.all { it.link == null })
        assertEquals("[x](<foo>bar)", InlineMarkdown.plain(spans))
    }

    @Test
    fun `escapes in a bare destination are resolved`() {
        val spans = InlineMarkdown.parse("""[x](https://e/a\)b)""")
        assertEquals("https://e/a)b", spans.single().link)
    }

    @Test
    fun `a bracket inside a code span does not end the link label`() {
        val spans = InlineMarkdown.parse("[see `a]b`](https://x)")
        assertEquals("https://x", spans.first().link)
        assertEquals("see a]b", InlineMarkdown.plain(spans))
        assertTrue(spans.all { it.link == "https://x" })
    }

    @Test
    fun `no span is empty`() {
        val spans = InlineMarkdown.parse("**a** `b` ~~c~~ [d](https://e) _f_")
        assertTrue(spans.all { it.text.isNotEmpty() })
    }

    @Test
    fun `bare windows path in plain text is detected as a link`() {
        val path = """C:\Users\yotsu\.openmausbot\workspaces\d81a8341-0177-4e91-9dc4-3ea45d006d20\wiki-news\site\2026-12-13\reader.html"""
        val spans = InlineMarkdown.parse("Open $path.")
        assertEquals("Open ", spans[0].text)
        assertNull(spans[0].link)
        assertEquals(path, spans[1].text)
        assertEquals(path, spans[1].link)
        assertEquals(".", spans[2].text)
        assertNull(spans[2].link)
    }

    @Test
    fun `windows path inside inline code preserves code style and sets link`() {
        val path = """C:\Users\yotsu\.openmausbot\workspaces\d81a8341-0177-4e91-9dc4-3ea45d006d20\wiki-news\site\2026-12-13\reader.html"""
        val spans = InlineMarkdown.parse("See `$path` now")
        assertEquals("See ", spans[0].text)
        assertNull(spans[0].link)
        assertEquals(path, spans[1].text)
        assertEquals(setOf(InlineStyle.CODE), spans[1].styles)
        assertEquals(path, spans[1].link)
        assertEquals(" now", spans[2].text)
        assertNull(spans[2].link)
    }

    @Test
    fun `posix path in plain text and inline code is detected as a link`() {
        val path = "/Users/yotsu/docs/report.md"
        val bare = InlineMarkdown.parse("See $path for details")
        assertEquals(path, bare[1].text)
        assertEquals(path, bare[1].link)

        val code = InlineMarkdown.parse("See `$path` for details")
        assertEquals(path, code[1].text)
        assertEquals(setOf(InlineStyle.CODE), code[1].styles)
        assertEquals(path, code[1].link)

        // Single-segment slash tokens like `/help` are not treated as file paths.
        val slashCmd = InlineMarkdown.parse("Run `/help` or /status")
        assertTrue(slashCmd.all { it.link == null })
    }

    @Test
    fun `unc path in plain text and inline code is detected as a link`() {
        val path = """\\fileserver\shared\reports\q4.xlsx"""
        val bare = InlineMarkdown.parse("Open $path now")
        assertEquals(path, bare[1].text)
        assertEquals(path, bare[1].link)

        val code = InlineMarkdown.parse("Open `$path` now")
        assertEquals(path, code[1].text)
        assertEquals(setOf(InlineStyle.CODE), code[1].styles)
        assertEquals(path, code[1].link)
    }

    @Test
    fun `file url in plain text angle brackets and inline code is detected as a link`() {
        val url = "file:///Users/yotsu/site/reader.html"
        assertEquals(url, InlineMarkdown.parse("Open $url.")[1].link)
        assertEquals(url, InlineMarkdown.parse("Open <$url>")[1].link)
        val code = InlineMarkdown.parse("`$url`").single()
        assertEquals(setOf(InlineStyle.CODE), code.styles)
        assertEquals(url, code.link)
    }

    @Test
    fun `external http and https links are detected`() {
        val http = InlineMarkdown.parse("Visit http://example.com/a and https://example.org/b.")
        assertEquals(listOf("http://example.com/a", "https://example.org/b"), http.mapNotNull { it.link })
    }

    @Test
    fun `a code span that is one path is a link and keeps its code style`() {
        val paths = listOf(
            "/home/yangshuo/project/StoraGent/todo/2026-12-26/hku-connector-features/screenshots/", "/tmp/", "/home/me/notes", "/work/app/Main.kt:42",
            "~/.claude/CLAUDE.md", "~/project/", "C:/Users/me/a.pdf", """C:\Users\me\shots\""", """C:\src\Main.kt:7""",
            "src/ui/Main.kt", "src/ui/Main.kt:12-30", "docs/", "./docs/a.md", "../out/图1.png", ".claude/settings.json",
        )
        for (path in paths) assertEquals(listOf(InlineSpan(path, setOf(InlineStyle.CODE), path)), InlineMarkdown.parse("`$path`"), path)
        assertEquals("./README.md", InlineMarkdown.parse("`README.md`").single().link)
        assertEquals("./Main.kt:42", InlineMarkdown.parse("`Main.kt:42`").single().link)
        assertEquals("/tmp/shots/", InlineMarkdown.parse("Saved in /tmp/shots/.")[1].link)
    }

    @Test
    fun `a code span that only looks like a path stays code`() {
        val plain = listOf(
            "npm run x", "feature/new-page", "a/b", "origin/main", "application/json", "image/svg+xml", "/group", "/help", "/api/x", "/api/threads/1/file",
            "/usr/bin/env -S node", "/bin/ls /tmp/a", "src/*.ts", "src/**/", "process.env", "console.log", "Node.js", "1.2.3", "v0.11.50", "192.168.1.1",
            "github.com/a/b.md", "github.com/a/", "https://", "@scope/pkg", "-rf", "\$HOME/a.md", "//", "/", "a//b.md", "src/:42", "localhost:3000", "", " ",
        )
        for (text in plain) assertTrue(InlineMarkdown.parse("`$text`").all { it.link == null }, text)
        assertTrue(InlineMarkdown.parse("GET /api/threads/1 and /etc").all { it.link == null })
    }

    @Test
    fun `a picture named by a relative path in code is not drawn`() {
        assertEquals(listOf("/tmp/c.webp"), linkedImagePaths("`shots/a.png` `b.png` `~/d.png` `/tmp/c.webp`"))
    }

    @Test
    fun `an image reads as a link to its file without the exclamation mark`() {
        assertEquals(
            listOf(InlineSpan("see "), InlineSpan("shot", link = "/tmp/a.png"), InlineSpan("!")),
            InlineMarkdown.parse("see ![shot](/tmp/a.png)!"),
        )
        assertEquals(listOf(InlineSpan("a.png", link = "D:/out/a.png")), InlineMarkdown.parse("![](D:/out/a.png)"))
        assertEquals("![shot](/tmp/a.p", InlineMarkdown.plain(InlineMarkdown.parse("![shot](/tmp/a.p")))
    }

    @Test
    fun `image files on the computer are found wherever a reply links to them`() {
        val source = """
            Done: [first](/tmp/a.png) and ![](/tmp/b.JPG)

            - `/tmp/c.webp`
            - [again](/tmp/a.png), [notes](/tmp/notes.md), [web](https://example.com/w.png)

            | shot |
            | --- |
            | [d](/tmp/d.png) |

            ```
            /tmp/code.png
            ```
        """.trimIndent()
        assertEquals(listOf("/tmp/a.png", "/tmp/b.JPG", "/tmp/c.webp", "/tmp/d.png"), linkedImagePaths(source))
    }
}
