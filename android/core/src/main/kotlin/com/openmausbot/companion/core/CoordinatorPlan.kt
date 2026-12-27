package com.openmausbot.companion.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** `OverviewState` of `shared/coordinator-overview.ts`, in the order rows come. A word a newer computer adds reads as [UNCLEAR]. */
@Serializable
enum class OverviewState {
    @SerialName("decide") DECIDE,
    @SerialName("doing") DOING,
    @SerialName("install") INSTALL,
    @SerialName("unclear") UNCLEAR,
    @SerialName("queued") QUEUED,
    @SerialName("answered") ANSWERED,
    @SerialName("before") BEFORE,
    @SerialName("done") DONE,
    @SerialName("other") OTHER,
}

/** Why nobody is on a row. A word a newer computer adds reads as none. */
@Serializable
enum class OverviewTrouble {
    @SerialName("error") ERROR,
    @SerialName("lost") LOST,
    @SerialName("shell") SHELL,
    @SerialName("nobody") NOBODY,
}

/** `OverviewRow` of `shared/coordinator-overview.ts`. [name] is empty for a worker nobody named; [worker] is an [ExternalAgent.id]. */
@Serializable
data class OverviewRow(
    val key: String,
    val name: String = "",
    val state: OverviewState = OverviewState.UNCLEAR,
    val trouble: OverviewTrouble? = null,
    val stopped: Boolean = false,
    val asks: Boolean = false,
    val note: String? = null,
    val details: String? = null,
    val options: List<String> = emptyList(),
    val worker: String? = null,
    val helpers: Int = 0,
    val progress: String? = null,
)

/** `GET /api/external-agents/:id/overview`: what a space's coordinator has in hand, as the computer worked it out. */
@Serializable
data class CoordinatorOverview(
    val goal: String = "",
    val rows: List<OverviewRow> = emptyList(),
    val decisions: List<String> = emptyList(),
    val writtenAt: String? = null,
    val unread: Boolean = false,
)

/** A question as the coordinator asked it; [options] are its choices. */
@Serializable
data class CoordinatorQuestion(val name: String, val note: String? = null, val details: String? = null, val options: List<String> = emptyList())

fun OverviewRow.question() = CoordinatorQuestion(name, note, details, options)

/** What the person answered, or is writing, to a question. [sent] went a moment ago, while the overview's `writtenAt` was [listAt]; [failed] says why it did not go. */
@Serializable
data class CoordinatorAnswer(val task: CoordinatorQuestion, val draft: String = "", val sent: String? = null, val failed: String? = null, val listAt: String? = null)

/** Lets go of what was sent once the computer has seen it or the coordinator wrote again; words still being written stay. */
fun settleAnswers(answers: Map<String, CoordinatorAnswer>, overview: CoordinatorOverview): Map<String, CoordinatorAnswer> =
    answers.filter { (name, answer) ->
        val asked = overview.rows.any { it.asks && it.name == name }
        if (answer.sent == null) asked || answer.draft.isNotEmpty() else asked && overview.writtenAt == answer.listAt
    }

/** The questions that still wait for the person. */
fun CoordinatorOverview.openQuestions(answers: Map<String, CoordinatorAnswer>): List<OverviewRow> =
    rows.filter { it.state == OverviewState.DECIDE && it.asks && answers[it.name]?.sent == null }

/** One row as it is drawn: [task] under the name it shows, the answer being written on it, and the open terminal on it. */
data class CoordinatorRow(val task: OverviewRow, val question: CoordinatorQuestion? = null, val answer: CoordinatorAnswer? = null, val worker: ExternalAgent? = null) {
    val key: String get() = task.key
}

/** What a coordinator has open, in the computer's order: a question leaves as soon as it is answered here, and words written to one it no longer asks stay. */
fun coordinatorRows(overview: CoordinatorOverview, answers: Map<String, CoordinatorAnswer>, agents: List<ExternalAgent>, lang: UiLanguage): List<CoordinatorRow> {
    val asked = overview.rows.filter { it.asks }.mapTo(HashSet()) { it.name }
    val gone = answers.filter { (name, answer) -> answer.sent == null && name !in asked }.map { (name, answer) ->
        val note = lang.pick(en = "The coordinator no longer asks this", zh = "总协调者已经不问这个了")
        CoordinatorRow(OverviewRow("? $name", name, OverviewState.DECIDE, asks = true, note = note, details = answer.task.details), answer.task, answer)
    }
    return gone + overview.rows.mapNotNull { row ->
        if (row.state == OverviewState.DONE || row.state == OverviewState.OTHER || (row.asks && answers[row.name]?.sent != null)) return@mapNotNull null
        val worker = agents.find { it.id == row.worker }
        CoordinatorRow(
            task = if (row.name.isEmpty() && worker != null) row.copy(name = Spaces.title(worker, lang)) else row,
            question = if (row.asks) row.question() else null,
            answer = if (row.asks) answers[row.name] else null,
            worker = worker,
        )
    }
}

/** The one line under a row's name. It never carries a program's own status word. */
fun coordinatorLine(row: OverviewRow, lang: UiLanguage): String? = when (row.state) {
    OverviewState.DOING -> {
        val word = when (row.trouble) {
            OverviewTrouble.ERROR -> lang.pick(en = "Stopped on an error", zh = "出错停了")
            OverviewTrouble.LOST -> lang.pick(en = "Nobody is on it: its worker quit or was closed", zh = "没人在做：工人已退出或被关掉")
            OverviewTrouble.SHELL -> lang.pick(en = "Nobody is on it: no AI is running in its terminal", zh = "没人在做：终端里没有 AI 在跑")
            OverviewTrouble.NOBODY -> lang.pick(en = "Nobody is on it yet", zh = "还没有人在做")
            null -> if (row.stopped) lang.pick(en = "Stopped; waiting for the coordinator to look", zh = "停下了，等总协调者看") else row.progress
        }
        val helpers = row.helpers.takeIf { it > 0 }?.let { lang.pick(en = if (it == 1) "1 more terminal" else "$it more terminals", zh = "另开了 $it 个终端") }
        listOfNotNull(word, helpers).joinToString(" · ").ifEmpty { null }
    }
    OverviewState.DECIDE, OverviewState.ANSWERED -> if (row.asks) row.note else lang.pick(en = "Its worker is waiting for you", zh = "工人在等你处理")
    OverviewState.INSTALL, OverviewState.UNCLEAR -> row.note
    else -> null
}

/** What is open in one line, such as "2 项等你定 · 1 项在做"; empty when nothing of it is worth a count. */
fun coordinatorCounts(rows: List<CoordinatorRow>, lang: UiLanguage): String {
    fun count(which: (OverviewRow) -> Boolean) = rows.count { which(it.task) }.takeIf { it > 0 }
    return listOfNotNull(
        count { it.state == OverviewState.DECIDE }?.let { lang.pick(en = "$it needs you", zh = "$it 项等你定") },
        count { it.trouble != null }?.let { lang.pick(en = "$it with nobody on them", zh = "$it 项没人在做") },
        count { it.state == OverviewState.DOING && it.trouble == null }?.let { lang.pick(en = "$it in progress", zh = "$it 项在做") },
        count { it.state == OverviewState.INSTALL }?.let { lang.pick(en = "$it to install", zh = "$it 项待安装") },
        count { it.state == OverviewState.UNCLEAR }?.let { lang.pick(en = "$it unclear", zh = "$it 项状态不明") },
    ).joinToString(" · ")
}

/** The quiet line under the groups: how fresh the rows are, in the phone's own time. */
fun coordinatorFootnote(overview: CoordinatorOverview, lang: UiLanguage, zone: ZoneId = ZoneId.systemDefault()): String? {
    if (overview.unread) return lang.pick(en = "The coordinator's notes could not be read; only what is in progress is shown", zh = "读不到总协调者记的任务，这里只有正在做的")
    val at = overview.writtenAt?.let { runCatching { Instant.parse(it) }.getOrNull() } ?: return null
    val time = DateTimeFormatter.ofPattern("HH:mm").withZone(zone).format(at)
    return lang.pick(en = "In progress is live; the rest is what the coordinator noted, last at $time", zh = "正在做是实时的；其余由总协调者记，上次更新 $time")
}
