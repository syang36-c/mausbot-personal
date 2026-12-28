package com.openmausbot.companion.ui.spaces

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.CoordinatorRow
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.FlowEvent
import com.openmausbot.companion.core.FlowWhat
import com.openmausbot.companion.core.OverviewItem
import com.openmausbot.companion.core.OverviewState
import com.openmausbot.companion.core.OverviewStep
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.whyStopped
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.AttachmentImageRules
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.decodeAttachmentImage
import com.openmausbot.companion.ui.secondaryTint
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal val SMALL = TextStyle(fontSize = 13.sp, lineHeight = 16.sp)
internal val QUIET = TextStyle(fontSize = 14.sp, lineHeight = 20.sp)
internal val BODY = TextStyle(fontSize = 16.sp, lineHeight = 22.sp)
internal val HEAD = TextStyle(fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold, lineBreak = LineBreak.Heading)

/** Rows stand right under one another, and all that is in hand has to fit on one screen. */
internal val ROW_HEIGHT = 44.dp
private val BACK_WIDTH = 36.dp
private val STEP_WIDTH = 28.dp
private val END_WIDTH = 34.dp

internal fun stepWord(step: OverviewStep, lang: UiLanguage): String = when (step) {
    OverviewStep.ASK -> lang.pick(en = "Ask", zh = "问清")
    OverviewStep.DO -> lang.pick(en = "Do", zh = "做")
    OverviewStep.REVIEW -> lang.pick(en = "Rev", zh = "审")
    OverviewStep.INSTALL -> lang.pick(en = "Inst", zh = "装")
    OverviewStep.DONE -> lang.pick(en = "Done", zh = "好了")
}

private fun engineWord(engine: String) = if (engine == "agy" || engine == "antigravity") "agy" else engine.replaceFirstChar(Char::uppercase)

@Composable
private fun EngineBadge(engine: String, size: Dp) = ProviderBadge(if (engine == "agy") "antigravity" else engine, size = size, modifier = Modifier.semantics { contentDescription = engineWord(engine) })

/** How far the rings of what is going on have turned, in degrees: one clock for all of a page. */
internal val LocalTurning = compositionLocalOf<State<Float>> { mutableStateOf(0f) }

@Composable
internal fun rememberTurning(): State<Float> =
    rememberInfiniteTransition(label = "working").animateFloat(0f, 360f, infiniteRepeatable(tween(1_100, easing = LinearEasing)), label = "turn")

/** A word that may stand out of its narrow column rather than break. */
@Composable
internal fun ColumnWord(text: String, color: Color, style: TextStyle = SMALL, weight: FontWeight? = null) =
    Text(text, style = style, color = color, fontWeight = weight, maxLines = 1, softWrap = false, modifier = Modifier.wrapContentWidth(unbounded = true))

/** Name, how often it came back, the five steps, and whose turn it is. */
@Composable
internal fun PlanGrid(modifier: Modifier, name: @Composable RowScope.() -> Unit, back: @Composable BoxScope.() -> Unit, end: @Composable BoxScope.() -> Unit = {}, step: @Composable BoxScope.(OverviewStep) -> Unit) {
    Row(modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).padding(end = 6.dp), verticalAlignment = Alignment.CenterVertically, content = name)
        Box(Modifier.width(BACK_WIDTH).padding(end = 8.dp), contentAlignment = Alignment.Center, content = back)
        OverviewStep.entries.forEach { each -> Box(Modifier.width(STEP_WIDTH), contentAlignment = Alignment.Center) { step(each) } }
        Box(Modifier.width(END_WIDTH), contentAlignment = Alignment.Center, content = end)
    }
}

/** What a thing does at the step it is at. */
private enum class Mark { YOU, STOPPED, WORKING, WAITING, DONE, UNCLEAR }

private fun markOf(row: CoordinatorRow): Mark = when (row.task.state) {
    OverviewState.DECIDE -> Mark.YOU
    OverviewState.STOPPED -> Mark.STOPPED
    OverviewState.DONE -> Mark.DONE
    OverviewState.UNCLEAR -> Mark.UNCLEAR
    OverviewState.DOING -> if (row.worker?.let { it.attention == "working" } ?: (row.task.item != null)) Mark.WORKING else Mark.WAITING
    else -> Mark.WAITING
}

private fun waitsItsTurn(row: CoordinatorRow) =
    row.task.state == OverviewState.QUEUED || row.task.state == OverviewState.INSTALL || (row.task.state == OverviewState.REVIEW && row.task.item != null)

/** The sign of what stopped, in the page's one line weight. */
@Composable
internal fun StoppedSign(size: Dp) {
    val color = AppColors.status.warning
    Canvas(Modifier.size(size)) {
        val line = this.size.width * 0.1f
        drawCircle(color, radius = (this.size.width - line) / 2, style = Stroke(line))
        drawLine(color, Offset(center.x, this.size.height * 0.29f), Offset(center.x, this.size.height * 0.54f), line, StrokeCap.Round)
        drawCircle(color, radius = line * 0.65f, center = Offset(center.x, this.size.height * 0.7f))
    }
}

@Composable
private fun MarkSign(mark: Mark) {
    val success = AppColors.status.success
    val quiet = secondaryTint
    when (mark) {
        Mark.YOU -> Canvas(Modifier.size(10.dp)) { drawCircle(success) }
        Mark.STOPPED -> StoppedSign(14.dp)
        Mark.WORKING -> {
            val turning = LocalTurning.current
            Canvas(Modifier.size(12.dp)) {
                val ring = Stroke(2.dp.toPx())
                val inset = ring.width / 2
                drawCircle(success.copy(alpha = 0.25f), radius = size.width / 2 - inset, style = ring)
                drawArc(success, turning.value - 90f, 100f, useCenter = false, topLeft = Offset(inset, inset), size = androidx.compose.ui.geometry.Size(size.width - ring.width, size.height - ring.width), style = ring)
            }
        }
        Mark.WAITING -> Canvas(Modifier.size(11.dp)) { drawCircle(quiet, radius = size.width / 2 - 0.5.dp.toPx(), style = Stroke(1.dp.toPx())) }
        Mark.DONE -> Icon(Icons.Filled.Check, contentDescription = null, tint = success, modifier = Modifier.size(14.dp))
        Mark.UNCLEAR -> Text("?", style = SMALL, color = quiet)
    }
}

/** One of the five steps of [row], joined to the one before it. Of anything but a job and a question only where it is is known. */
@Composable
private fun BoxScope.RoadStep(step: OverviewStep, row: CoordinatorRow, item: OverviewItem?, modifier: Modifier) {
    val at = row.task.step ?: return
    val steps = if (row.task.asks) OverviewStep.entries else item?.steps
    if (steps == null) {
        if (step == at) MarkSign(markOf(row))
        return
    }
    val first = steps.firstOrNull() ?: at
    if (step < first) return
    val ink = MaterialTheme.colorScheme.onSurface.copy(alpha = if (step <= at) 0.7f else 0.3f)
    val hollow = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.55f)
    val isSkipped = step !in steps
    Box(
        modifier.height(16.dp).drawBehind {
            val line = 1.5.dp.toPx()
            val gap = 9.dp.toPx()
            if (step > first) drawLine(ink, Offset(-size.width / 2 + gap, center.y), Offset(size.width / 2 - gap, center.y), line)
            if (step == at) return@drawBehind
            if (isSkipped) drawLine(ink, Offset(center.x - gap, center.y), Offset(center.x + gap, center.y), line)
            else if (step < at) drawCircle(ink, 3.dp.toPx())
            else drawCircle(hollow, 3.dp.toPx() - line / 2, style = Stroke(line))
        },
        contentAlignment = Alignment.Center,
    ) { if (step == at) MarkSign(markOf(row)) }
}

private fun engineOf(row: CoordinatorRow, item: OverviewItem?) = item?.runs?.lastOrNull()?.engine ?: row.worker?.program

/** What the marks of [row] say, for whoever does not see them. */
private fun spoken(row: CoordinatorRow, item: OverviewItem?, lang: UiLanguage): String = listOfNotNull(
    when (markOf(row)) {
        Mark.YOU -> if (row.task.asks) stateWord(OverviewState.DECIDE, lang) else workerWaits(lang)
        Mark.STOPPED, Mark.UNCLEAR -> stateWord(row.task.state, lang)
        else -> if (waitsItsTurn(row)) stateWord(OverviewState.QUEUED, lang) else engineOf(row, item)?.let(::engineWord)
    },
    row.task.step?.let { stepWord(it, lang) },
    item?.timesBack?.takeIf { it > 0 }?.let { lang.pick(en = "sent back $it times", zh = "退回 $it 次") },
).joinToString(" · ")

internal fun workerWaits(lang: UiLanguage) = lang.pick(en = "Its worker is waiting for you", zh = "工人在等你处理")

/** A thing in one row: its name, and where it is on its way. */
@Composable
internal fun JobRow(row: CoordinatorRow, item: OverviewItem?, lang: UiLanguage, onClick: () -> Unit) {
    val back = item?.timesBack ?: 0
    val said = spoken(row, item, lang)
    val failed = when {
        row.answer?.failed != null -> lang.pick(en = "Not sent", zh = "没发出")
        row.task.undelivered -> lang.pick(en = "Last answer didn't arrive", zh = "上次没送到")
        else -> null
    }
    PlanGrid(
        modifier = Modifier.clip(RoundedCornerShape(12.dp)).clickable(role = Role.Button, onClick = onClick).semantics { stateDescription = said }.heightIn(min = ROW_HEIGHT),
        name = {
            Column(Modifier.padding(vertical = 4.dp)) {
                Text(row.task.name, fontSize = 15.sp, lineHeight = 20.sp, color = secondaryTint, maxLines = 2, overflow = TextOverflow.Ellipsis)
                failed?.let { Text(it, style = SMALL, color = MaterialTheme.colorScheme.error) }
            }
        },
        back = { if (back > 0) Text("$back", style = SMALL, fontWeight = if (back > 1) FontWeight.SemiBold else null, color = if (back > 1) AppColors.status.warning else secondaryTint, modifier = Modifier.clearAndSetSemantics {}) },
        end = {
            val engine = engineOf(row, item)
            Box(Modifier.clearAndSetSemantics {}) {
                when {
                    markOf(row) == Mark.YOU -> ColumnWord(lang.pick(en = "You", zh = "你"), AppColors.status.success, weight = FontWeight.Medium)
                    markOf(row) == Mark.UNCLEAR -> MarkSign(Mark.UNCLEAR)
                    waitsItsTurn(row) -> ColumnWord(stateWord(OverviewState.QUEUED, lang), secondaryTint)
                    engine != null -> EngineBadge(engine, 18.dp)
                }
            }
        },
    ) { step -> RoadStep(step, row, item, Modifier.width(STEP_WIDTH)) }
}

/** The steps with their names and who was on each. */
@Composable
private fun LongRoad(row: CoordinatorRow, item: OverviewItem, at: OverviewStep, lang: UiLanguage) {
    Row(Modifier.fillMaxWidth().padding(top = 10.dp)) {
        OverviewStep.entries.forEach { step ->
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) {}, horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.fillMaxWidth().height(20.dp), contentAlignment = Alignment.Center) { RoadStep(step, row, item, Modifier.fillMaxWidth()) }
                if (step in item.steps) {
                    ColumnWord(stepWord(step, lang), if (step == at) MaterialTheme.colorScheme.onSurface else secondaryTint, weight = FontWeight.SemiBold.takeIf { step == at })
                    Box(Modifier.heightIn(min = 22.dp).padding(top = 4.dp), contentAlignment = Alignment.Center) {
                        val role = when (step) {
                            OverviewStep.DO -> "write"
                            OverviewStep.REVIEW -> "review"
                            OverviewStep.INSTALL -> "install"
                            else -> null
                        }
                        when {
                            step > at || step == OverviewStep.ASK -> Unit
                            step == OverviewStep.DONE -> row.task.at?.let { ColumnWord(it.drop(5), secondaryTint) }
                            step == at && waitsItsTurn(row) -> ColumnWord(stateWord(OverviewState.QUEUED, lang), secondaryTint)
                            else -> item.runs.lastOrNull { it.role == role }?.let { EngineBadge(it.engine, 16.dp) }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun PartHeading(text: String) = Text(text, style = QUIET, color = secondaryTint, modifier = Modifier.padding(top = 16.dp, bottom = 2.dp).semantics { heading() })

@Composable
internal fun Bullet(text: String) {
    Row(Modifier.padding(vertical = 2.dp)) {
        Text("•", style = BODY, color = secondaryTint, modifier = Modifier.width(18.dp).clearAndSetSemantics {})
        Text(text, style = BODY)
    }
}

/** The pictures handed in with a job. One the computer does not give out is not there. */
@Composable
private fun Shots(paths: List<String>, lead: ExternalAgent, lang: UiLanguage, onOpen: (DownloadedFile) -> Unit) {
    val session = LocalCompanion.current.session
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        paths.forEachIndexed { index, path ->
            val shot by produceState<Pair<DownloadedFile, ImageBitmap>?>(null, lead.id, path) {
                val file = session.externalShot(lead, path).getOrNull() ?: return@produceState
                value = withContext(Dispatchers.Default) { decodeAttachmentImage(file.data, AttachmentImageRules.THUMBNAIL_EDGE) }?.let { file to it }
            }
            shot?.let { (file, picture) ->
                Surface(onClick = { onOpen(file) }, shape = RoundedCornerShape(12.dp), border = BorderStroke(1.dp, AppColors.status.hairline), modifier = Modifier.padding(top = 10.dp).height(150.dp)) {
                    Image(picture, contentDescription = lang.pick(en = "Screenshot ${index + 1}", zh = "截图 ${index + 1}"), contentScale = ContentScale.FillHeight, modifier = Modifier.fillMaxHeight())
                }
            }
        }
    }
}

private fun eventWord(what: FlowWhat, event: FlowEvent, lang: UiLanguage): String = when (what) {
    FlowWhat.HANDED -> lang.pick(en = "Handed in", zh = "做好，交上来")
    FlowWhat.FIXED -> lang.pick(en = "Fixed", zh = "改好")
    FlowWhat.FOUND -> lang.pick(en = "Looked into, handed in", zh = "查完，交上来")
    FlowWhat.BACK -> lang.pick(en = "Sent back", zh = "退回")
    FlowWhat.PASSED -> if (!event.sameEngine) lang.pick(en = "Passed", zh = "通过") else {
        val away = if (event.engine == "claude") "agy" else "Claude"
        val here = if (event.engine == "claude") "Claude" else "agy"
        lang.pick(en = "Passed ($away is out of quota; another $here reviewed)", zh = "通过（$away 额度用完，换 $here 另一个人审）")
    }
    FlowWhat.INSTALLED -> lang.pick(en = "Installed", zh = "装好")
    FlowWhat.STOPPED -> lang.pick(en = "Stopped", zh = "停了")
    FlowWhat.RESUMED -> lang.pick(en = "Went on", zh = "接着做")
    FlowWhat.REVIEWING -> lang.pick(en = "Review began", zh = "开始审")
    FlowWhat.REVIEWING_AGAIN -> lang.pick(en = "Second look began", zh = "开始复看")
    FlowWhat.INSTALLING -> lang.pick(en = "Installing", zh = "开始装")
}

/** What happened to a job, oldest first; with the day where not all of it is today. */
@Composable
private fun Log(log: List<FlowEvent>, lang: UiLanguage) {
    val zone = ZoneId.systemDefault()
    val isToday = log.all { Instant.ofEpochMilli(it.at).atZone(zone).toLocalDate() == LocalDate.now(zone) }
    val clock = remember(isToday) { DateTimeFormatter.ofPattern(if (isToday) "HH:mm" else "M/d HH:mm").withZone(zone) }
    HorizontalDivider(Modifier.padding(top = 16.dp, bottom = 8.dp), color = AppColors.status.hairline)
    for (event in log) {
        val what = event.what ?: continue
        Row(Modifier.semantics(mergeDescendants = true) {}.padding(vertical = 3.dp)) {
            Text(clock.format(Instant.ofEpochMilli(event.at)), style = SMALL, color = secondaryTint, maxLines = 1, softWrap = false, modifier = Modifier.width(if (isToday) 46.dp else 84.dp).padding(top = 3.dp))
            Box(Modifier.width(30.dp).height(22.dp), contentAlignment = Alignment.CenterStart) { event.engine?.let { EngineBadge(it, 16.dp) } }
            val word = eventWord(what, event, lang)
            val warning = AppColors.status.warning
            Text(
                buildAnnotatedString {
                    if (what == FlowWhat.BACK) withStyle(SpanStyle(color = warning, fontWeight = FontWeight.Medium)) { append(word) } else append(word)
                    event.note?.let { append(lang.pick(en = ": ", zh = "：") + it) }
                },
                style = BODY,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/** One thing with all there is on record of it. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun JobDetail(row: CoordinatorRow, item: OverviewItem?, lead: ExternalAgent, actions: PlanActions, onOpenShot: (DownloadedFile) -> Unit) {
    val lang = actions.lang
    val task = row.task
    val isStopped = task.state == OverviewState.STOPPED
    Text(task.name, style = HEAD, modifier = Modifier.semantics { heading() })
    val at = task.step
    if (item != null && at != null) LongRoad(row, item, at, lang)
    val words = listOfNotNull(
        stateWord(task.state, lang).takeIf { item == null && !isStopped },
        task.helpers.takeIf { it > 0 }?.let { lang.pick(en = if (it == 1) "1 more terminal" else "$it more terminals", zh = "另开了 $it 个终端") },
        task.at?.drop(5)?.takeIf { item == null },
    ).joinToString(" · ")
    if (words.isNotEmpty()) Text(words, style = QUIET, color = secondaryTint)
    if (isStopped) Text(whyStopped(task, lang), style = BODY, modifier = Modifier.padding(top = 10.dp))
    else task.note?.let { Text(it, style = BODY, modifier = Modifier.padding(top = 10.dp)) }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(top = 6.dp)) {
        if (isStopped) StoppedButtons(listOf(row), actions)
        else row.worker?.let { worker -> PlanButton(lang.pick(en = "Open terminal", zh = "打开终端")) { actions.openTerminal(worker.id) } }
    }
    item?.report?.let { report ->
        if (report.summary.isNotEmpty()) Text(report.summary, style = BODY, modifier = Modifier.padding(top = 8.dp))
        if (report.shots.isNotEmpty()) Shots(report.shots, lead, lang, onOpenShot)
    }
    (listOfNotNull(task.details) + task.options.map { "- $it" }).joinToString("\n").ifEmpty { null }?.let { Text(it, style = BODY, modifier = Modifier.padding(top = 10.dp)) }
    item?.report?.decided?.takeIf { it.isNotEmpty() }?.let { decided ->
        PartHeading(lang.pick(en = "Settled for you", zh = "我替你定的"))
        decided.forEach { Bullet(it) }
    }
    item?.asked?.answers?.takeIf { it.isNotEmpty() }?.let { answers ->
        PartHeading(lang.pick(en = "Settled by you", zh = "你定的"))
        answers.forEach { (question, answer) ->
            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(question, style = BODY, color = secondaryTint)
                Text(answer, style = BODY)
            }
        }
    }
    task.progress?.takeIf { task.state != OverviewState.DONE }?.let {
        PartHeading(lang.pick(en = "What its worker last said", zh = "工人最近说的话"))
        Text(it, style = BODY, color = secondaryTint)
    }
    item?.log?.takeIf { it.isNotEmpty() }?.let { Log(it, lang) }
    Spacer(Modifier.height(8.dp))
}

@Composable
internal fun PlanButton(text: String, enabled: Boolean = true, onClick: () -> Unit) {
    Surface(onClick = onClick, enabled = enabled, shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.surfaceContainerHigh, border = BorderStroke(1.dp, AppColors.status.hairline), modifier = Modifier.semantics { role = Role.Button }) {
        Box(Modifier.heightIn(min = ROW_HEIGHT).padding(horizontal = 16.dp), contentAlignment = Alignment.Center) { Text(text, fontSize = 15.sp, lineHeight = 20.sp, textAlign = TextAlign.Center) }
    }
}
