package com.openmausbot.companion.ui.spaces

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.ArchivedOverview
import com.openmausbot.companion.core.CoordinatorChoice
import com.openmausbot.companion.core.CoordinatorOverview
import com.openmausbot.companion.core.CoordinatorRow
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.OverviewItem
import com.openmausbot.companion.core.OverviewLeftover
import com.openmausbot.companion.core.OverviewRow
import com.openmausbot.companion.core.OverviewState
import com.openmausbot.companion.core.OverviewStep
import com.openmausbot.companion.core.OverviewTrouble
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.coordinatorChoice
import com.openmausbot.companion.core.coordinatorCounts
import com.openmausbot.companion.core.coordinatorRows
import com.openmausbot.companion.core.coordinatorUnread
import com.openmausbot.companion.core.coordinatorVerdict
import com.openmausbot.companion.core.drawn
import com.openmausbot.companion.core.leftoverWord
import com.openmausbot.companion.core.troubleWord
import com.openmausbot.companion.core.whyStopped
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.CenteredStatus
import com.openmausbot.companion.ui.FilePreviewItem
import com.openmausbot.companion.ui.FilePreviewSheet
import com.openmausbot.companion.ui.FilePreviews
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MIN_TOUCH_TARGET
import com.openmausbot.companion.ui.ScreenHeader
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

@Composable
private fun openRows(repository: SpacesRepository, agent: ExternalAgent, lang: UiLanguage): Pair<CoordinatorOverview, List<CoordinatorRow>> {
    val snapshot by repository.snapshot.collectAsStateWithLifecycle()
    val overviews by repository.coordinators.overviews.collectAsStateWithLifecycle()
    val answers by repository.coordinators.answers.collectAsStateWithLifecycle()
    val overview = overviews[agent.id] ?: CoordinatorOverview()
    val mine = answers[repository.coordinators.spaceKey(agent)].orEmpty()
    return overview to remember(overview, mine, snapshot.agents, lang) { coordinatorRows(overview, mine, snapshot.agents, lang) }
}

/** What waits for the person and what is being done, in one line over a coordinator's conversation; nothing while it has nothing in hand and its notes were read. */
@Composable
internal fun CoordinatorStrip(agent: ExternalAgent, lang: UiLanguage, onOpen: () -> Unit) {
    val repository = LocalCompanion.current.spacesRepository ?: return
    val (overview, rows) = openRows(repository, agent, lang)
    if (rows.isEmpty() && overview.leftover == null && overview.putAway == null && overview.archived == 0 && !overview.unread) return
    val waits = rows.any { it.task.state == OverviewState.DECIDE }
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
                coordinatorCounts(rows, overview, lang).ifEmpty { if (overview.unread) lang.pick(en = "The coordinator's notes could not be read", zh = "读不到总协调者记的任务") else lang.pick(en = "Tasks", zh = "任务") },
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, modifier = Modifier.size(18.dp))
        }
    }
}

/** What is opened over the list; [Job.from] is where a job goes back to. */
private sealed interface Opened {
    data class Job(val key: String, val from: Opened? = null) : Opened
    data class Stopped(val trouble: OverviewTrouble) : Opened
    data object Done : Opened
    data object Decisions : Opened
    data object Leftover : Opened
    data object Other : Opened
}

/** Up to this many things stand open, whatever they are part of. */
private const val FEW = 12

/** A second tap of a double tap must not answer the question that has come in the place of the first. */
private const val DOUBLE_TAP_MS = 500L

private fun isUndone(row: CoordinatorRow) = row.task.state != OverviewState.DONE && row.task.state != OverviewState.OTHER

/** What can be done from the page; each tells in [busy] and [failure] how it goes. */
internal class PlanActions(
    private val scope: CoroutineScope,
    private val desk: CoordinatorDesk,
    private val agent: ExternalAgent,
    val lang: UiLanguage,
    val openTerminal: (String) -> Unit,
) {
    var busy by mutableStateOf(false)
        private set
    var failure by mutableStateOf<String?>(null)
        private set

    private fun run(doing: suspend () -> String?) {
        if (busy) return
        busy = true
        failure = null
        scope.launch { try { failure = doing() } finally { busy = false } }
    }

    fun launch(doing: suspend () -> Unit) { scope.launch { doing() } }
    fun resume(rows: List<OverviewRow>) = run { desk.act(agent, "resume", rows.flatMap { it.resumable }, lang = lang) }
    fun putAway(rows: List<OverviewRow>) = run { desk.act(agent, "putAway", rows.flatMap { it.gone }, lang = lang) }
    fun putAwayLeftover() = run { desk.act(agent, "putAway", lang = lang) }
    fun putBack() = run { desk.act(agent, "putBack", lang = lang) }
    fun handOutAgain(rows: List<OverviewRow>) = rows.joinToString("、") { it.name }.let { names ->
        run { desk.say(agent, lang.pick(en = "Nobody is on these any more: $names. Please hand them out again.", zh = "这些事现在没人在做：$names。请重新派人接着做。"), lang = lang) }
    }
    fun carryOn() = run {
        desk.say(
            agent,
            lang.pick(
                en = "Carry on with what the last coordinator left: read its list, check what still holds, write the list again, then go on.",
                zh = "继续上次没做完的事：先读一遍上一个总协调者留下的清单，核对哪些还成立，重写清单，再接着做。",
            ),
            leftover = true,
            lang = lang,
        )
    }
}

/** What a coordinator has in hand, on one screen: whether it needs the person, what stopped, and how far everything is. The rest opens over it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun CoordinatorPlanScreen(agentId: String, onBack: () -> Unit, onOpenSession: (String) -> Unit, showBackButton: Boolean = true) {
    val environment = LocalCompanion.current
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val repository = environment.spacesRepository ?: return
    val desk = repository.coordinators
    val snapshot by repository.snapshot.collectAsStateWithLifecycle()
    val overviews by desk.overviews.collectAsStateWithLifecycle()
    val agent = snapshot.agents.find { it.id == agentId }
    Column(Modifier.fillMaxSize()) {
        val tasks = lang.pick(en = "Tasks", zh = "任务")
        ScreenHeader(title = agent?.let { "${Spaces.title(it, lang)} · $tasks" } ?: tasks, onBack = onBack, showBackButton = showBackButton)
        if (agent == null) return@Column
        if (agentId !in overviews) {
            CenteredStatus(null)
            return@Column
        }
        val (overview, rows) = openRows(repository, agent, lang)
        val unfoldedBySpace by desk.unfolded.collectAsStateWithLifecycle()
        val unfolded = unfoldedBySpace[desk.spaceKey(agent)].orEmpty()
        val scope = rememberCoroutineScope()
        val openSession by rememberUpdatedState(onOpenSession)
        val actions = remember(agent.id, lang) { PlanActions(scope, desk, agent, lang) { openSession(it) } }
        var opened by remember { mutableStateOf<Opened?>(null) }
        val list = desk.placeIn(agentId)
        val items = remember(overview.items) { overview.items.associateBy { it.id } }

        val waiting = rows.filter { it.task.state == OverviewState.DECIDE }
        val stopped = rows.filter { it.task.state == OverviewState.STOPPED }
        val done = rows.filter { it.task.state == OverviewState.DONE }
        val others = rows.filter { it.task.state == OverviewState.OTHER }
        val undone = rows.filter(::isUndone)
        val topics = undone.groupBy { it.task.topic.orEmpty() }.toList().sortedWith(compareBy({ it.first.isEmpty() }, { -it.second.size }, { it.first }))
        val names = topics.mapTo(LinkedHashSet()) { it.first }
        val isPlain = names.size == 1 && "" in names
        val isFew = undone.size <= FEW
        val isAllOpen = unfolded.containsAll(names)

        // The question in front stays there as others come and go around it; the one after it follows once it is gone.
        var front by remember { mutableStateOf<String?>(null) }
        var frontAt by remember { mutableIntStateOf(0) }
        val at = waiting.indexOfFirst { it.key == front }.takeIf { it >= 0 } ?: frontAt.coerceIn(0, maxOf(waiting.lastIndex, 0))
        val frontKey = waiting.getOrNull(at)?.key
        SideEffect {
            if (frontKey != null) {
                front = frontKey
                frontAt = at
            }
        }
        fun bringUp(key: String) {
            front = key
            opened = null
            scope.launch { list.animateScrollToItem(0) }
        }

        CompositionLocalProvider(LocalTurning provides rememberTurning()) {
            LazyColumn(state = list, modifier = Modifier.fillMaxSize().imePadding(), contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 14.dp, bottom = 24.dp)) {
                item(key = "head") {
                    val words = coordinatorVerdict(rows, overview, lang)
                    val unread = coordinatorUnread(overview, lang)
                    if (frontKey != null) {
                        AskCard(waiting, at, words, lang, actions, onTurn = { front = it }, onDraft = { row, text -> desk.draft(agent, row.question!!, text) }) { row, text -> desk.reply(agent, row.question!!, text, lang) }
                    } else if (stopped.isNotEmpty() || unread.isEmpty()) {
                        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            if (stopped.isNotEmpty()) StoppedSign(16.dp) else if (!overview.isBare) Icon(Icons.Filled.Check, contentDescription = null, tint = AppColors.status.success, modifier = Modifier.size(18.dp))
                            Text(words, style = HEAD, modifier = Modifier.semantics {
                                heading()
                                liveRegion = LiveRegionMode.Polite
                            })
                        }
                    }
                    unread.forEach { Text(it, style = QUIET, color = secondaryTint, modifier = Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp)) }
                    actions.failure?.let { Failure(it, Modifier.padding(start = 12.dp, end = 12.dp, bottom = 8.dp)) }
                }
                for ((trouble, group) in stopped.groupBy { it.task.trouble ?: OverviewTrouble.ENDED }) {
                    item(key = "stopped:$trouble") { StoppedCard(trouble, group, actions) { opened = group.singleOrNull()?.let { Opened.Job(it.key) } ?: Opened.Stopped(trouble) } }
                }
                overview.leftover?.let { leftover ->
                    item(key = "leftover") {
                        PlanCard {
                            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button) { opened = Opened.Leftover }.heightIn(min = ROW_HEIGHT).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(leftoverWord(leftover, lang), style = BODY, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                                Chevron()
                            }
                            LeftoverButtons(leftover, actions)
                        }
                    }
                }
                if (undone.isNotEmpty()) {
                    stickyHeader(key = "steps") {
                        PlanGrid(
                            modifier = Modifier.background(MaterialTheme.colorScheme.surface).height(if (isFew || isPlain) 32.dp else ROW_HEIGHT),
                            name = {
                                Text(lang.pick(en = "Open ${undone.size}", zh = "没做完 ${undone.size}"), style = SMALL, color = secondaryTint, maxLines = 1, softWrap = false, modifier = Modifier.semantics { heading() })
                                if (!isFew && !isPlain) {
                                    Box(Modifier.padding(start = 4.dp).clip(RoundedCornerShape(10.dp)).clickable(role = Role.Button) { desk.unfold(agent, if (isAllOpen) emptySet() else names) }.height(ROW_HEIGHT).padding(horizontal = 6.dp), contentAlignment = Alignment.Center) {
                                        Text(if (isAllOpen) lang.pick(en = "Fold", zh = "全收起") else lang.pick(en = "Unfold", zh = "全展开"), style = SMALL, color = secondaryTint, maxLines = 1, softWrap = false)
                                    }
                                }
                            },
                            back = { ColumnWord(lang.pick(en = "Back", zh = "退回"), secondaryTint) },
                        ) { step -> ColumnWord(stepWord(step, lang), secondaryTint) }
                    }
                    for ((name, group) in topics) {
                        val isOpen = isPlain || isFew || name in unfolded
                        if (!isPlain) {
                            item(key = "topic:$name") {
                                TopicRow(name, group, items, lang, isOpen, onToggle = { desk.unfold(agent, if (isOpen) unfolded - name else unfolded + name) }.takeIf { !isFew })
                            }
                        }
                        if (isOpen) items(group, key = { "row:${it.key}" }) { row -> JobRow(row, items[row.task.item], lang) { if (row.task.state == OverviewState.DECIDE) bringUp(row.key) else opened = Opened.Job(row.key) } }
                    }
                }
                item(key = "lines") {
                    Column(Modifier.padding(top = 2.dp)) {
                        val fresh = done.count { it.task.fresh }
                        if (done.isNotEmpty() || overview.archived > 0) GroupLine(stateWord(OverviewState.DONE, lang), done.size, lang.pick(en = "$fresh new to you", zh = "$fresh 件没看过").takeIf { fresh > 0 }) { opened = Opened.Done }
                        if (overview.decisions.isNotEmpty()) GroupLine(decisionsWord(lang), overview.decisions.size) { opened = Opened.Decisions }
                        if (others.isNotEmpty()) GroupLine(stateWord(OverviewState.OTHER, lang), others.size) { opened = Opened.Other }
                        if (overview.putAway != null) {
                            Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(lang.pick(en = "Some of it is put away.", zh = "收起了一些。"), style = QUIET, color = secondaryTint)
                                TextButton(onClick = actions::putBack, enabled = !actions.busy) { Text(lang.pick(en = "Bring back", zh = "放回")) }
                            }
                        }
                    }
                }
            }
            opened?.let { now -> OpenedSheet(now, overview, rows, items, snapshot.agents, desk, agent, actions, onOpened = { opened = it }) }
        }
    }
}

/** One thing that waits for the person at a time, with all it takes to deal with it. */
@Composable
private fun AskCard(rows: List<CoordinatorRow>, at: Int, words: String, lang: UiLanguage, actions: PlanActions, onTurn: (String) -> Unit, onDraft: (CoordinatorRow, String) -> Unit, onReply: (CoordinatorRow, String) -> Unit) {
    val row = rows[at]
    val focus = LocalFocusManager.current
    var answeredAt by remember { mutableLongStateOf(-DOUBLE_TAP_MS) }
    val success = AppColors.status.success
    fun reply(text: String) {
        val now = SystemClock.uptimeMillis()
        if (now - answeredAt < DOUBLE_TAP_MS) return
        answeredAt = now
        focus.clearFocus()
        onReply(row, text)
    }
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = success.copy(alpha = 0.10f).compositeOver(MaterialTheme.colorScheme.surface),
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(1.dp, success.copy(alpha = 0.35f)),
        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
    ) {
        Column(Modifier.padding(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 14.dp)) {
            Row(Modifier.heightIn(min = ROW_HEIGHT), verticalAlignment = Alignment.CenterVertically) {
                Text(words, style = HEAD, modifier = Modifier.weight(1f).semantics {
                    heading()
                    liveRegion = LiveRegionMode.Polite
                })
                if (rows.size > 1) {
                    Text("${at + 1}/${rows.size}", style = QUIET, color = secondaryTint)
                    IconButton(onClick = { onTurn(rows[at - 1].key) }, enabled = at > 0, modifier = Modifier.size(ROW_HEIGHT)) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = lang.pick(en = "Previous question", zh = "上一题")) }
                    IconButton(onClick = { onTurn(rows[at + 1].key) }, enabled = at < rows.lastIndex, modifier = Modifier.size(ROW_HEIGHT)) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = lang.pick(en = "Next question", zh = "下一题")) }
                }
            }
            rows.firstOrNull { it.key != row.key && (it.answer?.failed != null || it.task.undelivered) }?.let { unsent ->
                TextButton(onClick = { onTurn(unsent.key) }, contentPadding = PaddingValues(horizontal = 0.dp)) {
                    Text(if (unsent.answer?.failed != null) lang.pick(en = "Another answer was not sent", zh = "另一题没发出") else lang.pick(en = "Another answer didn't arrive", zh = "另一题上次没送到"), color = MaterialTheme.colorScheme.error)
                }
            }
            key(row.key) {
                Text(row.task.name, fontSize = 17.sp, lineHeight = 24.sp)
                val line = listOfNotNull(row.task.topic, lang.pick(en = "no hurry", zh = "不急").takeIf { row.task.later }, if (row.task.asks) row.task.note else workerWaits(lang)).joinToString(" · ")
                if (line.isNotEmpty()) Text(line, style = QUIET, color = secondaryTint)
                if (row.task.asks) row.task.details?.let { Text(it, style = BODY, modifier = Modifier.padding(top = 8.dp)) }
                if (row.task.undelivered) Failure(lang.pick(en = "Last answer didn't arrive", zh = "上次没送到"), Modifier.padding(top = 6.dp))
                Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.worker?.takeIf { !row.task.asks }?.let { worker -> PlanButton(lang.pick(en = "Open terminal", zh = "打开终端")) { actions.openTerminal(worker.id) } }
                    if (row.question != null) {
                        Choices(row.question!!.options.map(::coordinatorChoice), lang, ::reply)
                        OwnWords(row, lang, { onDraft(row, it) }, ::reply)
                    }
                }
                row.answer?.failed?.let { Failure(it, Modifier.padding(top = 8.dp)) }
            }
        }
    }
}

/** Side by side while they are short; the one a coordinator would take has a line of its own before two others. */
@Composable
private fun Choices(choices: List<CoordinatorChoice>, lang: UiLanguage, onPick: (String) -> Unit) {
    val lines = when {
        choices.any { it.label.length > 30 } -> choices.chunked(1)
        choices.size % 2 == 1 && choices.first().recommended -> listOf(choices.take(1)) + choices.drop(1).chunked(2)
        else -> choices.chunked(2)
    }
    for (line in lines) {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (choice in line) {
                Surface(
                    onClick = { onPick(choice.written) },
                    shape = RoundedCornerShape(14.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLowest,
                    contentColor = MaterialTheme.colorScheme.onSurface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.onSurface.copy(alpha = 0.5f)),
                    modifier = Modifier.weight(1f).fillMaxHeight().semantics { role = Role.Button },
                ) {
                    Column(Modifier.heightIn(min = if (line.size == 1) 56.dp else 72.dp).padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.Center) {
                        Text(choice.label, style = BODY.copy(lineBreak = LineBreak.Heading))
                        if (choice.recommended) Text(lang.pick(en = "Recommended", zh = "推荐"), style = SMALL, fontWeight = FontWeight.SemiBold, color = AppColors.status.success)
                    }
                }
            }
        }
    }
}

@Composable
private fun OwnWords(row: CoordinatorRow, lang: UiLanguage, onDraft: (String) -> Unit, onSend: (String) -> Unit) {
    var text by remember { mutableStateOf(row.answer?.draft.orEmpty()) }
    val hint = lang.pick(en = "In your own words", zh = "自己写")
    val ink = MaterialTheme.colorScheme.onSurface
    BasicTextField(
        value = text,
        onValueChange = {
            text = it
            onDraft(it)
        },
        textStyle = BODY.copy(color = ink),
        cursorBrush = SolidColor(ink),
        maxLines = 5,
        modifier = Modifier.fillMaxWidth().semantics { contentDescription = hint },
    ) { field ->
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).background(ink.copy(alpha = 0.07f), RoundedCornerShape(12.dp)).padding(start = 14.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(vertical = 8.dp)) {
                if (text.isEmpty()) Text(hint, style = BODY, color = secondaryTint, modifier = Modifier.clearAndSetSemantics {})
                field()
            }
            FilledIconButton(
                onClick = { onSend(text.trim()) },
                enabled = text.isNotBlank(),
                colors = IconButtonDefaults.filledIconButtonColors(containerColor = ink, contentColor = MaterialTheme.colorScheme.surface),
                modifier = Modifier.size(40.dp),
            ) { Icon(Icons.AutoMirrored.Filled.Send, contentDescription = lang.pick(en = "Send answer", zh = "发送回答"), modifier = Modifier.size(18.dp)) }
        }
    }
}

/** A big thing with how many of its things are at each step; [onToggle] is absent where all of it stands open anyway. */
@Composable
private fun TopicRow(name: String, group: List<CoordinatorRow>, items: Map<String, OverviewItem>, lang: UiLanguage, isOpen: Boolean, onToggle: (() -> Unit)?) {
    val here = OverviewStep.entries.associateWith { step -> group.filter { it.task.step == step } }
    val back = group.sumOf { items[it.task.item]?.timesBack ?: 0 }
    val said = here.filterValues { it.isNotEmpty() }.map { (step, rows) ->
        "${stepWord(step, lang)} ${rows.size}" + if (rows.any { it.task.state == OverviewState.STOPPED }) lang.pick(en = ", with some stopped", zh = "，有停了的") else ""
    }.joinToString(" · ")
    val turn = if (onToggle == null) Modifier.semantics(mergeDescendants = true) {} else Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onToggle)
    PlanGrid(
        modifier = turn.semantics { stateDescription = if (onToggle == null) said else "$said · " + if (isOpen) lang.pick(en = "Expanded", zh = "已展开") else lang.pick(en = "Collapsed", zh = "已折叠") }.heightIn(min = ROW_HEIGHT),
        name = { Text(topicWord(name, lang), style = BODY, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        back = { if (back > 0) Text("$back", style = SMALL, color = secondaryTint, modifier = Modifier.clearAndSetSemantics {}) },
        end = { if (onToggle != null) Icon(if (isOpen) Icons.Filled.KeyboardArrowDown else Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint, modifier = Modifier.size(18.dp)) },
    ) { step ->
        val rows = here.getValue(step)
        if (rows.isEmpty()) return@PlanGrid
        val isMine = rows.any { it.task.state == OverviewState.DECIDE }
        Row(Modifier.clearAndSetSemantics {}.wrapContentWidth(unbounded = true), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            if (rows.any { it.task.state == OverviewState.STOPPED }) StoppedSign(11.dp)
            Text("${rows.size}", style = QUIET, fontWeight = if (isMine) FontWeight.SemiBold else null, color = if (isMine) AppColors.status.success else MaterialTheme.colorScheme.onSurface)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OpenedSheet(
    opened: Opened,
    overview: CoordinatorOverview,
    rows: List<CoordinatorRow>,
    items: Map<String, OverviewItem>,
    agents: List<ExternalAgent>,
    desk: CoordinatorDesk,
    agent: ExternalAgent,
    actions: PlanActions,
    onOpened: (Opened?) -> Unit,
) {
    val lang = actions.lang
    val left = remember(overview.leftover, agents, lang) { overview.leftover?.rows.orEmpty().map { it.drawn(agents, lang) } }
    var archive by remember { mutableStateOf<Result<ArchivedOverview>?>(null) }
    var fresh by remember { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(opened == Opened.Done) {
        val keys = if (opened == Opened.Done) rows.filter { it.task.state == OverviewState.DONE && it.task.fresh }.map { it.key } else emptyList()
        if (keys.isNotEmpty()) {
            fresh = keys.toSet()
            desk.act(agent, "seen", keys = keys, lang = lang)
        }
    }
    val done = rows.filter { it.task.state == OverviewState.DONE }
    val shown = when (opened) {
        is Opened.Job -> (rows + left + archive?.getOrNull()?.rows.orEmpty().map { CoordinatorRow(it) }).filter { it.key == opened.key }.take(1)
        is Opened.Stopped -> rows.filter { it.task.state == OverviewState.STOPPED && it.task.trouble == opened.trouble }
        Opened.Done -> done
        Opened.Leftover -> left
        Opened.Other -> rows.filter { it.task.state == OverviewState.OTHER }
        Opened.Decisions -> emptyList()
    }
    val isGone = shown.isEmpty() && opened != Opened.Decisions && !(opened == Opened.Done && overview.archived > 0)
    LaunchedEffect(isGone) { if (isGone) onOpened(null) }
    if (isGone) return
    val title = when (opened) {
        is Opened.Job -> topicWord(shown.first().task.topic.orEmpty(), lang)
        is Opened.Stopped -> lang.pick(en = "${shown.size} stopped", zh = "${shown.size} 件停了")
        Opened.Done -> stateWord(OverviewState.DONE, lang)
        Opened.Decisions -> decisionsWord(lang)
        Opened.Leftover -> overview.leftover?.let { leftoverWord(it, lang) }.orEmpty()
        Opened.Other -> stateWord(OverviewState.OTHER, lang)
    }
    val from = (opened as? Opened.Job)?.from
    val environment = LocalCompanion.current
    val context = LocalContext.current
    var shot by remember { mutableStateOf<DownloadedFile?>(null) }
    ModalBottomSheet(
        onDismissRequest = { onOpened(null) },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        shape = RoundedCornerShape(topStart = 22.dp, topEnd = 22.dp),
        containerColor = MaterialTheme.colorScheme.surfaceContainerLowest,
        contentColor = MaterialTheme.colorScheme.onSurface,
        dragHandle = null,
    ) {
        BackHandler(enabled = from != null) { onOpened(from) }
        Column(Modifier.heightIn(max = (LocalConfiguration.current.screenHeightDp * 0.86f).dp)) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 6.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                if (from != null) {
                    TextButton(onClick = { onOpened(from) }, contentPadding = PaddingValues(end = 12.dp)) {
                        Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, contentDescription = null, tint = secondaryTint, modifier = Modifier.size(18.dp))
                        Text(if (from == Opened.Done) stateWord(OverviewState.DONE, lang) else lang.pick(en = "Back to the list", zh = "返回列表"), style = QUIET, color = secondaryTint)
                    }
                    Spacer(Modifier.weight(1f))
                } else {
                    Text(title, style = QUIET, color = secondaryTint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).semantics { heading() })
                }
                IconButton(onClick = { onOpened(null) }) { Icon(Icons.Filled.Close, contentDescription = lang.pick(en = "Close", zh = "关闭"), modifier = Modifier.size(20.dp)) }
            }
            when (opened) {
                is Opened.Job -> key(opened.key) {
                    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 24.dp)) {
                        actions.failure?.let { Failure(it) }
                        JobDetail(shown.first(), items[shown.first().task.item], agent, actions) { shot = it }
                    }
                }
                else -> LazyColumn(contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 28.dp)) {
                    actions.failure?.let { item(key = "failure") { Failure(it) } }
                    when (opened) {
                        Opened.Decisions -> items(overview.decisions.asReversed()) { Bullet(it) }
                        Opened.Other -> items(shown, key = { it.key }) { row -> ListedRow(row, null, false, lang) { row.worker?.let { actions.openTerminal(it.id) } } }
                        is Opened.Stopped -> items(shown, key = { it.key }) { row -> StoppedCard(opened.trouble, listOf(row), actions) { onOpened(Opened.Job(row.key, opened)) } }
                        Opened.Leftover -> {
                            overview.leftover?.let { item(key = "buttons") { LeftoverButtons(it, actions) } }
                            listed(shown, items, emptySet(), lang) { onOpened(Opened.Job(it, opened)) }
                            decided(overview.leftover?.decisions.orEmpty(), lang)
                        }
                        else -> {
                            listed(shown, items, fresh, lang) { onOpened(Opened.Job(it, opened)) }
                            if (overview.archived > 0) archived(overview.archived, archive, items, actions, desk, agent, onRead = { archive = it }) { onOpened(Opened.Job(it, opened)) }
                        }
                    }
                }
            }
        }
    }
    shot?.let { picture ->
        val previews = remember(context) { FilePreviews(context) }
        val item = remember(picture) { FilePreviewItem(file = null, filename = picture.filename, contentType = picture.contentType, data = picture.data) }
        FilePreviewSheet(item = item, onDismiss = { shot = null }, filePreviews = previews, onLoadFullBytes = environment.session::loadFullFile, onOpenComputerLink = {})
    }
}

private fun LazyListScope.decided(decisions: List<String>, lang: UiLanguage) {
    if (decisions.isEmpty()) return
    item { PartHeading(decisionsWord(lang)) }
    items(decisions) { Bullet(it) }
}

/** Rows by what they are part of, what the person has not looked at first. */
private fun LazyListScope.listed(rows: List<CoordinatorRow>, items: Map<String, OverviewItem>, fresh: Set<String>, lang: UiLanguage, prefix: String = "", onOpen: (String) -> Unit) {
    fun isFresh(row: CoordinatorRow) = row.task.fresh || row.key in fresh
    val parts = rows.groupBy { it.task.topic.orEmpty() }.toList().sortedWith(compareBy({ (_, part) -> part.none(::isFresh) }, { it.first.isEmpty() }))
    for ((name, part) in parts) {
        if (parts.size > 1 || name.isNotEmpty()) item(key = "$prefix#$name") { PartHeading(topicWord(name, lang)) }
        items(part.sortedBy { !isFresh(it) }, key = { "$prefix${it.key}" }) { row -> ListedRow(row, items[row.task.item], isFresh(row), lang) { onOpen(row.key) } }
    }
}

private fun LazyListScope.archived(count: Int, read: Result<ArchivedOverview>?, items: Map<String, OverviewItem>, actions: PlanActions, desk: CoordinatorDesk, agent: ExternalAgent, onRead: (Result<ArchivedOverview>) -> Unit, onOpen: (String) -> Unit) {
    val lang = actions.lang
    val title = lang.pick(en = "$count put away earlier", zh = "更早收走的 $count 条")
    item(key = "archived") {
        HorizontalDivider(Modifier.padding(top = 12.dp), color = AppColors.status.hairline)
        if (read != null) PartHeading(title)
        else Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { actions.launch { onRead(desk.archive(agent)) } }.heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = BODY, color = secondaryTint, modifier = Modifier.weight(1f))
            Chevron()
        }
    }
    read?.onFailure { item(key = "archived failed") { Failure(lang.pick(en = "Couldn't read what was put away earlier.", zh = "读不到更早收走的。")) } }
    read?.onSuccess { archive ->
        listed(archive.rows.map { CoordinatorRow(it) }, items, emptySet(), lang, prefix = "archived ", onOpen = onOpen)
        decided(archive.decisions, lang)
    }
}

@Composable
private fun ListedRow(row: CoordinatorRow, item: OverviewItem?, isFresh: Boolean, lang: UiLanguage, onClick: () -> Unit) {
    val success = AppColors.status.success
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).semantics { if (isFresh) stateDescription = lang.pick(en = "New to you", zh = "没看过") }.heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(17.dp)) { if (isFresh) Canvas(Modifier.size(9.dp)) { drawCircle(success) } }
        Text(row.task.name, style = BODY, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).padding(vertical = 4.dp))
        item?.report?.decided?.size?.takeIf { it > 0 }?.let { Text(lang.pick(en = "$it settled for you", zh = "替你定了 $it"), style = SMALL, color = secondaryTint, modifier = Modifier.padding(start = 8.dp)) }
        row.task.at?.let { Text(it.drop(5), style = SMALL, color = secondaryTint, modifier = Modifier.padding(start = 8.dp)) }
    }
}

@Composable
private fun PlanCard(body: @Composable ColumnScope.() -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainer, contentColor = MaterialTheme.colorScheme.onSurface, shape = RoundedCornerShape(16.dp), modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
        Column(Modifier.padding(12.dp), content = body)
    }
}

@Composable
private fun Failure(text: String, modifier: Modifier = Modifier) =
    Text(text, style = QUIET, color = MaterialTheme.colorScheme.error, modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite })

@Composable
private fun Chevron() = Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint, modifier = Modifier.size(18.dp))

/** A whole group in one line, with its count under the last step. */
@Composable
private fun GroupLine(title: String, count: Int, hint: String? = null, onClick: () -> Unit) {
    PlanGrid(
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = 48.dp),
        name = {
            Row(Modifier.wrapContentWidth(Alignment.Start, unbounded = true), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(title, style = BODY, color = secondaryTint, maxLines = 1, softWrap = false)
                hint?.let { Text(it, style = SMALL, fontWeight = FontWeight.Medium, color = AppColors.status.success, maxLines = 1, softWrap = false) }
            }
        },
        back = {},
        end = { Chevron() },
    ) { step -> if (step == OverviewStep.DONE) ColumnWord("$count", secondaryTint, QUIET) }
}

/** What can be done next about things that stopped for one reason. */
@Composable
internal fun StoppedButtons(rows: List<CoordinatorRow>, actions: PlanActions, onLook: (() -> Unit)? = null) {
    val lang = actions.lang
    val resumable = rows.map { it.task }.filter { it.resumable.isNotEmpty() }
    val lost = rows.map { it.task }.filter { it.resumable.isEmpty() && it.worker == null && it.trouble != OverviewTrouble.HELD }
    if (resumable.isNotEmpty()) {
        PlanButton(if (actions.busy) lang.pick(en = "One moment…", zh = "正在处理…") else if (rows.size > 1) lang.pick(en = "Resume all ${resumable.size}", zh = "恢复全部 ${resumable.size} 件") else lang.pick(en = "Resume", zh = "恢复"), !actions.busy) { actions.resume(resumable) }
    } else if (lost.isNotEmpty()) {
        PlanButton(lang.pick(en = "Have it handed out again", zh = "让总协调者重新派"), !actions.busy) { actions.handOutAgain(lost) }
    }
    rows.singleOrNull()?.worker?.let { worker -> PlanButton(lang.pick(en = "Open terminal", zh = "打开终端")) { actions.openTerminal(worker.id) } }
    if (onLook != null) PlanButton(lang.pick(en = "One by one", zh = "逐个看"), onClick = onLook)
    val gone = rows.map { it.task }.filter { it.gone.isNotEmpty() }
    if (gone.isNotEmpty()) TextButton(onClick = { actions.putAway(gone) }, enabled = !actions.busy) { Text(lang.pick(en = "Not needed", zh = "不要了"), fontSize = 15.sp, color = secondaryTint) }
}

/** Things that stopped for one reason, said once, with what can be done about them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoppedCard(trouble: OverviewTrouble, rows: List<CoordinatorRow>, actions: PlanActions, onLook: () -> Unit) {
    val lang = actions.lang
    val only = rows.singleOrNull()
    val gone = rows.sumOf { it.task.gone.size }
    val silent = gone - rows.sumOf { it.task.resumable.size }
    val talks = when {
        gone == 0 -> null
        silent == 0 -> lang.pick(en = "conversation kept", zh = "对话都在")
        silent == gone -> lang.pick(en = "no conversation on record", zh = "没有记下对话，恢复不了")
        else -> lang.pick(en = "$silent have no conversation on record", zh = "其中 $silent 件没有记下对话")
    }
    PlanCard {
        val words = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
        Column((if (only != null) words.clickable(role = Role.Button, onClick = onLook) else words).padding(horizontal = 4.dp)) {
            only?.let { Text(it.task.name, style = BODY, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis) }
            val reason = only?.let { whyStopped(it.task, lang) } ?: troubleWord(trouble, lang).let { lang.pick(en = "${rows.size} things: $it", zh = "${rows.size} 件：$it") }
            Text(listOfNotNull(reason, talks).joinToString(" · "), style = if (only != null) QUIET else BODY, color = if (only != null) secondaryTint else Color.Unspecified, maxLines = 3, overflow = TextOverflow.Ellipsis)
            only?.worker?.statusMessage?.takeIf { trouble == OverviewTrouble.ERROR }?.let { Text(it, style = QUIET, color = secondaryTint, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        FlowRow(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) { StoppedButtons(rows, actions, onLook.takeIf { only == null }) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LeftoverButtons(leftover: OverviewLeftover, actions: PlanActions) {
    val lang = actions.lang
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        if (leftover.carriedOn) Text(lang.pick(en = "Asked. It is going through the list.", zh = "已经告诉它了，等它重写清单。"), style = QUIET, color = secondaryTint)
        else PlanButton(lang.pick(en = "Carry on with it", zh = "让它接着做"), !actions.busy, actions::carryOn)
        TextButton(onClick = actions::putAwayLeftover, enabled = !actions.busy) { Text(lang.pick(en = "Not needed", zh = "不要了"), fontSize = 15.sp, color = secondaryTint) }
    }
}

private fun topicWord(name: String, lang: UiLanguage) = name.ifEmpty { lang.pick(en = "Not sorted", zh = "没归类") }
private fun decisionsWord(lang: UiLanguage) = lang.pick(en = "Decided", zh = "你定过的事")

internal fun stateWord(state: OverviewState, lang: UiLanguage): String = when (state) {
    OverviewState.DECIDE -> lang.pick(en = "Needs you", zh = "等你定")
    OverviewState.STOPPED -> lang.pick(en = "Stopped", zh = "停了")
    OverviewState.DOING -> lang.pick(en = "In progress", zh = "正在做")
    OverviewState.REVIEW -> lang.pick(en = "Waiting for the coordinator to look", zh = "等总协调者看")
    OverviewState.INSTALL -> lang.pick(en = "To install", zh = "待安装")
    OverviewState.UNCLEAR -> lang.pick(en = "Unclear", zh = "状态不明")
    OverviewState.QUEUED -> lang.pick(en = "Queued", zh = "排队")
    OverviewState.DONE -> lang.pick(en = "Done", zh = "做完")
    OverviewState.OTHER -> lang.pick(en = "Other terminals", zh = "其他终端")
}
