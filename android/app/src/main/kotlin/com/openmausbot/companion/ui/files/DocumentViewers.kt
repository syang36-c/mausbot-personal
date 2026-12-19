package com.openmausbot.companion.ui.files

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.DisableSelection
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalChatFontSize
import com.openmausbot.companion.ui.MausPalette
import com.openmausbot.companion.ui.secondaryTint

/**
 * Lazy line-numbered read-only code & text viewer with optional syntax coloring and line focus.
 */
@Composable
fun CodeDocumentView(
    text: String,
    extension: String,
    syntaxHighlight: Boolean,
    softWrap: Boolean,
    highlightLine: Int? = null,
    modifier: Modifier = Modifier,
) {
    val lines = remember(text) { text.replace("\r\n", "\n").replace("\r", "\n").split('\n') }
    val digits = remember(lines.size) { lines.size.toString().length.coerceAtLeast(2) }
    val gutterWidth = remember(digits) { (digits * 9 + 16).dp }
    val isDark = MaterialTheme.colorScheme.surface.luminance() < 0.5f
    val chatFontSize = LocalChatFontSize.current
    val fontSp = (chatFontSize.fontSp - 2).coerceAtLeast(11)
    val lineHeightSp = (chatFontSize.lineHeightSp - 3).coerceAtLeast(16)
    val listState = rememberLazyListState()
    val sharedHScroll = rememberScrollState()
    val highlightBg = MaterialTheme.colorScheme.primary.copy(alpha = 0.14f)

    LaunchedEffect(text, highlightLine) {
        val target = highlightLine?.takeIf { it in 1..lines.size } ?: return@LaunchedEffect
        listState.scrollToItem((target - 4).coerceAtLeast(0))
    }

    SelectionContainer(modifier = modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(vertical = 10.dp),
        ) {
            itemsIndexed(
                items = lines,
                key = { index, _ -> index },
                contentType = { _, _ -> "code-line" },
            ) { index, line ->
                val lineNumber = index + 1
                val isTarget = highlightLine == lineNumber
                val styled = remember(line, extension, syntaxHighlight, isDark) {
                    if (syntaxHighlight) {
                        CodeSyntaxHighlighter.highlightLine(line, extension, isDark)
                    } else {
                        null
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(if (isTarget) highlightBg else Color.Transparent)
                        .padding(vertical = 1.dp, horizontal = 8.dp),
                ) {
                    DisableSelection {
                        Text(
                            text = lineNumber.toString(),
                            style = MaterialTheme.typography.bodySmall.copy(
                                fontSize = (fontSp - 1).coerceAtLeast(10).sp,
                                lineHeight = lineHeightSp.sp,
                                fontFamily = FontFamily.Monospace,
                            ),
                            color = if (isTarget) MaterialTheme.colorScheme.primary else secondaryTint.copy(alpha = 0.65f),
                            fontWeight = if (isTarget) FontWeight.Bold else FontWeight.Normal,
                            textAlign = TextAlign.End,
                            modifier = Modifier
                                .width(gutterWidth)
                                .padding(end = 10.dp),
                        )
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .then(if (softWrap) Modifier else Modifier.horizontalScroll(sharedHScroll)),
                    ) {
                        val lineStyle = MaterialTheme.typography.bodyMedium.copy(
                            fontSize = fontSp.sp,
                            lineHeight = lineHeightSp.sp,
                            fontFamily = FontFamily.Monospace,
                        )
                        if (styled != null) {
                            Text(
                                text = styled,
                                style = lineStyle,
                                color = MaterialTheme.colorScheme.onSurface,
                                softWrap = softWrap,
                            )
                        } else {
                            Text(
                                text = line,
                                style = lineStyle,
                                color = MaterialTheme.colorScheme.onSurface,
                                softWrap = softWrap,
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * Vertical unified diff renderer designed for narrow mobile viewports (never split side-by-side).
 */
@Composable
fun UnifiedDiffView(
    diffText: String,
    softWrap: Boolean,
    modifier: Modifier = Modifier,
) {
    if (diffText.isBlank()) {
        val lang = LocalAppStrings.current.lang
        Box(modifier = modifier.fillMaxSize().padding(24.dp), contentAlignment = Alignment.Center) {
            Text(
                text = lang.pick(en = "No text changes in this diff.", zh = "此变更无文本差异。"),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
        return
    }
    val lines = remember(diffText) { diffText.replace("\r\n", "\n").replace("\r", "\n").split('\n') }
    val chatFontSize = LocalChatFontSize.current
    val fontSp = (chatFontSize.fontSp - 2).coerceAtLeast(11)
    val lineHeightSp = (chatFontSize.lineHeightSp - 3).coerceAtLeast(16)
    val sharedHScroll = rememberScrollState()
    val addedTint = Color(MausPalette.argb("green"))
    val removedTint = Color(MausPalette.argb("red"))
    val hunkTint = Color(MausPalette.argb("cyan"))
    val headerBg = MaterialTheme.colorScheme.surfaceContainerHigh

    SelectionContainer(modifier = modifier.fillMaxSize()) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(vertical = 8.dp),
        ) {
            itemsIndexed(
                items = lines,
                key = { index, _ -> index },
                contentType = { _, _ -> "diff-line" },
            ) { _, line ->
                val isFileHeader = line.startsWith("diff --git") ||
                    line.startsWith("index ") ||
                    line.startsWith("--- ") ||
                    line.startsWith("+++ ")
                val isHunk = line.startsWith("@@")
                val isAdded = line.startsWith("+") && !line.startsWith("+++")
                val isRemoved = line.startsWith("-") && !line.startsWith("---")

                val bg = when {
                    isAdded -> addedTint.copy(alpha = 0.14f)
                    isRemoved -> removedTint.copy(alpha = 0.14f)
                    isHunk -> hunkTint.copy(alpha = 0.10f)
                    isFileHeader -> headerBg
                    else -> Color.Transparent
                }
                val fg = when {
                    isAdded -> addedTint
                    isRemoved -> removedTint
                    isHunk -> hunkTint
                    isFileHeader -> secondaryTint
                    else -> MaterialTheme.colorScheme.onSurface
                }

                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(bg)
                        .then(if (softWrap) Modifier else Modifier.horizontalScroll(sharedHScroll))
                        .padding(horizontal = 12.dp, vertical = if (isHunk || isFileHeader) 4.dp else 1.dp),
                ) {
                    Text(
                        text = line,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontSize = fontSp.sp,
                            lineHeight = lineHeightSp.sp,
                            fontFamily = FontFamily.Monospace,
                            fontWeight = if (isHunk || isFileHeader) FontWeight.SemiBold else FontWeight.Normal,
                        ),
                        color = fg,
                        softWrap = softWrap,
                    )
                }
            }
        }
    }
}
