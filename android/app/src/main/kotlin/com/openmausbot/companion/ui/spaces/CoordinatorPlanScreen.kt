package com.openmausbot.companion.ui.spaces

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.CoordinatorPlan
import com.openmausbot.companion.core.CoordinatorRow
import com.openmausbot.companion.core.CoordinatorTaskState
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.coordinatorCounts
import com.openmausbot.companion.core.coordinatorRows
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MIN_TOUCH_TARGET
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.ScreenHeader
import com.openmausbot.companion.ui.hairline
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.launch

/** How `~/.config/herdr-core/coordinator.md` has a coordinator mark the choice it would take. */
private const val RECOMMENDED = "（推荐）"

@Composable
private fun openRows(repository: SpacesRepository, agent: ExternalAgent, lang: UiLanguage): Pair<CoordinatorPlan, List<CoordinatorRow>> {
    val snapshot by repository.snapshot.collectAsStateWithLifecycle()
    val plans by repository.coordinators.plans.collectAsStateWithLifecycle()
    val answers by repository.coordinators.answers.collectAsStateWithLifecycle()
    val plan = plans[agent.id] ?: CoordinatorPlan()
    val mine = answers[repository.coordinators.spaceKey(agent)].orEmpty()
    return plan to remember(agent, plan, mine, snapshot.agents, snapshot.spaces, lang) {
        coordinatorRows(agent, plan, mine, snapshot.agents, snapshot.spaces, lang)
    }
}

/** What waits for the person and what is being done, in one line over a coordinator's conversation; nothing while it has nothing open. */
@Composable
internal fun CoordinatorStrip(agent: ExternalAgent, lang: UiLanguage, onOpen: () -> Unit) {
    val repository = LocalCompanion.current.spacesRepository ?: return
    val rows = openRows(repository, agent, lang).second
    if (rows.isEmpty()) return
    val waits = rows.any { it.state == CoordinatorTaskState.DECIDE }
    Surface(
        color = if (waits) AppColors.status.warningContainer else MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = if (waits) AppColors.status.onWarningContainer else MaterialTheme.colorScheme.onSurface,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
    ) {
        Row(
            modifier = Modifier
                .clickable(role = Role.Button) {
                    repository.coordinators.openAtTop(agent.id)
                    onOpen()
                }
                .heightIn(min = MIN_TOUCH_TARGET)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                coordinatorCounts(rows, lang).ifEmpty { lang.pick(en = "Task list", zh = "任务清单") },
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, modifier = Modifier.size(18.dp))
        }
    }
}

/** A coordinator's open tasks: the questions, answered here, and who does the rest. */
@Composable
internal fun CoordinatorPlanScreen(agentId: String, onBack: () -> Unit, onOpenSession: (String) -> Unit, showBackButton: Boolean = true) {
    val environment = LocalCompanion.current
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val repository = environment.spacesRepository ?: return
    val snapshot by repository.snapshot.collectAsStateWithLifecycle()
    val agent = snapshot.agents.find { it.id == agentId }
    Column(Modifier.fillMaxSize().imePadding()) {
        val list = lang.pick(en = "Task list", zh = "任务清单")
        ScreenHeader(title = agent?.let { "${Spaces.title(it, lang)} · $list" } ?: list, onBack = onBack, showBackButton = showBackButton)
        if (agent == null) return@Column
        val (plan, rows) = openRows(repository, agent, lang)
        val place = repository.coordinators.placeIn(agentId)
        val sections = rows.groupBy { it.state }
        val scope = rememberCoroutineScope()
        val folds by repository.coordinators.folded.collectAsStateWithLifecycle()
        val folded = folds[repository.coordinators.spaceKey(agent)].orEmpty()
        val order = listOfNotNull("goal".takeIf { plan.goal.isNotEmpty() }) +
            sections.flatMap { (state, group) -> listOf(state.name) + if (state.name in folded) emptyList() else group.map { it.key } }
        // The list keeps the item on screen in place, which would put what comes in above it out of sight.
        DisposableEffect(order) {
            if (!place.canScrollBackward) place.requestScrollToItem(0)
            onDispose {}
        }
        val failed = rows.filter { it.answer?.failed != null }.map { it.key }
        LaunchedEffect(failed) {
            withFrameNanos {}
            val key = failed.lastOrNull() ?: return@LaunchedEffect
            if (place.layoutInfo.visibleItemsInfo.none { it.key == key && it.offset >= 0 }) place.animateScrollToItem(order.indexOf(key))
        }
        LazyColumn(
            state = place,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (plan.goal.isNotEmpty()) {
                item(key = "goal") { Text(plan.goal, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() }) }
            }
            if (rows.isEmpty()) {
                item(key = "nothing") {
                    Text(lang.pick(en = "Nothing is open", zh = "没有还没做完的事"), style = MaterialTheme.typography.bodyLarge, color = secondaryTint)
                }
            }
            for ((state, group) in sections) {
                item(key = state.name) {
                    GroupHeading(state, group.size, state.name in folded, lang) {
                        val unfolds = state.name in folded
                        repository.coordinators.fold(agent, state.name, !unfolds)
                        // What it held would come in under the edge of the screen.
                        if (unfolds) scope.launch {
                            withFrameNanos {}
                            val first = place.layoutInfo.visibleItemsInfo.find { it.key == group.first().key }
                            if (first == null || first.offset + first.size > place.layoutInfo.viewportEndOffset) place.animateScrollToItem(order.indexOf(state.name))
                        }
                    }
                }
                if (state.name !in folded) items(group, key = { it.key }) { row ->
                    TaskCard(
                        row = row,
                        lang = lang,
                        onOpen = row.worker?.let { worker -> { onOpenSession(worker.id) } },
                        onDraft = { text -> row.question?.let { repository.coordinators.draft(agent, it, text) } },
                        onReply = { text -> row.question?.let { repository.coordinators.reply(agent, it, text, lang) } },
                    )
                }
            }
        }
    }
}

/** A group's name and count; all of it folds the group to this line, unless the group is what needs the person. */
@Composable
private fun GroupHeading(state: CoordinatorTaskState, count: Int, folded: Boolean, lang: UiLanguage, onFold: () -> Unit) {
    val title = "${stateWord(state, lang)} $count"
    if (state == CoordinatorTaskState.DECIDE) {
        Text(title, style = MaterialTheme.typography.titleSmall, color = AppColors.status.warning, modifier = Modifier.padding(top = 12.dp).semantics { heading() })
        return
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onFold)
            .heightIn(min = MIN_TOUCH_TARGET)
            .semantics {
                heading()
                stateDescription = if (folded) lang.pick(en = "Collapsed", zh = "已折叠") else lang.pick(en = "Expanded", zh = "已展开")
            },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleSmall, color = secondaryTint)
        Icon(
            if (folded) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
    }
}

private fun stateWord(state: CoordinatorTaskState, lang: UiLanguage): String = when (state) {
    CoordinatorTaskState.DECIDE -> lang.pick(en = "Needs you", zh = "等你定")
    CoordinatorTaskState.INSTALL -> lang.pick(en = "To install", zh = "待安装")
    CoordinatorTaskState.DOING -> lang.pick(en = "Working", zh = "正在做")
    CoordinatorTaskState.UNCLEAR -> lang.pick(en = "No state", zh = "没写状态")
    CoordinatorTaskState.QUEUED -> lang.pick(en = "Queued", zh = "排队")
    CoordinatorTaskState.DONE -> lang.pick(en = "Done", zh = "已完成")
}

/** Where its worker's state is not the task's own. */
private fun workerWord(row: CoordinatorRow, lang: UiLanguage): String? {
    val worker = row.worker?.takeIf { row.live } ?: return null
    val stopped = worker.attention == "done" || worker.attention == "error" || (worker.attention == "idle" && (worker.turn ?: 0) > 0)
    return when {
        worker.attention == "blocked" -> lang.pick(en = "A worker is waiting for you", zh = "工人在等你处理")
        row.state == CoordinatorTaskState.DOING && stopped -> lang.pick(en = "Stopped", zh = "停下了")
        else -> null
    }
}

@Composable
private fun TaskCard(row: CoordinatorRow, lang: UiLanguage, onOpen: (() -> Unit)?, onDraft: (String) -> Unit, onReply: (String) -> Unit) {
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = MaterialTheme.colorScheme.onSurface,
        shape = RoundedCornerShape(14.dp),
        border = BorderStroke(1.dp, AppColors.hairline),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .then(if (onOpen != null) Modifier.clickable(role = Role.Button, onClick = onOpen) else Modifier)
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Text(row.name, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                val note = listOfNotNull(workerWord(row, lang), row.note).joinToString(" · ")
                if (note.isNotEmpty()) Text(note, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
                row.details?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 2.dp)) }
                row.worker?.let { worker ->
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        ProviderBadge(worker.program, size = 20.dp)
                        Text(
                            Spaces.title(worker, lang).takeIf { it != row.name }.orEmpty(),
                            style = MaterialTheme.typography.labelLarge,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint, modifier = Modifier.size(18.dp))
                    }
                }
            }
            if (row.question != null) QuestionAnswer(row, lang, onDraft, onReply)
        }
    }
}

@Composable
private fun QuestionAnswer(row: CoordinatorRow, lang: UiLanguage, onDraft: (String) -> Unit, onReply: (String) -> Unit) {
    val focus = LocalFocusManager.current
    fun reply(text: String) {
        focus.clearFocus()
        onReply(text)
    }
    Column(Modifier.padding(start = 14.dp, end = 14.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        row.question?.options?.forEach { option -> OptionButton(option, lang) { reply(option) } }
        var text by remember { mutableStateOf(row.answer?.draft.orEmpty()) }
        OutlinedTextField(
            value = text,
            onValueChange = {
                text = it
                onDraft(it)
            },
            placeholder = { Text(lang.pick(en = "Type your answer", zh = "输入你的回答")) },
            maxLines = 5,
            shape = RoundedCornerShape(12.dp),
            trailingIcon = {
                IconButton(onClick = { reply(text.trim()) }, enabled = text.isNotBlank()) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = lang.pick(en = "Send answer", zh = "发送回答"))
                }
            },
            modifier = Modifier.fillMaxWidth(),
        )
        row.answer?.failed?.let { failed ->
            Text(
                failed,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}

@Composable
private fun OptionButton(option: String, lang: UiLanguage, onClick: () -> Unit) {
    val recommended = option.endsWith(RECOMMENDED)
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(if (recommended) 1.5.dp else 1.dp, if (recommended) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET).padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(option.removeSuffix(RECOMMENDED), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            if (recommended) {
                Text(lang.pick(en = "Recommended", zh = "推荐"), style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}
