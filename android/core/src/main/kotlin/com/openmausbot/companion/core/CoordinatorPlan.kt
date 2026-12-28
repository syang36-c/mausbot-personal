package com.openmausbot.companion.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/** `OverviewState` of `shared/coordinator-overview.ts`, in the order rows come. A word a newer computer adds reads as [UNCLEAR]. */
@Serializable
enum class OverviewState {
    @SerialName("decide") DECIDE,
    @SerialName("stopped") STOPPED,
    @SerialName("doing") DOING,
    @SerialName("review") REVIEW,
    @SerialName("install") INSTALL,
    @SerialName("unclear") UNCLEAR,
    @SerialName("queued") QUEUED,
    @SerialName("done") DONE,
    @SerialName("other") OTHER,
}

/** Why nobody is on a row. A word a newer computer adds reads as none. */
@Serializable
enum class OverviewTrouble {
    @SerialName("error") ERROR,
    @SerialName("restart") RESTART,
    @SerialName("crash") CRASH,
    @SerialName("ended") ENDED,
    @SerialName("shell") SHELL,
    @SerialName("nobody") NOBODY,
    @SerialName("held") HELD,
}

/** `OverviewStep` of `shared/coordinator-overview.ts`, in order. */
@Serializable
enum class OverviewStep {
    @SerialName("ask") ASK,
    @SerialName("do") DO,
    @SerialName("review") REVIEW,
    @SerialName("install") INSTALL,
    @SerialName("done") DONE,
}

/** `OverviewRow` of `shared/coordinator-overview.ts`. [name] is empty for a worker nobody named; [worker] is an [ExternalAgent.id]. */
@Serializable
data class OverviewRow(
    val key: String,
    val name: String = "",
    val state: OverviewState = OverviewState.UNCLEAR,
    val trouble: OverviewTrouble? = null,
    val step: OverviewStep? = null,
    val item: String? = null,
    val topic: String? = null,
    val asks: Boolean = false,
    val undelivered: Boolean = false,
    val later: Boolean = false,
    val note: String? = null,
    val details: String? = null,
    val options: List<String> = emptyList(),
    val worker: String? = null,
    val helpers: Int = 0,
    val progress: String? = null,
    val gone: List<String> = emptyList(),
    val resumable: List<String> = emptyList(),
    val at: String? = null,
    val fresh: Boolean = false,
)

@Serializable
data class FlowRun(val role: String = "", val engine: String = "")

@Serializable
data class FlowReview(val verdict: String = "")

/** [shots] are paths on the coordinator's machine, for [CompanionClient.externalShot]. */
@Serializable
data class FlowReport(val summary: String = "", val decided: List<String> = emptyList(), val shots: List<String> = emptyList())

@Serializable
data class FlowAnswer(val question: String = "", val answer: String = "")

@Serializable
data class FlowAsked(val answers: List<FlowAnswer> = emptyList())

/** What a [FlowEvent] tells. A word a newer computer adds reads as none, and its event is not drawn. */
@Serializable
enum class FlowWhat {
    @SerialName("handed") HANDED,
    @SerialName("fixed") FIXED,
    @SerialName("found") FOUND,
    @SerialName("back") BACK,
    @SerialName("passed") PASSED,
    @SerialName("installed") INSTALLED,
    @SerialName("stopped") STOPPED,
    @SerialName("resumed") RESUMED,
    @SerialName("reviewing") REVIEWING,
    @SerialName("reviewingAgain") REVIEWING_AGAIN,
    @SerialName("installing") INSTALLING,
}

/** `FlowEvent` of `shared/coordinator-overview.ts`; [at] in ms. */
@Serializable
data class FlowEvent(val at: Long = 0, val what: FlowWhat? = null, val engine: String? = null, val note: String? = null, val sameEngine: Boolean = false)

/** What the phone draws of `OverviewItem` of `shared/coordinator-overview.ts`: a job, the steps it goes through and what happened to it. */
@Serializable
data class OverviewItem(
    val id: String,
    val steps: List<OverviewStep> = emptyList(),
    val log: List<FlowEvent> = emptyList(),
    val runs: List<FlowRun> = emptyList(),
    val reviews: List<FlowReview> = emptyList(),
    val report: FlowReport? = null,
    val asked: FlowAsked? = null,
) {
    /** How often a review sent it back. */
    val timesBack: Int get() = reviews.count { it.verdict == "fail" }
}

/** `OverviewAnswer` of `shared/coordinator-overview.ts`: an answer that counts for a question. [text] is the message it went as; [read] once the coordinator has taken it in. */
@Serializable
data class OverviewAnswer(val question: String, val text: String = "", val read: Boolean = false)

/** What an earlier coordinator left and this one has not taken up. */
@Serializable
data class OverviewLeftover(
    val goal: String = "",
    val rows: List<OverviewRow> = emptyList(),
    val decisions: List<String> = emptyList(),
    val writtenAt: String? = null,
    val carriedOn: Boolean = false,
) {
    val undone: List<OverviewRow> get() = rows.filter { it.state != OverviewState.DONE && it.state != OverviewState.OTHER }
}

/** `GET /api/external-agents/:id/overview?archived=1`: what the coordinator moved out of its notes. */
@Serializable
data class ArchivedOverview(val rows: List<OverviewRow> = emptyList(), val decisions: List<String> = emptyList())

@Serializable
data class OverviewFailure(val id: String, val reason: String = "")

/** The answer to `POST /api/external-agents/:id/overview`. */
@Serializable
data class OverviewActionResult(val overview: CoordinatorOverview, val failed: List<OverviewFailure> = emptyList(), val untold: Boolean = false)

/** `GET /api/external-agents/:id/overview`: what a space's coordinator has in hand, as the computer worked it out. */
@Serializable
data class CoordinatorOverview(
    val goal: String = "",
    val rows: List<OverviewRow> = emptyList(),
    val answered: List<OverviewAnswer> = emptyList(),
    val decisions: List<String> = emptyList(),
    val writtenAt: String? = null,
    val unread: Boolean = false,
    val leftover: OverviewLeftover? = null,
    val archived: Int = 0,
    val putAway: String? = null,
    val items: List<OverviewItem> = emptyList(),
    val itemsUnread: Boolean = false,
) {
    /** Nothing was ever handed out. */
    val isBare: Boolean get() = rows.isEmpty() && answered.isEmpty() && leftover == null
}

/** A question as the coordinator asked it; [options] are its choices. */
@Serializable
data class CoordinatorQuestion(val name: String, val note: String? = null, val details: String? = null, val options: List<String> = emptyList())

fun OverviewRow.question() = CoordinatorQuestion(name, note, details, options)

/** What the person answered, or is writing, to a question. [sent] went a moment ago, and the computer had it at [arrived], in ms; [failed] says why it did not go. */
@Serializable
data class CoordinatorAnswer(val task: CoordinatorQuestion, val draft: String = "", val sent: String? = null, val failed: String? = null, val arrived: Long? = null)

/** One that was on its way when the app closed: the first overview read tells whether it arrived. */
fun CoordinatorAnswer.landed(): CoordinatorAnswer = if (sent == null) this else copy(arrived = 0)

/** Lets go of what was sent once an [overview] asked for at [readFrom], after the computer had it, tells what became of it; words still being written stay unless the question was answered elsewhere. */
fun settleAnswers(answers: Map<String, CoordinatorAnswer>, overview: CoordinatorOverview, readFrom: Long): Map<String, CoordinatorAnswer> =
    answers.filter { (name, answer) ->
        val asked = overview.rows.any { it.asks && it.name == name }
        if (answer.sent == null) asked || (answer.draft.isNotEmpty() && overview.answered.none { it.question == name }) else asked && (answer.arrived ?: Long.MAX_VALUE) >= readFrom
    }

/** The questions that still wait for the person. */
fun CoordinatorOverview.openQuestions(answers: Map<String, CoordinatorAnswer>): List<OverviewRow> =
    rows.filter { it.state == OverviewState.DECIDE && it.asks && answers[it.name]?.sent == null }

/** One row as it is drawn: [task] under the name it shows, the answer being written on it, and the open terminal on it. */
data class CoordinatorRow(val task: OverviewRow, val question: CoordinatorQuestion? = null, val answer: CoordinatorAnswer? = null, val worker: ExternalAgent? = null) {
    val key: String get() = task.key
}

/** What a coordinator has in hand, in the computer's order: a question leaves as soon as it is answered here, and words written to one it no longer asks stay. */
fun coordinatorRows(overview: CoordinatorOverview, answers: Map<String, CoordinatorAnswer>, agents: List<ExternalAgent>, lang: UiLanguage): List<CoordinatorRow> {
    val asked = (overview.rows + overview.leftover?.rows.orEmpty()).filter { it.asks }.mapTo(HashSet()) { it.name }
    val gone = answers.filter { (name, answer) -> answer.sent == null && name !in asked }.map { (name, answer) ->
        val note = lang.pick(en = "The coordinator no longer asks this", zh = "总协调者已经不问这个了")
        CoordinatorRow(OverviewRow("? $name", name, OverviewState.DECIDE, asks = true, note = note, details = answer.task.details), answer.task, answer)
    }
    return gone + overview.rows.mapNotNull { row ->
        if (row.asks && answers[row.name]?.sent != null) null else row.drawn(agents, lang, answers)
    }
}

/** A row under the name it shows, with the open terminal on it. */
fun OverviewRow.drawn(agents: List<ExternalAgent>, lang: UiLanguage, answers: Map<String, CoordinatorAnswer> = emptyMap()): CoordinatorRow {
    val worker = agents.find { it.id == this.worker }
    return CoordinatorRow(
        task = if (name.isEmpty() && worker != null) copy(name = Spaces.title(worker, lang)) else this,
        question = if (asks) question() else null,
        answer = if (asks) answers[name] else null,
        worker = worker,
    )
}

/** Why nobody is on a row, said once for all that stopped for it. */
fun troubleWord(trouble: OverviewTrouble, lang: UiLanguage): String = when (trouble) {
    OverviewTrouble.ERROR -> lang.pick(en = "Stopped on an error", zh = "出错停了")
    OverviewTrouble.RESTART -> lang.pick(en = "Stopped by a restart", zh = "重启时断掉的")
    OverviewTrouble.CRASH -> lang.pick(en = "Its AI quit with an error", zh = "AI 出错退出了")
    OverviewTrouble.ENDED -> lang.pick(en = "Ended, and nobody recorded why", zh = "停了，没有记录原因")
    OverviewTrouble.SHELL -> lang.pick(en = "Nobody is on it: no AI is running in its terminal", zh = "没人在做：终端里没有 AI 在跑")
    OverviewTrouble.NOBODY -> lang.pick(en = "Nobody is on it yet", zh = "还没有人在做")
    OverviewTrouble.HELD -> lang.pick(en = "Stopped; the coordinator is dealing with it", zh = "停下来了，总协调者在处理")
}

/** Why nobody is on [row]: over what its job stopped, or else [troubleWord]. */
fun whyStopped(row: OverviewRow, lang: UiLanguage): String =
    row.note?.takeIf { row.trouble == OverviewTrouble.HELD } ?: troubleWord(row.trouble ?: OverviewTrouble.ENDED, lang)

/** What is in hand in one line, such as "2 项等你定 · 1 项在做"; empty when nothing of it is worth a count. */
fun coordinatorCounts(rows: List<CoordinatorRow>, overview: CoordinatorOverview, lang: UiLanguage): String {
    fun count(state: OverviewState) = rows.count { it.task.state == state }.takeIf { it > 0 }
    return listOfNotNull(
        count(OverviewState.DECIDE)?.let { lang.pick(en = "$it needs you", zh = "$it 项等你定") },
        count(OverviewState.STOPPED)?.let { lang.pick(en = "$it stopped", zh = "$it 项停了") },
        count(OverviewState.DOING)?.let { lang.pick(en = "$it in progress", zh = "$it 项在做") },
        count(OverviewState.INSTALL)?.let { lang.pick(en = "$it to install", zh = "$it 项待安装") },
        count(OverviewState.UNCLEAR)?.let { lang.pick(en = "$it unclear", zh = "$it 项状态不明") },
        overview.leftover?.let { leftoverWord(it, lang) },
    ).joinToString(" · ")
}

fun leftoverWord(leftover: OverviewLeftover, lang: UiLanguage): String =
    lang.pick(en = "${leftover.undone.size} left from last time", zh = "上次留下 ${leftover.undone.size} 件没做完")

/** Whether the person is needed, in the sentence over the page. */
fun coordinatorVerdict(rows: List<CoordinatorRow>, overview: CoordinatorOverview, lang: UiLanguage): String {
    val waiting = rows.count { it.task.state == OverviewState.DECIDE }
    val stopped = rows.count { it.task.state == OverviewState.STOPPED }
    return when {
        waiting > 0 && stopped > 0 -> lang.pick(en = "$waiting need you, $stopped stuck", zh = "$waiting 件要你定，$stopped 件卡住了")
        waiting > 0 -> lang.pick(en = if (waiting == 1) "1 needs you" else "$waiting need you", zh = "$waiting 件要你定")
        stopped > 0 -> lang.pick(en = "Nothing to answer, $stopped stuck", zh = "没有要你答的，$stopped 件卡住了")
        overview.isBare -> lang.pick(en = "No tasks yet", zh = "还没有任务")
        else -> lang.pick(en = "Nothing needs you", zh = "现在没有要你管的")
    }
}

/** What of the overview could not be read just now. */
fun coordinatorUnread(overview: CoordinatorOverview, lang: UiLanguage): List<String> = listOfNotNull(
    lang.pick(en = "The coordinator's notes could not be read; only what is in progress is shown", zh = "读不到总协调者记的任务，这里只有正在做的").takeIf { overview.unread },
    lang.pick(en = "The record of the jobs could not be read; only the notes and the terminals are shown", zh = "读不到活的记录，这里只有清单和终端").takeIf { overview.itemsUnread },
)

/** A choice as it is shown. What is sent is the choice as written. */
data class CoordinatorChoice(val written: String, val label: String, val recommended: Boolean)

private val RECOMMENDED = Regex("""^(.*\S)\s*[（(](?:推荐|recommended)[)）]\s*$""", RegexOption.IGNORE_CASE)

/** `choiceOf` of `shared/coordinator-overview.ts`. */
fun coordinatorChoice(written: String): CoordinatorChoice {
    val label = RECOMMENDED.find(written)?.groupValues?.get(1)
    return CoordinatorChoice(written, label ?: written, label != null)
}
