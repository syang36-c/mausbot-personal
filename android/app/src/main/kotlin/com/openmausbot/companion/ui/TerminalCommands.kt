package com.openmausbot.companion.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.ExternalAgentCommand
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalSubagent
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage

private const val LOW_CONTEXT = 20
private const val PRINT_POLLS = 5

/** What a terminal's program takes. While it works, only what goes in the box can be picked. */
@Composable
internal fun TerminalCommandList(
    commands: List<ExternalAgentCommand>,
    working: Boolean,
    lang: UiLanguage,
    onPick: (ExternalAgentCommand) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .chromeSheet(cornerRadius = 16.dp)
            .clip(RoundedCornerShape(16.dp)),
    ) {
        if (working && commands.any { it.tap != "fill" }) {
            Text(
                text = lang.pick(en = "It's busy; pick these once it stops", zh = "它正在忙，停下后再用"),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
                modifier = Modifier.padding(start = 14.dp, end = 14.dp, top = 10.dp, bottom = 2.dp),
            )
        }
        LazyColumn(state = remember(commands) { LazyListState() }, contentPadding = PaddingValues(vertical = 4.dp)) {
            items(commands) { command ->
                val enabled = !working || command.tap == "fill"
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = enabled, role = Role.Button) { onPick(command) }
                        .alpha(if (enabled) 1f else 0.38f)
                        .heightIn(min = MIN_TOUCH_TARGET)
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.Center,
                ) {
                    Text(
                        text = command.label,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (command.about.isNotEmpty()) {
                        Text(
                            text = command.about,
                            style = MaterialTheme.typography.bodySmall,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}

/** The line under a terminal's title. A null [onModel] or [onContext] only shows the value. */
@Composable
internal fun TerminalStatusLine(
    model: String?,
    contextLeft: Int?,
    subagents: List<ExternalSubagent>,
    lang: UiLanguage,
    onModel: (() -> Unit)?,
    onContext: (() -> Unit)?,
    onSubagents: () -> Unit,
) {
    val alone = model == null && contextLeft == null
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        if (model != null) StatusPart(model, secondaryTint, onModel)
        if (model != null && contextLeft != null) {
            Text(" · ", style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        }
        if (contextLeft != null) {
            StatusPart(
                lang.pick(en = "$contextLeft% left", zh = "还剩 $contextLeft%"),
                if (contextLeft <= LOW_CONTEXT) AppColors.status.warning else secondaryTint,
                onContext,
            )
        }
        if (subagents.isNotEmpty()) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .padding(start = if (alone) 0.dp else 16.dp)
                    .clickable(role = Role.Button, onClick = onSubagents)
                    .heightIn(min = MIN_TOUCH_TARGET),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    Spaces.subagentLine(subagents, lang),
                    style = MaterialTheme.typography.bodyMedium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = alone),
                )
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
            }
        }
    }
}

@Composable
private fun StatusPart(text: String, color: Color, onClick: (() -> Unit)?) {
    Row(
        modifier = Modifier
            .clickable(enabled = onClick != null, role = Role.Button) { onClick?.invoke() }
            .heightIn(min = MIN_TOUCH_TARGET),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = color, maxLines = 1)
    }
}

/** Follows the screen after a command: one that neither opens a menu nor starts work has only printed there. */
internal class PrintWatch(private val before: String?) {
    private var last = before
    private var polls = 0

    /** Whether the answer is on the screen; null while that is not settled. */
    fun printed(detail: ExternalAgentDetail): Boolean? {
        if (detail.choices.isNotEmpty()) return false
        val still = detail.screenText == last
        last = detail.screenText
        polls++
        val printed = last != before && detail.agent.attention != "working"
        return printed.takeIf { polls >= PRINT_POLLS || (printed && still) }
    }
}
