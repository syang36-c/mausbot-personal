package com.openmausbot.companion.ui.spaces

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.ArchivedOverview
import com.openmausbot.companion.core.CoordinatorOverview
import com.openmausbot.companion.core.CoordinatorRow
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.OverviewLeftover
import com.openmausbot.companion.core.OverviewRow
import com.openmausbot.companion.core.OverviewState
import com.openmausbot.companion.core.OverviewTopic
import com.openmausbot.companion.core.OverviewTrouble
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.coordinatorCounts
import com.openmausbot.companion.core.coordinatorFootnote
import com.openmausbot.companion.core.coordinatorLine
import com.openmausbot.companion.core.coordinatorRows
import com.openmausbot.companion.core.drawn
import com.openmausbot.companion.core.leftoverWord
import com.openmausbot.companion.core.troubleWord
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MIN_TOUCH_TARGET
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.ScreenHeader
import com.openmausbot.companion.ui.hairline
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** How `~/.config/herdr-core/coordinator.md` has a coordinator mark the choice it would take. */
private const val RECOMMENDED = "（推荐）"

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

/** What is opened over the list. */
private sealed interface Opened {
    data class Question(val key: String) : Opened
    data class Topic(val name: String) : Opened
    data class Stopped(val trouble: OverviewTrouble) : Opened
    data class Group(val state: OverviewState) : Opened
    data object Decisions : Opened
    data object Leftover : Opened
}

/** The groups that stand in one line each, below what waits, stopped and is being done. */
private val LINES = listOf(OverviewState.REVIEW, OverviewState.INSTALL, OverviewState.UNCLEAR, OverviewState.QUEUED, OverviewState.DONE)

/** How many questions stand in the list before the rest is asked for. */
private const val QUESTIONS_SHOWN = 5

/** Up to this many things being done have room for a line of what their worker last said. */
private const val FEW = 6

/** What can be done from the page; each tells in [busy] and [failure] how it goes. */
private class PlanActions(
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

/** What a coordinator has in hand, on one screen: what waits for the person, what stopped, what is being done, and a line for each of the rest. Everything opens over it. */
@Composable
internal fun CoordinatorPlanScreen(agentId: String, onBack: () -> Unit, onOpenSession: (String) -> Unit, showBackButton: Boolean = true) {
    val environment = LocalCompanion.current
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val repository = environment.spacesRepository ?: return
    val snapshot by repository.snapshot.collectAsStateWithLifecycle()
    val agent = snapshot.agents.find { it.id == agentId }
    Column(Modifier.fillMaxSize()) {
        val tasks = lang.pick(en = "Tasks", zh = "任务")
        ScreenHeader(title = agent?.let { "${Spaces.title(it, lang)} · $tasks" } ?: tasks, onBack = onBack, showBackButton = showBackButton)
        if (agent == null) return@Column
        val (overview, rows) = openRows(repository, agent, lang)
        val folds by repository.coordinators.folded.collectAsStateWithLifecycle()
        val doingFolded = OverviewState.DOING.name in folds[repository.coordinators.spaceKey(agent)].orEmpty()
        val scope = rememberCoroutineScope()
        val openSession by rememberUpdatedState(onOpenSession)
        val actions = remember(agent.id, lang) { PlanActions(scope, repository.coordinators, agent, lang) { openSession(it) } }
        var opened by remember { mutableStateOf<Opened?>(null) }
        var allQuestions by remember { mutableStateOf(false) }
        val groups = rows.groupBy { it.task.state }
        val decide = groups[OverviewState.DECIDE].orEmpty()
        val stopped = groups[OverviewState.STOPPED].orEmpty()
        val doing = groups[OverviewState.DOING].orEmpty()
        LazyColumn(
            state = repository.coordinators.placeIn(agentId),
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 24.dp),
        ) {
            if (overview.goal.isNotEmpty()) {
                item(key = "goal") {
                    Text(overview.goal, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp).semantics { heading() })
                }
            }
            overview.leftover?.let { leftover ->
                item(key = "leftover") {
                    Card {
                        LineRow(leftoverWord(leftover, lang), leftoverParts(leftover, lang), strong = true) { opened = Opened.Leftover }
                        LeftoverButtons(leftover, actions)
                    }
                }
            }
            actions.failure?.let { failure -> item(key = "failure") { Failure(failure, Modifier.padding(horizontal = 12.dp, vertical = 6.dp)) } }
            if (rows.isEmpty() && overview.leftover == null && !overview.unread) {
                item(key = "nothing") { Text(lang.pick(en = "Nothing is open", zh = "没有还没做完的事"), style = MaterialTheme.typography.bodyLarge, color = secondaryTint, modifier = Modifier.padding(12.dp)) }
            }
            if (decide.isNotEmpty()) {
                item(key = "decide") {
                    Card(color = AppColors.status.warningContainer, content = AppColors.status.onWarningContainer) {
                        Text("${stateWord(OverviewState.DECIDE, lang)} ${decide.size}", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 2.dp).semantics { heading() })
                        val shown = if (allQuestions || decide.size <= QUESTIONS_SHOWN + 1) decide else decide.filterIndexed { index, row -> index < QUESTIONS_SHOWN || row.answer?.failed != null }
                        shown.forEachIndexed { index, row ->
                            if (row.task.later && !shown.getOrNull(index - 1).let { it?.task?.later == true }) {
                                Text(lang.pick(en = "No hurry ${decide.count { it.task.later }}", zh = "不急 ${decide.count { it.task.later }}"), style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(start = 12.dp, top = 6.dp))
                            }
                            QuestionRow(row, lang) { row.worker?.let { onOpenSession(it.id) } ?: run { opened = Opened.Question(row.key) } }
                        }
                        if (shown.size < decide.size) PlainLine(lang.pick(en = "${decide.size - shown.size} more", zh = "还有 ${decide.size - shown.size} 个")) { allQuestions = true }
                    }
                }
            }
            if (stopped.isNotEmpty()) {
                item(key = "stopped") { GroupHeading("${stateWord(OverviewState.STOPPED, lang)} ${stopped.size}") }
                for ((trouble, group) in stopped.groupBy { it.task.trouble ?: OverviewTrouble.ENDED }) {
                    item(key = "stopped:$trouble") { StoppedCard(trouble, group, actions) { opened = Opened.Stopped(trouble) } }
                }
            }
            if (doing.isNotEmpty()) {
                item(key = "doing") {
                    GroupHeading("${stateWord(OverviewState.DOING, lang)} ${doing.size}", folded = doingFolded, lang = lang) { repository.coordinators.fold(agent, OverviewState.DOING.name, !doingFolded) }
                }
                if (!doingFolded) {
                    if (overview.topics.isNotEmpty()) {
                        items(overview.topics, key = { "topic:${it.name}" }) { topic -> LineRow(topicWord(topic.name, lang), topicCounts(topic, lang), strong = true) { opened = Opened.Topic(topic.name) } }
                    } else {
                        items(doing, key = { it.key }) { DetailRow(it, actions, lines = if (doing.size <= FEW) 1 else 0) }
                    }
                }
            }
            for (state in LINES) {
                val group = groups[state].orEmpty()
                if (group.isEmpty() && !(state == OverviewState.DONE && overview.archived > 0)) continue
                item(key = state.name) {
                    val fresh = group.count { it.task.fresh }
                    val hint = if (state != OverviewState.DONE) group.first().task.name else fresh.takeIf { it > 0 }?.let { lang.pick(en = "$it new to you", zh = "$it 件没看过") }
                    GroupLine("${stateWord(state, lang)} ${group.size}", hint, strong = state == OverviewState.INSTALL || fresh > 0) { opened = Opened.Group(state) }
                }
            }
            if (overview.decisions.isNotEmpty()) item(key = "decisions") { GroupLine("${lang.pick(en = "Decided", zh = "已定的事")} ${overview.decisions.size}", overview.decisions.last()) { opened = Opened.Decisions } }
            groups[OverviewState.OTHER]?.let { others -> item(key = "other") { GroupLine("${stateWord(OverviewState.OTHER, lang)} ${others.size}", others.first().task.name) { opened = Opened.Group(OverviewState.OTHER) } } }
            overview.putAway?.let {
                item(key = "putAway") {
                    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(lang.pick(en = "Some of it is put away.", zh = "收起了一些。"), style = MaterialTheme.typography.bodySmall, color = secondaryTint)
                        TextButton(onClick = actions::putBack, enabled = !actions.busy) { Text(lang.pick(en = "Bring back", zh = "放回")) }
                    }
                }
            }
            coordinatorFootnote(overview, lang)?.let { footnote ->
                item(key = "footnote") { Text(footnote, style = MaterialTheme.typography.bodySmall, color = secondaryTint, modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) }
            }
        }
        opened?.let { now ->
            OpenedSheet(now, overview, rows, snapshot.agents, repository.coordinators, agent, actions, onOpened = { opened = it })
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OpenedSheet(
    opened: Opened,
    overview: CoordinatorOverview,
    rows: List<CoordinatorRow>,
    agents: List<ExternalAgent>,
    desk: CoordinatorDesk,
    agent: ExternalAgent,
    actions: PlanActions,
    onOpened: (Opened?) -> Unit,
) {
    val lang = actions.lang
    val questions = rows.filter { it.task.state == OverviewState.DECIDE && it.question != null }
    val at = if (opened is Opened.Question) questions.indexOfFirst { it.key == opened.key } else -1
    val shown = when (opened) {
        is Opened.Question -> questions.getOrNull(at)?.let(::listOf).orEmpty()
        is Opened.Topic -> rows.filter { row ->
            row.task.topic.orEmpty() == opened.name && (opened.name.isNotEmpty() || row.task.state == OverviewState.DOING || row.task.state == OverviewState.STOPPED || (row.task.state == OverviewState.DECIDE && !row.task.asks))
        }
        is Opened.Stopped -> rows.filter { it.task.state == OverviewState.STOPPED && it.task.trouble == opened.trouble }
        is Opened.Group -> rows.filter { it.task.state == opened.state }
        Opened.Leftover -> overview.leftover?.rows.orEmpty().map { it.drawn(agents, lang) }
        Opened.Decisions -> emptyList()
    }
    val isGone = shown.isEmpty() && opened != Opened.Decisions && !(opened == Opened.Group(OverviewState.DONE) && overview.archived > 0)
    LaunchedEffect(isGone) { if (isGone) onOpened(null) }
    if (isGone) return
    val title = when (opened) {
        is Opened.Question -> "${stateWord(OverviewState.DECIDE, lang)} ${at + 1}/${questions.size}"
        is Opened.Topic -> topicWord(opened.name, lang)
        is Opened.Stopped -> "${troubleWord(opened.trouble, lang)} ${shown.size}"
        is Opened.Group -> "${stateWord(opened.state, lang)} ${shown.size}"
        Opened.Decisions -> "${lang.pick(en = "Decided", zh = "已定的事")} ${overview.decisions.size}"
        Opened.Leftover -> overview.leftover?.let { leftoverWord(it, lang) }.orEmpty()
    }
    ModalBottomSheet(onDismissRequest = { onOpened(null) }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), contentColor = MaterialTheme.colorScheme.onSurface) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, style = MaterialTheme.typography.titleSmall, color = secondaryTint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f).semantics { heading() })
            if (at >= 0 && questions.size > 1) {
                TextButton(onClick = { onOpened(Opened.Question(questions[at - 1].key)) }, enabled = at > 0) { Text(lang.pick(en = "Previous", zh = "上一个")) }
                TextButton(onClick = { onOpened(Opened.Question(questions[at + 1].key)) }, enabled = at < questions.lastIndex) { Text(lang.pick(en = "Next", zh = "下一个")) }
            }
            IconButton(onClick = { onOpened(null) }) { Icon(Icons.Filled.Close, contentDescription = lang.pick(en = "Close", zh = "关闭")) }
        }
        when (opened) {
            is Opened.Question -> key(questions[at].key) {
                val row = questions[at]
                QuestionDetail(row, lang, onDraft = { desk.draft(agent, row.question!!, it) }) { text ->
                    val next = questions.getOrNull(at + 1) ?: questions.firstOrNull { it.key != row.key }
                    desk.reply(agent, row.question!!, text, lang)
                    onOpened(next?.let { Opened.Question(it.key) })
                }
            }
            is Opened.Group -> if (opened.state == OverviewState.DONE) DoneDetail(shown, overview.archived, desk, agent, actions) else Parts(shown, actions, topicPart(lang))
            is Opened.Stopped -> Parts(shown, actions, topicPart(lang), sameTrouble = true)
            is Opened.Topic -> Parts(shown, actions, statePart(lang))
            Opened.Decisions -> LazyColumn(contentPadding = SHEET_PADDING) { items(overview.decisions.asReversed()) { Decision(it) } }
            Opened.Leftover -> {
                overview.leftover?.let { LeftoverButtons(it, actions, Modifier.padding(horizontal = 8.dp)) }
                Parts(shown, actions, statePart(lang), overview.leftover?.decisions.orEmpty())
            }
        }
    }
}

private val SHEET_PADDING = PaddingValues(start = 8.dp, end = 8.dp, bottom = 28.dp)

/** What rows are put together by in a sheet, and the heading each part gets; none where all of them are in the same nameless one. */
private class Part(val of: (OverviewRow) -> String, val word: (String) -> String, val byDay: Boolean = false)

private fun topicPart(lang: UiLanguage) = Part({ it.topic.orEmpty() }, { topicWord(it, lang) })
private fun statePart(lang: UiLanguage) = Part({ it.state.name }, { stateWord(OverviewState.valueOf(it), lang) })
private fun dayPart(lang: UiLanguage) = Part({ it.at.orEmpty() }, { it.ifEmpty { lang.pick(en = "No date noted", zh = "没记日期") } }, byDay = true)

private fun LazyListScope.parted(rows: List<CoordinatorRow>, actions: PlanActions, part: Part, prefix: String = "") {
    val parts = (if (part.byDay) rows.sortedByDescending { it.task.at.orEmpty() } else rows).groupBy { part.of(it.task) }
    for ((name, group) in parts) {
        if (parts.size > 1 || name.isNotEmpty()) item(key = "$prefix#$name") { PartHeading("${part.word(name)} · ${group.size}") }
        items(group, key = { "$prefix${it.key}" }) { DetailRow(it, actions, lines = 2, day = !part.byDay) }
    }
}

@Composable
private fun Parts(rows: List<CoordinatorRow>, actions: PlanActions, part: Part, decisions: List<String> = emptyList(), sameTrouble: Boolean = false) {
    LazyColumn(contentPadding = SHEET_PADDING) {
        actions.failure?.let { failure -> item(key = "failure") { Failure(failure, Modifier.padding(horizontal = 12.dp)) } }
        parted(if (sameTrouble) rows.map { it.copy(task = it.task.copy(trouble = null)) } else rows, actions, part)
        if (decisions.isNotEmpty()) {
            item(key = "decisions") { PartHeading(actions.lang.pick(en = "Decided", zh = "已定的事")) }
            items(decisions) { Decision(it) }
        }
    }
}

/** What is done: what the person has not looked at yet, then the rest by what it is part of or by day, then what the coordinator has moved out of its notes. */
@Composable
private fun DoneDetail(rows: List<CoordinatorRow>, archived: Int, desk: CoordinatorDesk, agent: ExternalAgent, actions: PlanActions) {
    val lang = actions.lang
    val fresh = remember { rows.filter { it.task.fresh }.map { it.key }.toSet() }
    var byDay by remember { mutableStateOf(false) }
    var old by remember { mutableStateOf<Result<ArchivedOverview>?>(null) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) { if (fresh.isNotEmpty()) desk.act(agent, "seen", keys = fresh.toList(), lang = lang) }
    val part = if (byDay) dayPart(lang) else topicPart(lang)
    LazyColumn(contentPadding = SHEET_PADDING) {
        item(key = "by") {
            Row(Modifier.padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(selected = !byDay, onClick = { byDay = false }, label = { Text(lang.pick(en = "By topic", zh = "按大事")) })
                FilterChip(selected = byDay, onClick = { byDay = true }, label = { Text(lang.pick(en = "By day", zh = "按日期")) })
            }
        }
        if (fresh.isNotEmpty()) {
            item(key = "fresh") { PartHeading(lang.pick(en = "${fresh.size} new to you", zh = "${fresh.size} 件没看过")) }
            items(rows.filter { it.key in fresh }, key = { "fresh ${it.key}" }) { DetailRow(it, actions, lines = 2, day = true) }
        }
        parted(rows.filter { it.key !in fresh }, actions, part)
        if (archived > 0) {
            val title = lang.pick(en = "$archived put away earlier", zh = "更早收走的 $archived 条")
            val read = old
            if (read == null) {
                item(key = "archived") { PlainLine(title) { scope.launch { old = desk.archive(agent) } } }
            } else {
                item(key = "archived") { PartHeading(title) }
                read.onFailure { item(key = "archived failed") { Failure(lang.pick(en = "Couldn't read what was put away earlier.", zh = "读不到更早收走的。"), Modifier.padding(horizontal = 12.dp)) } }
                read.onSuccess { archive ->
                    parted(archive.rows.map { CoordinatorRow(it) }, actions, part, prefix = "archived ")
                    if (archive.decisions.isNotEmpty()) item(key = "archived decisions") { PartHeading(lang.pick(en = "Decided", zh = "已定的事")) }
                    items(archive.decisions) { Decision(it) }
                }
            }
        }
    }
}

@Composable
private fun QuestionDetail(row: CoordinatorRow, lang: UiLanguage, onDraft: (String) -> Unit, onReply: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).imePadding().padding(bottom = 16.dp)) {
        Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(row.task.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            listOfNotNull(row.task.topic, row.task.note).joinToString(" · ").ifEmpty { null }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, color = secondaryTint) }
            row.task.details?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        }
        QuestionAnswer(row, lang, onDraft, onReply)
    }
}

@Composable
private fun Card(
    color: Color = MaterialTheme.colorScheme.surfaceContainerLow,
    content: Color = MaterialTheme.colorScheme.onSurface,
    body: @Composable ColumnScope.() -> Unit,
) {
    Surface(color = color, contentColor = content, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) { Column(Modifier.padding(bottom = 4.dp), content = body) }
}

@Composable
private fun Failure(text: String, modifier: Modifier = Modifier) =
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error, modifier = modifier.semantics { liveRegion = LiveRegionMode.Polite })

@Composable
private fun Decision(text: String) = Text("· $text", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp))

@Composable
private fun PartHeading(text: String) =
    Text(text, style = MaterialTheme.typography.labelLarge, color = secondaryTint, modifier = Modifier.padding(start = 12.dp, top = 12.dp, bottom = 2.dp).semantics { heading() })

@Composable
private fun Chevron() = Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, modifier = Modifier.size(18.dp))

private fun Modifier.line(onClick: () -> Unit) = fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).heightIn(min = MIN_TOUCH_TARGET).padding(horizontal = 12.dp)

@Composable
private fun PlainLine(text: String, onClick: () -> Unit) {
    Row(Modifier.line(onClick), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Chevron()
    }
}

/** A name with a quiet line under it. */
@Composable
private fun LineRow(name: String, line: AnnotatedString, strong: Boolean = false, onClick: () -> Unit) {
    Row(Modifier.line(onClick).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, fontWeight = if (strong) FontWeight.Medium else null, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(line, style = MaterialTheme.typography.bodySmall, color = secondaryTint, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Chevron()
    }
}

/** A whole group in one line. */
@Composable
private fun GroupLine(title: String, hint: String?, strong: Boolean = false, onClick: () -> Unit) {
    Row(Modifier.line(onClick), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(title, style = MaterialTheme.typography.bodyMedium, fontWeight = if (strong) FontWeight.Medium else null)
        Text(hint.orEmpty(), style = MaterialTheme.typography.bodySmall, color = secondaryTint, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        Chevron()
    }
}

/** A group's name and count; with [onFold], all of it folds the group to this line. */
@Composable
private fun GroupHeading(title: String, folded: Boolean = false, lang: UiLanguage = UiLanguage.ZH, onFold: (() -> Unit)? = null) {
    if (onFold == null) {
        Text(title, style = MaterialTheme.typography.titleSmall, color = secondaryTint, modifier = Modifier.padding(start = 12.dp, top = 10.dp, bottom = 2.dp).semantics { heading() })
        return
    }
    Row(
        modifier = Modifier.line(onFold).semantics {
            heading()
            stateDescription = if (folded) lang.pick(en = "Collapsed", zh = "已折叠") else lang.pick(en = "Expanded", zh = "已展开")
        },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(title, style = MaterialTheme.typography.titleSmall, color = secondaryTint)
        Icon(if (folded) Icons.AutoMirrored.Filled.KeyboardArrowRight else Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = secondaryTint, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun QuestionRow(row: CoordinatorRow, lang: UiLanguage, onClick: () -> Unit) {
    Row(Modifier.line(onClick), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f)) {
            Text(row.task.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (row.question == null) coordinatorLine(row.task, lang)?.let { Text(it, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        val answer = row.answer
        if (answer?.failed != null || row.task.undelivered) Text(if (answer?.failed != null) lang.pick(en = "Not sent", zh = "没发出") else lang.pick(en = "Last answer didn't arrive", zh = "上次没送到"), style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.error, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        else if (!answer?.draft.isNullOrEmpty()) Text(lang.pick(en = "Being written", zh = "写了一半"), style = MaterialTheme.typography.labelMedium)
        row.worker?.let { ProviderBadge(it.program, size = 20.dp) }
        Chevron()
    }
}

/** A thing by its name. Its terminal opens from it; one without shows, once pressed, all that is written of it. */
@Composable
private fun DetailRow(row: CoordinatorRow, actions: PlanActions, lines: Int, day: Boolean = false) {
    var whole by remember { mutableStateOf(false) }
    val words = listOfNotNull(coordinatorLine(row.task, actions.lang), row.task.details, row.task.options.joinToString("\n") { "- $it" }.ifEmpty { null }).joinToString("\n")
    Row(Modifier.line { row.worker?.let { actions.openTerminal(it.id) } ?: run { whole = !whole } }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Column(Modifier.weight(1f)) {
            Text(row.task.name, style = MaterialTheme.typography.bodyLarge, maxLines = if (lines < 2) 1 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
            if (words.isNotEmpty() && lines > 0) Text(words, style = MaterialTheme.typography.bodySmall, color = secondaryTint, maxLines = if (whole) Int.MAX_VALUE else lines, overflow = TextOverflow.Ellipsis)
        }
        if (day) row.task.at?.let { Text(it.drop(5), style = MaterialTheme.typography.bodySmall, color = secondaryTint) }
        row.worker?.let {
            ProviderBadge(it.program, size = 20.dp)
            Chevron()
        }
        if (row.task.gone.isNotEmpty()) {
            if (row.task.resumable.isNotEmpty()) TextButton(onClick = { actions.resume(listOf(row.task)) }, enabled = !actions.busy) { Text(actions.lang.pick(en = "Resume", zh = "恢复")) }
            else TextButton(onClick = { actions.handOutAgain(listOf(row.task)) }, enabled = !actions.busy) { Text(actions.lang.pick(en = "Hand out again", zh = "重新派")) }
            IconButton(onClick = { actions.putAway(listOf(row.task)) }, enabled = !actions.busy) { Icon(Icons.Filled.Close, contentDescription = actions.lang.pick(en = "Not needed", zh = "不要了"), tint = secondaryTint, modifier = Modifier.size(18.dp)) }
        }
    }
}

/** What can be done next about things that stopped for one reason. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StoppedButtons(rows: List<CoordinatorRow>, actions: PlanActions, onLook: (() -> Unit)? = null) {
    val lang = actions.lang
    val resumable = rows.map { it.task }.filter { it.resumable.isNotEmpty() }
    val lost = rows.map { it.task }.filter { it.resumable.isEmpty() && it.worker == null }
    FlowRow(Modifier.fillMaxWidth().padding(horizontal = 12.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (resumable.isNotEmpty()) {
            FilledTonalButton(onClick = { actions.resume(resumable) }, enabled = !actions.busy) {
                Text(if (actions.busy) lang.pick(en = "One moment…", zh = "正在处理…") else if (rows.size > 1) lang.pick(en = "Resume all ${resumable.size}", zh = "恢复全部 ${resumable.size} 件") else lang.pick(en = "Resume", zh = "恢复"))
            }
        } else if (lost.isNotEmpty()) {
            FilledTonalButton(onClick = { actions.handOutAgain(lost) }, enabled = !actions.busy) { Text(lang.pick(en = "Have it handed out again", zh = "让总协调者重新派")) }
        }
        rows.singleOrNull()?.worker?.let { worker -> FilledTonalButton(onClick = { actions.openTerminal(worker.id) }) { Text(lang.pick(en = "Open its terminal", zh = "打开终端看看")) } }
        if (onLook != null) TextButton(onClick = onLook) { Text(lang.pick(en = "One by one", zh = "逐个看")) }
        val gone = rows.map { it.task }.filter { it.gone.isNotEmpty() }
        if (gone.isNotEmpty()) TextButton(onClick = { actions.putAway(gone) }, enabled = !actions.busy) { Text(lang.pick(en = "Not needed", zh = "不要了"), color = secondaryTint) }
    }
}

/** Things that stopped for one reason, said once, with what can be done about them. */
@Composable
private fun StoppedCard(trouble: OverviewTrouble, rows: List<CoordinatorRow>, actions: PlanActions, onLook: () -> Unit) {
    val lang = actions.lang
    val only = rows.singleOrNull()
    val gone = rows.sumOf { it.task.gone.size }
    val silent = gone - rows.sumOf { it.task.resumable.size }
    val talks = when {
        gone == 0 -> null
        silent == 0 -> lang.pick(en = "conversation kept, can go on", zh = "对话还在，可以接着做")
        silent == gone -> lang.pick(en = "no conversation on record", zh = "没有记下对话，恢复不了")
        else -> lang.pick(en = "$silent have no conversation on record", zh = "其中 $silent 件没有记下对话")
    }
    Card {
        Column(Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp)) {
            only?.let { Text(it.task.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            val reason = troubleWord(trouble, lang).let { if (only != null) it else lang.pick(en = "${rows.size} things: $it", zh = "${rows.size} 件：$it") }
            Text(listOfNotNull(reason, talks).joinToString(" · "), style = MaterialTheme.typography.bodyMedium, color = if (only != null) secondaryTint else Color.Unspecified)
            only?.worker?.statusMessage?.takeIf { trouble == OverviewTrouble.ERROR }?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = secondaryTint, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
        StoppedButtons(rows, actions, onLook.takeIf { only == null })
    }
}

@Composable
private fun LeftoverButtons(leftover: OverviewLeftover, actions: PlanActions, modifier: Modifier = Modifier) {
    val lang = actions.lang
    Row(modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (leftover.carriedOn) Text(lang.pick(en = "Asked. It is going through the list.", zh = "已经告诉它了，等它重写清单。"), style = MaterialTheme.typography.bodySmall, color = secondaryTint, modifier = Modifier.weight(1f))
        else FilledTonalButton(onClick = actions::carryOn, enabled = !actions.busy) { Text(lang.pick(en = "Carry on with it", zh = "让它接着做")) }
        TextButton(onClick = actions::putAwayLeftover, enabled = !actions.busy) { Text(lang.pick(en = "Not needed", zh = "不要了"), color = secondaryTint) }
    }
}

private fun leftoverParts(leftover: OverviewLeftover, lang: UiLanguage): AnnotatedString {
    val asked = leftover.undone.count { it.asks }
    val stopped = leftover.undone.count { it.state == OverviewState.STOPPED }
    val others = leftover.undone.size - asked - stopped
    return AnnotatedString(
        listOfNotNull(
            asked.takeIf { it > 0 }?.let { lang.pick(en = "$it questions", zh = "$it 个问题") },
            stopped.takeIf { it > 0 }?.let { lang.pick(en = "$it stopped", zh = "$it 件停了") },
            others.takeIf { it > 0 }?.let { lang.pick(en = "$it others", zh = "$it 件其他") },
        ).joinToString(" · "),
    )
}

private fun topicWord(name: String, lang: UiLanguage) = name.ifEmpty { lang.pick(en = "Not sorted", zh = "没归类") }

@Composable
private fun topicCounts(topic: OverviewTopic, lang: UiLanguage): AnnotatedString {
    val warning = AppColors.status.warning
    val rest = listOfNotNull(
        topic.doing.takeIf { it > 0 }?.let { lang.pick(en = "$it working", zh = "$it 在做") },
        topic.done.takeIf { it > 0 }?.let { lang.pick(en = "$it done", zh = "$it 做完") },
    ).joinToString(" · ")
    return buildAnnotatedString {
        if (topic.stuck > 0) {
            withStyle(SpanStyle(color = warning, fontWeight = FontWeight.Medium)) { append(lang.pick(en = "${topic.stuck} stuck", zh = "${topic.stuck} 卡住")) }
            if (rest.isNotEmpty()) append(" · ")
        }
        append(rest)
    }
}

private fun stateWord(state: OverviewState, lang: UiLanguage): String = when (state) {
    OverviewState.DECIDE -> lang.pick(en = "Needs you", zh = "等你定")
    OverviewState.STOPPED -> lang.pick(en = "Stopped", zh = "停了")
    OverviewState.DOING -> lang.pick(en = "In progress", zh = "正在做")
    OverviewState.REVIEW -> lang.pick(en = "Waiting for the coordinator to look", zh = "等总协调者看")
    OverviewState.INSTALL -> lang.pick(en = "To install", zh = "待安装")
    OverviewState.UNCLEAR -> lang.pick(en = "Unclear", zh = "状态不明")
    OverviewState.QUEUED -> lang.pick(en = "Queued", zh = "排队")
    OverviewState.DONE -> lang.pick(en = "Done", zh = "已完成")
    OverviewState.OTHER -> lang.pick(en = "Other terminals", zh = "其他终端")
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
