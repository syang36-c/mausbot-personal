package com.openmausbot.companion.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.CardBlock
import com.openmausbot.companion.core.Cards
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.PendingCard
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.MarkdownText
import com.openmausbot.companion.ui.RelativeStamp
import com.openmausbot.companion.ui.secondaryTint

private const val PREVIEW_LINES = 4

/** One thing to do: where it is from, what it says, its answers, and the three ways out. */
@Composable
internal fun ToDoCard(
    card: PendingCard,
    lang: UiLanguage,
    now: Long,
    onChoice: (String) -> Unit,
    onDone: () -> Unit,
    onTalk: () -> Unit,
    onDrop: () -> Unit,
    onOpenFile: () -> Unit,
) {
    val openLink = cardLinkOpener(onOpenFile)
    val (links, body) = remember(card.blocks) { card.blocks.partition { it.kind == "links" } }
    val plain = remember(body) { Cards.plain(body) }
    var expanded by rememberSaveable(card.id) { mutableStateOf(false) }
    // Null until the preview has been laid out once: a text that fits is shown whole and formatted.
    var overflows by remember(plain) { mutableStateOf<Boolean?>(null) }
    Surface(
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surfaceContainer,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 5.dp),
    ) {
        Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                listOf(card.from, RelativeStamp.list(card.createdAt, now, lang = lang)).filter { it.isNotEmpty() }.joinToString(" · "),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(card.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, maxLines = 3, overflow = TextOverflow.Ellipsis)
            links.forEach { SourceLinks(it, openLink) }
            if (plain.isNotBlank()) {
                if (expanded || overflows == false) {
                    MarkdownText(Cards.markdown(body), openLink = openLink)
                } else {
                    Text(
                        plain,
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = PREVIEW_LINES,
                        overflow = TextOverflow.Ellipsis,
                        onTextLayout = { overflows = it.hasVisualOverflow },
                    )
                }
                if (expanded || overflows == true) {
                    Text(
                        if (expanded) lang.pick(en = "Less", zh = "收起") else lang.pick(en = "More", zh = "展开"),
                        style = MaterialTheme.typography.labelLarge,
                        color = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.clickable(role = Role.Button) { expanded = !expanded }.padding(vertical = 6.dp),
                    )
                }
            }
            card.choices.forEach { choice ->
                OutlinedButton(onClick = { onChoice(choice) }, shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Text(choice, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.weight(1f))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Button(onClick = onDone) { Text(lang.pick(en = "Done", zh = "办好了")) }
                TextButton(onClick = onTalk, Modifier.padding(start = 8.dp)) { Text(lang.pick(en = "Discuss", zh = "去聊")) }
                TextButton(onClick = onDrop) { Text(lang.pick(en = "Won't do", zh = "不办"), color = secondaryTint) }
            }
        }
    }
}

/** Something to learn or a day's news: one line, its whole text once tapped. */
@Composable
internal fun ReadingCard(card: PendingCard, open: Boolean, lang: UiLanguage, onToggle: () -> Unit, onClose: () -> Unit, onOpenFile: () -> Unit) {
    val news = card.kind == "news"
    // A news card holds every item of its issue, each followed by its sources.
    val items = card.blocks.count { it.kind == "links" }
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onToggle).heightIn(min = 48.dp).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                if (news) lang.pick(en = "News", zh = "新闻") else lang.pick(en = "Learn", zh = "要学的"),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
            )
            Text(
                if (news && items > 0) lang.pick(en = "${card.from} · $items items", zh = "${card.from} · $items 条") else card.title,
                style = MaterialTheme.typography.bodyLarge,
                maxLines = if (open) Int.MAX_VALUE else 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(vertical = 10.dp),
            )
            Icon(
                if (open) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = if (open) lang.pick(en = "Fold", zh = "收起") else lang.pick(en = "Open", zh = "展开"),
                tint = secondaryTint,
                modifier = Modifier.size(20.dp),
            )
        }
        if (open) {
            val openLink = cardLinkOpener(onOpenFile)
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                runs(card.blocks).forEach { run ->
                    if (run.first().kind == "links") run.forEach { SourceLinks(it, openLink) } else MarkdownText(Cards.markdown(run), openLink = openLink)
                }
                TextButton(onClick = onClose) { Text(lang.pick(en = "Close", zh = "关掉")) }
            }
        }
    }
}

/** The blocks cut wherever sources begin or end, so text between them stays one piece. */
private fun runs(blocks: List<CardBlock>): List<List<CardBlock>> = blocks.fold(emptyList()) { runs, block ->
    if (runs.isNotEmpty() && (runs.last().last().kind == "links") == (block.kind == "links")) runs.dropLast(1) + listOf(runs.last() + block)
    else runs + listOf(listOf(block))
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SourceLinks(block: CardBlock, openLink: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        block.parts.forEach { part ->
            val href = part.href ?: return@forEach
            AssistChip(onClick = { openLink(href) }, label = { Text("${part.text} ↗", maxLines = 1, overflow = TextOverflow.Ellipsis) })
        }
    }
}

/** The web opens in the browser; a file is on the computer, so its chat opens, which can fetch it. */
@Composable
private fun cardLinkOpener(onOpenFile: () -> Unit): (String) -> Unit {
    val uriHandler = LocalUriHandler.current
    return { href ->
        when (val target = LocalMessageLink.resolve(href)) {
            is LocalMessageLink.Web -> runCatching { uriHandler.openUri(target.url) }
            else -> onOpenFile()
        }
    }
}
