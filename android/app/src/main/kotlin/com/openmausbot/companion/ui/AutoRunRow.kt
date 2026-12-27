package com.openmausbot.companion.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ElevatedButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SmallFloatingActionButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.TranscriptBlock
import com.openmausbot.companion.core.UiLanguage

/** The turns the person did not start, on one row; while the last of them runs or waits, with what it is saying. */
@Composable
internal fun AutoRunRow(
    block: TranscriptBlock.AutoRun,
    open: Boolean,
    newest: Boolean,
    working: Boolean,
    waiting: Boolean,
    lang: UiLanguage,
    onClick: () -> Unit,
) {
    val live = newest && working
    val needsYou = newest && waiting
    val said = block.blocks.lastOrNull { it is TranscriptBlock.Assistant || it is TranscriptBlock.Letter } as? TranscriptBlock.Assistant
    Surface(
        color = if (needsYou) AppColors.status.warningContainer else Color.Transparent,
        contentColor = if (needsYou) AppColors.status.onWarningContainer else secondaryTint,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier
                .clickable(role = Role.Button, onClick = onClick)
                .semantics { stateDescription = if (open) lang.pick(en = "Expanded", zh = "已展开") else lang.pick(en = "Collapsed", zh = "已收起") }
                .heightIn(min = MIN_TOUCH_TARGET)
                .padding(horizontal = if (needsYou) 8.dp else 0.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    if (live) CircularProgressIndicator(modifier = Modifier.size(13.dp), strokeWidth = 1.5.dp)
                    Text(
                        if (live) lang.pick(en = "Handling message ${block.count}", zh = "正在处理第 ${block.count} 条消息")
                        else lang.pick(en = "Messages handled: ${block.count}", zh = "自动处理了 ${block.count} 条消息"),
                        style = MaterialTheme.typography.labelLarge,
                    )
                }
                if (block.earlier > 0 && !open) {
                    Text(
                        lang.pick(en = "Earlier replies inside: ${block.earlier}", zh = "内有较早的回复 ${block.earlier} 条"),
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                if (said != null && (live || needsYou) && !open) {
                    Text(
                        Spaces.stripMarkdown(said.text.take(600)),
                        style = MaterialTheme.typography.bodySmall,
                        maxLines = if (needsYou) 4 else 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Icon(
                imageVector = if (open) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
internal fun JumpToEnd(newReply: Boolean, lang: UiLanguage, modifier: Modifier, onClick: () -> Unit) {
    if (newReply) {
        ElevatedButton(onClick = onClick, border = BorderStroke(1.dp, AppColors.hairline), modifier = modifier) {
            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(lang.pick(en = "New reply", zh = "有新回复"))
        }
    } else {
        SmallFloatingActionButton(onClick = onClick, modifier = modifier) {
            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = lang.pick(en = "Jump to bottom", zh = "回到底部"))
        }
    }
}
