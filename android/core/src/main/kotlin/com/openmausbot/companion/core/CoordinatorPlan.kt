package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

/** In the order the list shows them, first what needs the person. [UNCLEAR] is a line that names none of the states. */
enum class CoordinatorTaskState { DECIDE, INSTALL, DOING, UNCLEAR, QUEUED, DONE }

/** [options] are a question's choices. */
@Serializable
data class CoordinatorTask(
    val name: String,
    val state: CoordinatorTaskState,
    val terminal: String? = null,
    val note: String? = null,
    val details: String? = null,
    val options: List<String> = emptyList(),
)

data class CoordinatorPlan(val goal: String = "", val tasks: List<CoordinatorTask> = emptyList())

private val STATES = mapOf(
    "等你定" to CoordinatorTaskState.DECIDE,
    "待安装" to CoordinatorTaskState.INSTALL,
    "正在做" to CoordinatorTaskState.DOING,
    "排队" to CoordinatorTaskState.QUEUED,
    "已完成" to CoordinatorTaskState.DONE,
)
private const val DECISIONS_HEADING = "决定"
private const val PARTS = " · "
private val ITEM_RE = Regex("""^[-*]\s+(.+)$""")
private val TAGGED_RE = Regex("""^\[([^\]]+)]\s*(.+)$""")
private val TERMINAL_RE = Regex("""^(?:[\w.-]+/)?t[0-9][0-9a-z]*$""")

/** Reads the task list a coordinator keeps; the same reading as `src/lib/coordinator-plan.ts`. */
fun parseCoordinatorPlan(markdown: String): CoordinatorPlan {
    var goal = ""
    val tasks = mutableListOf<CoordinatorTask>()
    var deciding = false
    var underTask = false
    fun describe(line: String) {
        tasks += tasks.removeAt(tasks.lastIndex).let { it.copy(details = listOfNotNull(it.details, line).joinToString("\n")) }
    }
    for (raw in markdown.lineSequence()) {
        val line = raw.trim()
        val indented = raw.firstOrNull()?.isWhitespace() == true
        val item = ITEM_RE.find(line)?.groupValues?.get(1)
        if (item != null) {
            val tagged = TAGGED_RE.find(item)
            val state = STATES[tagged?.groupValues?.get(1)?.trim()]
            if (underTask && state == null && indented) {
                val above = tasks.last()
                if (above.state != CoordinatorTaskState.DECIDE) describe(item)
                else if (item !in above.options) tasks[tasks.lastIndex] = above.copy(options = above.options + item)
                continue
            }
            if (deciding && state == null) continue
            val parts = (if (state != null) tagged!!.groupValues[2] else item).split(PARTS).map(String::trim).filter(String::isNotEmpty)
            val rest = parts.drop(1)
            tasks += CoordinatorTask(
                name = parts.firstOrNull().orEmpty(),
                state = state ?: CoordinatorTaskState.UNCLEAR,
                terminal = rest.firstOrNull(TERMINAL_RE::matches),
                note = rest.filterNot(TERMINAL_RE::matches).joinToString(PARTS).ifEmpty { null },
            )
            underTask = true
        } else if (line.startsWith("# ")) {
            if (goal.isEmpty()) goal = line.drop(2).trim()
        } else if (line.startsWith("## ")) {
            deciding = line.drop(3).trim() == DECISIONS_HEADING
            underTask = false
        } else if (underTask && line.isNotEmpty() && indented) {
            describe(line)
        }
    }
    return CoordinatorPlan(goal, tasks)
}

/** What the person answered, or is writing, to a question. [task] is the question as the list asked it then; [failed] says why it did not go. */
@Serializable
data class CoordinatorAnswer(val task: CoordinatorTask, val draft: String = "", val sent: String? = null, val failed: String? = null)

private fun CoordinatorTask.asksTheSameAs(other: CoordinatorTask) =
    note == other.note && details == other.details && options == other.options

/** Lets go of answers whose question left the list or was asked anew; words still being written stay. */
fun settleAnswers(answers: Map<String, CoordinatorAnswer>, tasks: List<CoordinatorTask>): Map<String, CoordinatorAnswer> =
    answers.filter { (name, answer) ->
        val now = tasks.find { it.state == CoordinatorTaskState.DECIDE && it.name == name }
        if (answer.sent == null) now != null || answer.draft.isNotEmpty() else now?.asksTheSameAs(answer.task) == true
    }

/** The questions on the list that still wait for the person. */
fun CoordinatorPlan.openQuestions(answers: Map<String, CoordinatorAnswer>): List<CoordinatorTask> =
    tasks.filter { it.state == CoordinatorTaskState.DECIDE && answers[it.name]?.sent == null }

/** One thing that is not finished; no two have the same [key]. [live]: what [worker] is up to belongs to this row, not to another task it was given. */
data class CoordinatorRow(
    val key: String,
    val name: String,
    val state: CoordinatorTaskState,
    val note: String? = null,
    val details: String? = null,
    val question: CoordinatorTask? = null,
    val answer: CoordinatorAnswer? = null,
    val worker: ExternalAgent? = null,
    val live: Boolean = false,
)

/** The coordinator a terminal works for, over any workers between them. */
private fun coordinatorOf(agent: ExternalAgent, agents: List<ExternalAgent>): ExternalAgent? {
    if (agent.coordinator) return null
    val seen = HashSet<String>()
    var up: ExternalAgent? = agent
    while (up?.parent != null && seen.add(up.id)) {
        val parent = up.parent
        up = agents.find { it.id == parent }
        if (up != null && up.coordinator && up.program != "shell" && up.attention != "finished") return up
    }
    return null
}

/** What a coordinator has open; a question leaves it as soon as it is answered. As `overviewRows` in `CoordinatorPage.tsx` has it: its list, then its busy terminals the list does not name. */
fun coordinatorRows(
    coordinator: ExternalAgent,
    plan: CoordinatorPlan,
    answers: Map<String, CoordinatorAnswer>,
    agents: List<ExternalAgent>,
    spaces: List<HerdrSpace>,
    lang: UiLanguage,
): List<CoordinatorRow> {
    val home = Spaces.spaceFor(coordinator, spaces)?.id
    val peers = agents.filter {
        it.source == "herdr" && it.id != coordinator.id && it.attention != "finished" && home != null && Spaces.spaceFor(it, spaces)?.id == home
    }
    fun address(terminal: String?) = terminal?.substringAfterLast('/')
    fun workerOf(task: CoordinatorTask) = task.terminal?.let { named -> peers.find { address(it.terminalId) == address(named) } }
    val pending = plan.tasks.filter { it.state != CoordinatorTaskState.DONE }
    val open = plan.openQuestions(answers)
    fun speaker(worker: ExternalAgent): CoordinatorTask? {
        val given = pending.filter { workerOf(it)?.id == worker.id }
        return given.find { it.state == CoordinatorTaskState.DOING } ?: given.firstOrNull()
    }
    val rows = mutableListOf<CoordinatorRow>()
    for ((name, answer) in answers) {
        if (answer.sent != null || plan.tasks.any { it.state == CoordinatorTaskState.DECIDE && it.name == name }) continue
        rows += CoordinatorRow(
            key = "? $name", name = name, state = CoordinatorTaskState.DECIDE, details = answer.task.details, question = answer.task, answer = answer,
            note = lang.pick(en = "This question is no longer on the list", zh = "清单里已经没有这个问题"),
        )
    }
    val named = HashMap<String, Int>()
    for (task in pending) {
        val worker = workerOf(task)
        val live = worker != null && speaker(worker) === task
        val nth = named.merge(task.name, 1, Int::plus)!!
        val asks = task.state == CoordinatorTaskState.DECIDE
        if (asks && task !in open && !(live && worker?.attention == "blocked")) continue
        rows += CoordinatorRow(
            key = "$nth ${task.name}",
            name = task.name,
            state = if (live && worker?.attention == "blocked") CoordinatorTaskState.DECIDE else task.state,
            note = task.note, details = task.details,
            question = task.takeIf { it in open }, answer = if (task in open) answers[task.name] else null,
            worker = worker, live = live,
        )
    }
    for (worker in peers) {
        if (speaker(worker) != null || coordinatorOf(worker, agents)?.id != coordinator.id) continue
        val state = when (worker.attention) {
            "blocked" -> CoordinatorTaskState.DECIDE
            "working" -> CoordinatorTaskState.DOING
            else -> continue
        }
        rows += CoordinatorRow("@ ${worker.id}", Spaces.title(worker, lang), state, note = lang.pick(en = "Not on the list", zh = "没写进清单"), worker = worker, live = true)
    }
    return rows.sortedBy { it.state }
}

/** The list in one line, such as "2 项等你定 · 1 项在做"; empty when nothing on it is worth a count. */
fun coordinatorCounts(rows: List<CoordinatorRow>, lang: UiLanguage): String {
    fun count(state: CoordinatorTaskState) = rows.count { it.state == state }.takeIf { it > 0 }
    return listOfNotNull(
        count(CoordinatorTaskState.DECIDE)?.let { lang.pick(en = "$it needs you", zh = "$it 项等你定") },
        count(CoordinatorTaskState.INSTALL)?.let { lang.pick(en = "$it to install", zh = "$it 项待安装") },
        count(CoordinatorTaskState.DOING)?.let { lang.pick(en = "$it in progress", zh = "$it 项在做") },
        count(CoordinatorTaskState.UNCLEAR)?.let { lang.pick(en = "$it without a state", zh = "$it 项没写状态") },
    ).joinToString(PARTS)
}
