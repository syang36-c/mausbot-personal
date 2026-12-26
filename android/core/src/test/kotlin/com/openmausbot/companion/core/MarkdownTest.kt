package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class MarkdownTest {
    @Test
    fun plainTextIsOneParagraph() {
        assertEquals(listOf(MarkdownBlock.Paragraph("just a reply")), Markdown.blocks("just a reply"))
    }

    @Test
    fun emptyInputProducesNothing() {
        assertEquals(emptyList(), Markdown.blocks(""))
        assertEquals(emptyList(), Markdown.blocks("\n\n  \n"))
    }

    @Test
    fun singleNewlinesStayHardBreaks() {
        assertEquals(
            listOf(MarkdownBlock.Paragraph("one line\nand its continuation")),
            Markdown.blocks("one line\nand its continuation"),
        )
    }

    @Test
    fun blankLineSeparatesParagraphs() {
        assertEquals(
            listOf(MarkdownBlock.Paragraph("first"), MarkdownBlock.Paragraph("second")),
            Markdown.blocks("first\n\nsecond"),
        )
    }

    @Test
    fun headingLevels() {
        assertEquals(listOf(MarkdownBlock.Heading(1, "Title")), Markdown.blocks("# Title"))
        assertEquals(listOf(MarkdownBlock.Heading(3, "Deeper")), Markdown.blocks("### Deeper"))
    }

    @Test
    fun hashWithoutSpaceIsNotAHeading() {
        assertEquals(listOf(MarkdownBlock.Paragraph("#hashtag")), Markdown.blocks("#hashtag"))
        assertEquals(listOf(MarkdownBlock.Paragraph("####### seven")), Markdown.blocks("####### seven"))
    }

    @Test
    fun bulletMarkers() {
        assertEquals(
            listOf(
                MarkdownBlock.Bullet(0, "one"),
                MarkdownBlock.Bullet(0, "two"),
                MarkdownBlock.Bullet(0, "three"),
            ),
            Markdown.blocks("- one\n* two\n+ three"),
        )
    }

    @Test
    fun nestedBulletsCountIndent() {
        assertEquals(
            listOf(
                MarkdownBlock.Bullet(0, "top"),
                MarkdownBlock.Bullet(1, "nested"),
                MarkdownBlock.Bullet(2, "deeper"),
            ),
            Markdown.blocks("- top\n  - nested\n    - deeper"),
        )
    }

    @Test
    fun orderedListsKeepTheirNumbers() {
        assertEquals(
            listOf(
                MarkdownBlock.Ordered(0, 1, "first"),
                MarkdownBlock.Ordered(0, 2, "second"),
                MarkdownBlock.Ordered(0, 10, "tenth"),
            ),
            Markdown.blocks("1. first\n2. second\n10) tenth"),
        )
    }

    @Test
    fun numberWithoutDelimiterIsProse() {
        assertEquals(listOf(MarkdownBlock.Paragraph("2026 was the year")), Markdown.blocks("2026 was the year"))
        assertEquals(listOf(MarkdownBlock.Paragraph("3.14 is pi")), Markdown.blocks("3.14 is pi"))
    }

    @Test
    fun inlineSyntaxSurvivesTheSplit() {
        assertEquals(
            listOf(MarkdownBlock.Bullet(0, "**bold** and `code` and [link](https://x.test)")),
            Markdown.blocks("- **bold** and `code` and [link](https://x.test)"),
        )
    }

    @Test
    fun fencedCodeKeepsLanguageAndWhitespace() {
        assertEquals(
            listOf(MarkdownBlock.Code("swift", "let x = 1\n    indented")),
            Markdown.blocks("```swift\nlet x = 1\n    indented\n```"),
        )
    }

    @Test
    fun fenceWithoutLanguage() {
        assertEquals(listOf(MarkdownBlock.Code(null, "plain")), Markdown.blocks("```\nplain\n```"))
    }

    @Test
    fun unclosedFenceRunsToTheEnd() {
        assertEquals(
            listOf(MarkdownBlock.Paragraph("here:"), MarkdownBlock.Code("py", "print(1)")),
            Markdown.blocks("here:\n```py\nprint(1)"),
        )
    }

    @Test
    fun fenceContentIsNotReparsed() {
        assertEquals(
            listOf(MarkdownBlock.Code(null, "# not a heading\n- not a bullet")),
            Markdown.blocks("```\n# not a heading\n- not a bullet\n```"),
        )
    }

    @Test
    fun quote() {
        assertEquals(listOf(MarkdownBlock.Quote("quoted")), Markdown.blocks("> quoted"))
    }

    @Test
    fun consecutiveQuoteLinesFormOneQuote() {
        assertEquals(listOf(MarkdownBlock.Quote("a\nb")), Markdown.blocks("> a\n> b"))
        assertEquals(
            listOf(MarkdownBlock.Quote("a"), MarkdownBlock.Quote("b")),
            Markdown.blocks("> a\n\n> b"),
        )
    }

    @Test
    fun unblankedLinesContinueTheListItem() {
        assertEquals(
            listOf(MarkdownBlock.Bullet(0, "one\nmore of one"), MarkdownBlock.Ordered(0, 2, "two\nmore of two")),
            Markdown.blocks("- one\n  more of one\n2. two\n   more of two"),
        )
        assertEquals(
            listOf(MarkdownBlock.Bullet(0, "one"), MarkdownBlock.Paragraph("after a blank")),
            Markdown.blocks("- one\n\nafter a blank"),
        )
    }

    @Test
    fun lineAfterAHeadingOrParagraphIsNotAListContinuation() {
        assertEquals(
            listOf(MarkdownBlock.Heading(1, "T"), MarkdownBlock.Paragraph("body")),
            Markdown.blocks("# T\nbody"),
        )
    }

    @Test
    fun brInTableCellsBecomesALineBreak() {
        val src = "| A | B |\n| --- | --- |\n| x<br>y | p<BR/>q<br />r |"
        assertEquals(
            listOf(MarkdownBlock.Table(listOf("A", "B"), listOf(listOf("x\ny", "p\nq\nr")))),
            Markdown.blocks(src),
        )
    }

    @Test
    fun horizontalRules() {
        assertEquals(listOf(MarkdownBlock.Rule), Markdown.blocks("---"))
        assertEquals(listOf(MarkdownBlock.Rule), Markdown.blocks("***"))
        assertEquals(listOf(MarkdownBlock.Rule), Markdown.blocks("___"))
    }

    @Test
    fun ruleNeedsThreeAndNothingElse() {
        assertEquals(listOf(MarkdownBlock.Paragraph("--")), Markdown.blocks("--"))
        assertEquals(listOf(MarkdownBlock.Paragraph("-- dashes --")), Markdown.blocks("-- dashes --"))
    }

    @Test
    fun crlfDoesNotCreatePhantomBlocks() {
        assertEquals(
            listOf(MarkdownBlock.Paragraph("one\ntwo")),
            Markdown.blocks("one\r\ntwo"),
        )
        assertEquals(
            listOf(MarkdownBlock.Code(null, "one\ntwo")),
            Markdown.blocks("```\r\none\r\ntwo\r\n```"),
        )
    }

    @Test
    fun partialInputAlwaysRendersSomething() {
        listOf("#", "# ", "# Head", "- ", "- it", "**bo", "```", "```sw\nlet", "[link](htt").forEach {
            assertTrue(Markdown.blocks(it).isNotEmpty(), "dropped everything for $it")
        }
    }

    @Test
    fun noPrefixOfAReplyLosesCharacters() {
        val reply = "# Result\n\nRan **two** checks:\n\n- `pnpm test` passed\n- `pnpm lint` passed\n\n```sh\npnpm test\n```\n\n> nothing else to report"
        for (length in 1..reply.length) {
            val partial = reply.take(length)
            val rendered = Markdown.blocks(partial).joinToString(separator = "", transform = ::text)
            val sent = partial.filter { !it.isWhitespace() && it !in "#->`*_" }
            val shown = rendered.filter { !it.isWhitespace() && it !in "#->`*_" }
            assertEquals(sent, shown, "lost content at $length characters")
        }
    }

    @Test
    fun nestedLongFenceIgnoresInnerThreeBacktickFence() {
        val src = "````md\n```kotlin\nval x = 1\n```\n````"
        assertEquals(
            listOf(MarkdownBlock.Code("md", "```kotlin\nval x = 1\n```")),
            Markdown.blocks(src),
        )
    }

    @Test
    fun escapedPipesStayInsideTableCell() {
        val src = "| Key | Value |\n| --- | --- |\n| a \\| b | c |"
        assertEquals(
            listOf(MarkdownBlock.Table(listOf("Key", "Value"), listOf(listOf("a | b", "c")))),
            Markdown.blocks(src),
        )
    }

    private fun text(block: MarkdownBlock): String = when (block) {
        is MarkdownBlock.Paragraph -> block.text
        is MarkdownBlock.Bullet -> block.text
        is MarkdownBlock.Ordered -> block.number.toString() + block.text
        is MarkdownBlock.Heading -> block.text
        is MarkdownBlock.Code -> block.language.orEmpty() + block.text
        is MarkdownBlock.Quote -> block.text
        is MarkdownBlock.Table -> (block.headers + block.rows.flatten()).joinToString("")
        MarkdownBlock.Rule -> ""
    }

    @Test
    fun aLineAllInBoldOpensASectionAsAHeadingDoes() {
        fun opens(source: String) = Markdown.opensSection(Markdown.blocks(source).single())
        assertTrue(opens("**3. 谷歌开源了新模型**"))
        assertTrue(opens("### 标题"))
        assertTrue(!opens("**注意** 后面还有正文"))
        assertTrue(!opens("**一** 和 **二**"))
    }
}
