package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.unit.Dp
import com.openmausbot.companion.storage.AppLanguage
import java.util.Locale
import kotlinx.coroutines.delay
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.LinkInteractionListener
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.R
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.Markdown
import com.openmausbot.companion.core.MarkdownBlock

/**
 * Bot replies, rendered — the port of `ios/App/MarkdownText.swift`.
 *
 * `Markdown.blocks` (`:core`) does the splitting; this draws each block and hands
 * the inline run to [InlineMarkdown], which knows emphasis, code spans,
 * strikethrough and links. Links are tappable, which is most of why this is worth
 * doing at all — a reply full of sources was otherwise a wall of bracketed URLs.
 *
 * Only bot messages get this. The desktop makes the same split: what you typed is
 * shown as you typed it, because markdown you did not intend is worse than
 * markdown you did.
 */
@Composable
fun MarkdownText(
    source: String,
    modifier: Modifier = Modifier,
    /**
     * Draws a caret after the last block. The streaming bubble sets this so the
     * live reply and the settled one are the same view with the same layout — a
     * caret bolted on outside would sit on its own line the moment the reply ends
     * in a list item.
     */
    caret: Boolean = false,
    /**
     * Where a tapped link goes. Null hands every link to the system; a chat
     * supplies this so a bot's desktop path is fetched through the computer
     * instead of handed to a browser that cannot reach it.
     */
    openLink: ((String) -> Unit)? = null,
    textDecoration: TextDecoration? = null,
) {
    val blocks = remember(source) { Markdown.blocks(source) }
    CompositionLocalProvider(
        LocalLinkOpener provides openLink,
        LocalMarkdownTextDecoration provides textDecoration,
    ) {
        Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            blocks.forEachIndexed { index, block ->
                val opensSection = index > 0 && Markdown.opensSection(block)
                Box(if (opensSection) Modifier.padding(top = 10.dp) else Modifier) {
                    MarkdownBlockView(block, tail = caret && index == blocks.lastIndex)
                }
            }
        }
    }
}

/** The opener [MarkdownText] was given, reachable from every block's inline run. */
private val LocalLinkOpener = compositionLocalOf<((String) -> Unit)?> { null }
private val LocalMarkdownTextDecoration = compositionLocalOf<TextDecoration?> { null }

@Composable
private fun MarkdownBlockView(block: MarkdownBlock, tail: Boolean) {
    val muted = secondaryTint
    val chatFontSize = LocalChatFontSize.current
    val textDecoration = LocalMarkdownTextDecoration.current
    val linkInlineContent = rememberLinkInlineContent(markdownLinkColor())
    val bodyStyle = MaterialTheme.typography.bodyLarge.copy(
        fontSize = chatFontSize.fontSp.sp,
        lineHeight = chatFontSize.lineHeightSp.sp,
        textDecoration = textDecoration,
    )
    when (block) {
        is MarkdownBlock.Paragraph ->
            Text(inline(block.text, tail, muted), style = bodyStyle, inlineContent = linkInlineContent)

        is MarkdownBlock.Heading ->
            // Three sizes, not six. A chat bubble is not a document, and an h4
            // that looks exactly like body text is a heading that failed.
            Text(
                text = inline(block.text, tail, muted),
                fontSize = when {
                    block.level <= 1 -> 21.sp
                    block.level == 2 -> 19.sp
                    else -> 17.sp
                },
                fontWeight = FontWeight.SemiBold,
                textDecoration = textDecoration,
                inlineContent = linkInlineContent,
                modifier = Modifier.padding(top = 2.dp),
            )

        is MarkdownBlock.Bullet -> MarkerRow("•".takeUnless { Markdown.bringsOwnMark(block.text) }, block.indent, block.text, tail, muted, linkInlineContent)

        is MarkdownBlock.Ordered -> MarkerRow("${block.number}.", block.indent, block.text, tail, muted, linkInlineContent)

        is MarkdownBlock.Quote ->
            Row(
                modifier = Modifier.height(IntrinsicSize.Min),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    Modifier
                        .width(3.dp)
                        .fillMaxHeight()
                        .background(muted.copy(alpha = 0.4f), RoundedCornerShape(1.5.dp)),
                )
                Text(inline(block.text, tail, muted), style = bodyStyle, color = muted, inlineContent = linkInlineContent)
            }

        is MarkdownBlock.Code -> MarkdownCodeBlock(
            language = block.language,
            text = block.text,
            tail = tail,
            muted = muted,
        )

        is MarkdownBlock.Table -> MarkdownTableBlock(
            headers = block.headers,
            rows = block.rows,
            muted = muted,
        )

        MarkdownBlock.Rule -> HorizontalDivider(Modifier.padding(vertical = 2.dp))
    }
}

@Composable
private fun MarkdownCodeBlock(
    language: String?,
    text: String,
    tail: Boolean,
    muted: Color,
) {
    @Suppress("DEPRECATION")
    val clipboard = LocalClipboardManager.current
    val lang = LocalAppStrings.current.lang
    val chatFontSize = LocalChatFontSize.current
    val codeFontSp = (chatFontSize.fontSp - 2).coerceAtLeast(11)
    val codeLineHeightSp = (chatFontSize.lineHeightSp - 3).coerceAtLeast(16)
    var wrapped by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    var expanded by remember(language, text.take(40)) { mutableStateOf(false) }
    val lineCount = remember(text) { text.count { it == '\n' } + 1 }
    val collapsedPreviewLimit = 24
    val isLong = lineCount > collapsedPreviewLimit
    val displayText = remember(text, expanded, isLong) {
        if (!isLong || expanded) text else text.lineSequence().take(collapsedPreviewLimit).joinToString("\n")
    }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1500)
            copied = false
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerLowest)
            .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(12.dp)),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(MaterialTheme.colorScheme.surfaceContainerLow)
                .padding(horizontal = 10.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(
                text = language?.takeIf { it.isNotBlank() } ?: "code",
                style = MaterialTheme.typography.labelSmall.copy(
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    fontFamily = FontFamily.Monospace,
                ),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                text = lang.pick(en = "$lineCount lines", zh = "${lineCount} 行"),
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp),
                color = muted,
            )
            Spacer(Modifier.weight(1f))
            Box(
                modifier = Modifier
                    .heightIn(min = 36.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .clickable(role = Role.Button) { wrapped = !wrapped }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = if (wrapped) {
                        lang.pick(en = "Wrapped", zh = "已换行")
                    } else {
                        lang.pick(en = "Wrap", zh = "换行")
                    },
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Medium),
                    color = if (wrapped) MaterialTheme.colorScheme.primary else muted,
                )
            }
            Box(
                modifier = Modifier
                    .heightIn(min = 36.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .clickable(role = Role.Button) {
                        clipboard.setText(AnnotatedString(text))
                        copied = true
                    }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = if (copied) {
                        lang.pick(en = "Copied", zh = "已复制")
                    } else {
                        lang.pick(en = "Copy", zh = "复制")
                    },
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Medium),
                    color = if (copied) AppColors.status.success else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
        HorizontalDivider(color = AppColors.hairline)
        Text(
            text = buildAnnotatedString {
                append(displayText)
                appendCaret(tail, muted)
            },
            style = MaterialTheme.typography.bodyMedium.copy(
                fontSize = codeFontSp.sp,
                lineHeight = codeLineHeightSp.sp,
                fontFamily = FontFamily.Monospace,
            ),
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier
                .fillMaxWidth()
                .then(if (wrapped) Modifier else Modifier.horizontalScroll(rememberScrollState()))
                .padding(horizontal = 12.dp, vertical = 10.dp),
        )
        if (isLong) {
            HorizontalDivider(color = AppColors.hairline.copy(alpha = 0.6f))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 36.dp)
                    .clickable(role = Role.Button) { expanded = !expanded }
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(
                    text = if (expanded) {
                        lang.pick(en = "Show first $collapsedPreviewLimit lines", zh = "仅显示前 $collapsedPreviewLimit 行")
                    } else {
                        lang.pick(en = "Show all $lineCount lines", zh = "显示全部 $lineCount 行")
                    },
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 11.sp, fontWeight = FontWeight.Medium),
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}

@Composable
internal fun MarkdownTableBlock(
    headers: List<String>,
    rows: List<List<String>>,
    muted: Color,
    openLink: ((String) -> Unit)? = null,
) {
    if (openLink != null) {
        CompositionLocalProvider(LocalLinkOpener provides openLink) {
            MarkdownTableBlockBody(headers = headers, rows = rows, muted = muted)
        }
    } else {
        MarkdownTableBlockBody(headers = headers, rows = rows, muted = muted)
    }
}

@Composable
private fun MarkdownTableBlockBody(
    headers: List<String>,
    rows: List<List<String>>,
    muted: Color,
) {
    val linkInlineContent = rememberLinkInlineContent(markdownLinkColor())
    val chatFontSize = LocalChatFontSize.current
    val tableFontSp = (chatFontSize.fontSp - 2).coerceAtLeast(11)
    val tableLineHeightSp = (chatFontSize.lineHeightSp - 3).coerceAtLeast(16)
    val colCount = headers.size.coerceAtLeast(1)
    val colWidths = remember(headers, rows, tableFontSp) {
        List(colCount) { col ->
            val maxUnits = maxOf(
                displayWidthUnits(headers.getOrElse(col) { "" }),
                rows.maxOfOrNull { displayWidthUnits(it.getOrElse(col) { "" }) } ?: 0,
            )
            (maxUnits * (tableFontSp * 0.65f).toInt().coerceAtLeast(8) + 28).coerceIn(84, 240).dp
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MaterialTheme.colorScheme.surface)
            .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(12.dp))
            .horizontalScroll(rememberScrollState()),
    ) {
        Column(modifier = Modifier.width(IntrinsicSize.Max)) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh),
            ) {
                headers.forEachIndexed { col, header ->
                    Text(
                        text = inline(header, tail = false, muted = muted),
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontSize = tableFontSp.sp,
                            lineHeight = tableLineHeightSp.sp,
                            fontWeight = FontWeight.SemiBold,
                        ),
                        color = MaterialTheme.colorScheme.onSurface,
                        inlineContent = linkInlineContent,
                        modifier = Modifier
                            .width(colWidths[col])
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                    )
                }
            }
            HorizontalDivider(color = AppColors.hairline)
            rows.forEachIndexed { rowIdx, row ->
                val zebraBg = if (rowIdx % 2 == 1) {
                    MaterialTheme.colorScheme.surfaceContainerLow
                } else {
                    Color.Transparent
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(zebraBg),
                ) {
                    for (col in 0 until colCount) {
                        Text(
                            text = inline(row.getOrElse(col) { "" }, tail = false, muted = muted),
                            style = MaterialTheme.typography.bodySmall.copy(
                                fontSize = tableFontSp.sp,
                                lineHeight = tableLineHeightSp.sp,
                            ),
                            color = MaterialTheme.colorScheme.onSurface,
                            inlineContent = linkInlineContent,
                            modifier = Modifier
                                .width(colWidths[col])
                                .padding(horizontal = 12.dp, vertical = 8.dp),
                        )
                    }
                }
                if (rowIdx < rows.lastIndex) {
                    HorizontalDivider(color = AppColors.hairline.copy(alpha = 0.5f))
                }
            }
        }
    }
}

private val TABLE_LINK_REGEX = Regex("""\[([^\]]+)]\([^)]+\)""")

private fun displayWidthUnits(raw: String): Int {
    return raw.replace(TABLE_LINK_REGEX, "$1").lines().maxOf { line ->
        line.sumOf { ch -> if (ch.code >= 0x1100) 2 else 1 }
    }
}

@Composable
private fun MarkerRow(
    /** Null when the text brings its own mark. */
    symbol: String?,
    indent: Int,
    text: String,
    tail: Boolean,
    muted: Color,
    linkInlineContent: Map<String, InlineTextContent>,
) {
    val chatFontSize = LocalChatFontSize.current
    val bodyStyle = MaterialTheme.typography.bodyLarge.copy(
        fontSize = chatFontSize.fontSp.sp,
        lineHeight = chatFontSize.lineHeightSp.sp,
        textDecoration = LocalMarkdownTextDecoration.current,
    )
    Row(
        modifier = Modifier.padding(start = (indent * 14).dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (symbol != null) Text(
            text = symbol,
            style = bodyStyle,
            color = muted,
            modifier = Modifier.widthIn(min = 16.dp),
        )
        Text(inline(text, tail, muted), style = bodyStyle, inlineContent = linkInlineContent)
    }
}

private const val INLINE_EYE_ID = "link-eye"
private const val INLINE_DOWNLOAD_ID = "link-download"

private val PREVIEWABLE_EXTENSIONS = setOf(
    "html", "htm", "md", "markdown", "pdf", "txt", "json", "xml", "yaml", "yml",
    "toml", "ini", "cfg", "conf", "log", "csv", "tsv", "rtf",
    "kt", "kts", "java", "ts", "tsx", "js", "jsx", "py", "rb", "go", "rs",
    "c", "cpp", "h", "hpp", "cs", "swift", "sh", "bash", "zsh", "ps1", "sql",
    "css", "scss", "less", "vue", "svelte", "php", "r", "dart", "lua", "pl",
    "ex", "exs", "clj", "scala", "gradle", "properties", "env",
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico", "avif",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp",
)

/** Empty for a path that ends in a slash. */
private fun linkedFileName(path: String): String =
    path.substringAfterLast('/').substringAfterLast('\\').replace(LINE_SUFFIX, "")

private val LINE_SUFFIX = Regex(""":\d+(?:[:-]\d+)?$""")

internal fun isPreviewableDesktopFile(path: String): Boolean {
    val ext = linkedFileName(path).substringAfterLast('.', "").lowercase(Locale.ROOT)
    return ext in PREVIEWABLE_EXTENSIONS
}

@Composable
private fun markdownLinkColor(): Color {
    val isDark = MaterialTheme.colorScheme.background.luminance() < 0.5f
    return if (isDark) Color(0xFF7DC0FF) else Color(0xFF005BBC)
}

@Composable
private fun rememberLinkInlineContent(linkColor: Color): Map<String, InlineTextContent> =
    remember(linkColor) {
        val placeholder = Placeholder(
            width = 14.sp,
            height = 12.sp,
            placeholderVerticalAlign = PlaceholderVerticalAlign.Center,
        )
        mapOf(
            INLINE_EYE_ID to InlineTextContent(placeholder) {
                Box(
                    modifier = Modifier.padding(start = 2.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_eye),
                        contentDescription = null,
                        tint = linkColor,
                        modifier = Modifier.size(12.dp),
                    )
                }
            },
            INLINE_DOWNLOAD_ID to InlineTextContent(placeholder) {
                Box(
                    modifier = Modifier.padding(start = 2.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_download),
                        contentDescription = null,
                        tint = linkColor,
                        modifier = Modifier.size(12.dp),
                    )
                }
            },
        )
    }

@Composable
private fun inline(text: String, tail: Boolean, muted: Color): AnnotatedString {
    val linkColor = markdownLinkColor()
    val inlineCodeBg = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
    val opener = LocalLinkOpener.current
    val spans = remember(text) { InlineMarkdown.parse(text) }
    return buildAnnotatedString {
        for (span in spans) {
            val isCode = InlineStyle.CODE in span.styles
            val style = SpanStyle(
                fontWeight = if (InlineStyle.BOLD in span.styles) FontWeight.Bold else null,
                fontStyle = if (InlineStyle.ITALIC in span.styles) FontStyle.Italic else null,
                fontFamily = if (isCode) FontFamily.Monospace else null,
                background = if (isCode) inlineCodeBg else Color.Unspecified,
                textDecoration = if (InlineStyle.STRIKE in span.styles) TextDecoration.LineThrough else null,
            )
            // An empty destination is a legal link (`[x]()`), but there is
            // nothing to open — render the label and leave it inert rather than
            // handing the UriHandler a blank URI.
            val url = span.link?.takeIf { it.isNotBlank() }
            if (url == null) {
                withStyle(style) { append(span.text) }
            } else {
                val resolved = LocalMessageLink.resolve(url)
                if (resolved == null || (opener == null && resolved !is LocalMessageLink.Web)) {
                    withStyle(style) { append(span.text) }
                } else {
                    withLink(
                        LinkAnnotation.Url(
                            url,
                            TextLinkStyles(
                                style = style.copy(
                                    color = linkColor,
                                    textDecoration = TextDecoration.Underline,
                                ),
                            ),
                            // With an opener the UriHandler is never consulted.
                            linkInteractionListener = opener?.let { open -> LinkInteractionListener { open(url) } },
                        ),
                    ) {
                        append(span.text)
                        if (resolved is LocalMessageLink.DesktopFile && '.' in linkedFileName(resolved.path)) {
                            appendInlineContent(
                                id = if (isPreviewableDesktopFile(resolved.path)) INLINE_EYE_ID else INLINE_DOWNLOAD_ID,
                                alternateText = " ",
                            )
                        }
                    }
                }
            }
        }
        appendCaret(tail, muted)
    }
}

/**
 * A figure space then a block, so the caret sits off the last glyph rather than
 * touching it. It does not blink, deliberately — a caret that blinks twice and
 * stops looks more broken than one that never blinks.
 */
private fun androidx.compose.ui.text.AnnotatedString.Builder.appendCaret(tail: Boolean, muted: Color) {
    if (!tail) return
    withStyle(SpanStyle(color = muted)) { append(" ▍") }
}
