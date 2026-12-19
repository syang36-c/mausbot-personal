package com.openmausbot.companion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.bylineLabel
import com.openmausbot.companion.core.localizedTitle
import com.openmausbot.companion.core.isClosed
import com.openmausbot.companion.core.isArchived
import com.openmausbot.companion.core.isSnoozed
import com.openmausbot.companion.core.isWaitingOnTeammate
import com.openmausbot.companion.core.isWorking
import com.openmausbot.companion.core.listStamp
import java.util.Locale

/** The quiet status under a title: waiting states are never painted as work.
 * The queued flag is client state the harness reports out-of-band. */
internal fun BotTask.runtimeState(queued: Boolean = false): ThreadRuntime? = when {
    activity == "waiting-on-you" -> ThreadRuntime.WaitingOnYou
    isWaitingOnTeammate -> ThreadRuntime.WaitingOnTeammate
    isWorking -> ThreadRuntime.Working
    activity == "queued" || queued -> ThreadRuntime.Queued
    else -> null
}

internal enum class ThreadRuntime(private val en: String, private val zh: String) {
    WaitingOnYou("Waiting on you", "等你回复"),
    WaitingOnTeammate("Waiting on teammate", "等队友"),
    Working("Working", "工作中"),
    Queued("Queued", "排队中");

    fun label(lang: UiLanguage): String = lang.pick(en = en, zh = zh)
}

/** Shared by Home and the thread picker, with status taken from this thread alone. */
@Composable
internal fun BotThreadRow(
    task: BotTask,
    selected: Boolean = false,
    modifier: Modifier = Modifier,
    now: Long = System.currentTimeMillis(),
    /** The thread is holding a queued send, from the client's queue state.
     * The harness reports this out-of-band; the activity string never says
     * it, so the row derives it here rather than parsing activity. */
    queued: Boolean = false,
    lang: UiLanguage = UiLanguage.EN,
) {
    val runtime = task.runtimeState(queued)
    val snoozed = task.isSnoozed(now)
    val dimmed = (task.isClosed || task.isArchived || snoozed) && runtime == null && task.unread != true
    val foldedState = when {
        task.isClosed -> lang.pick(en = "Closed", zh = "已关闭")
        task.isArchived -> lang.pick(en = "Archived", zh = "已归档")
        snoozed -> lang.pick(en = "Snoozed", zh = "已稍后提醒")
        else -> null
    }
    Row(
        modifier = modifier
            .fillMaxWidth()
            .semantics(mergeDescendants = true) {
                this.selected = selected
                if (dimmed) foldedState?.let { stateDescription = it }
            }
            .padding(vertical = 3.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val resolvedTitle = if (task.title.isBlank()) {
            lang.pick(en = "Untitled", zh = "未命名")
        } else {
            task.localizedTitle(lang)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(
                text = resolvedTitle,
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (task.unread == true) FontWeight.SemiBold else FontWeight.Normal,
                color = if (dimmed) secondaryTint else MaterialTheme.colorScheme.onSurface,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (runtime != null || task.unread == true) {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (runtime != null) {
                        Text(
                            text = runtime.label(lang),
                            style = MaterialTheme.typography.labelMedium,
                            color = when (runtime) {
                                ThreadRuntime.WaitingOnYou -> MaterialTheme.colorScheme.error
                                ThreadRuntime.WaitingOnTeammate, ThreadRuntime.Queued -> secondaryTint
                                ThreadRuntime.Working -> MaterialTheme.colorScheme.primary
                            },
                        )
                    }
                    if (task.unread == true) {
                        Text(
                            lang.pick(en = "Unread", zh = "未读"),
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }
            }
            val byline = listOfNotNull(
                RelativeStamp.updated(
                    task.listStamp,
                    locale = if (lang == UiLanguage.ZH) Locale.SIMPLIFIED_CHINESE else Locale.getDefault(),
                ).takeIf { it.isNotEmpty() },
                lang.pick(en = "Pinned", zh = "已置顶").takeIf { task.pinned == true },
                task.bylineLabel(now, lang),
            ).joinToString(" · ")
            if (byline.isNotEmpty()) {
                Text(
                    byline,
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (selected) {
            Icon(
                Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(20.dp),
            )
        }
    }
}
