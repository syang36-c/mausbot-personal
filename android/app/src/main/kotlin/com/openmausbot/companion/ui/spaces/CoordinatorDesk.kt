package com.openmausbot.companion.ui.spaces

import android.content.SharedPreferences
import androidx.compose.foundation.lazy.LazyListState
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.ArchivedOverview
import com.openmausbot.companion.core.CompanionJson
import com.openmausbot.companion.core.CoordinatorAnswer
import com.openmausbot.companion.core.CoordinatorOverview
import com.openmausbot.companion.core.CoordinatorQuestion
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.OverviewRow
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.landed
import com.openmausbot.companion.core.openQuestions
import com.openmausbot.companion.core.settleAnswers
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerializationException

/** The answers of one coordinator, by question. */
typealias Answers = Map<String, CoordinatorAnswer>

/** What the coordinators of a computer have in hand, as it reports it, and what the person answered and folded away on that, which outlives the app. */
class CoordinatorDesk(
    private val scope: CoroutineScope,
    private val session: Session,
    private val snapshot: StateFlow<SpacesSnapshot>,
    private val storage: SharedPreferences?,
) {
    private val _overviews = MutableStateFlow(emptyMap<String, CoordinatorOverview>())

    /** By the coordinator's agent id. */
    val overviews: StateFlow<Map<String, CoordinatorOverview>> = _overviews.asStateFlow()

    private val _answers = MutableStateFlow(stored())

    /** By [spaceKey]. */
    val answers: StateFlow<Map<String, Answers>> = _answers.asStateFlow()

    private val _folded = MutableStateFlow(storedFolds())

    /** The groups of a list the person turned from how they first come, folding one or opening one that comes folded, by [spaceKey] and then by the group's name. */
    val folded: StateFlow<Map<String, Set<String>>> = _folded.asStateFlow()

    private val sending = Mutex()
    private val readFrom = HashMap<String, Long>()
    private val places = HashMap<String, LazyListState>()

    /** Where a list was scrolled to, so that coming back from a worker does not start at its top. */
    fun placeIn(agentId: String): LazyListState = places.getOrPut(agentId) { LazyListState() }

    fun openAtTop(agentId: String) {
        places.remove(agentId)
    }

    fun spaceKey(agent: ExternalAgent): String = "${session.connection.value?.id}|${agent.space}"

    /** The unanswered questions of each coordinator that has any, by agent id. */
    fun waitingQuestions(agents: List<ExternalAgent>, overviews: Map<String, CoordinatorOverview>, answers: Map<String, Answers>): Map<String, List<OverviewRow>> =
        agents.filter(::isRunning).associate { it.id to overviews[it.id]?.openQuestions(answers[spaceKey(it)].orEmpty()).orEmpty() }.filterValues { it.isNotEmpty() }

    fun forgetOverviews() {
        _overviews.value = emptyMap()
    }

    /** An overview is made of its coordinator's notes and of every terminal, so it is read again whenever one of them reports, and on a timer while a coordinator works or has an answer to read. */
    suspend fun watch(): Unit = coroutineScope {
        launch {
            snapshot.map { now -> now.agents.map { listOf(it.id, it.coordinator, it.space, it.attention, it.turn, it.title, if (it.coordinator) it.updatedAt else "") } }
                .distinctUntilChanged()
                .conflate()
                .collect {
                    val running = snapshot.value.agents.filter(::isRunning)
                    running.forEach { read(it) }
                    if (running.isNotEmpty()) delay(READ_GAP_MS)
                }
        }
        while (true) {
            delay(WORKING_POLL_MS)
            snapshot.value.agents.filter { agent -> isRunning(agent) && (agent.attention == "working" || overviews.value[agent.id]?.answered.orEmpty().any { !it.read }) }.forEach { read(it) }
        }
    }

    private fun isRunning(agent: ExternalAgent) = agent.coordinator && agent.attention != "finished"

    private suspend fun read(agent: ExternalAgent) {
        val key = spaceKey(agent)
        val from = System.currentTimeMillis()
        session.withExternalAgents { coordinatorOverview(agent.id) }.onSuccess { overview ->
            // One asked for later may have come back first.
            if (key != spaceKey(agent) || from < (readFrom[agent.id] ?: 0)) return
            readFrom[agent.id] = from
            _overviews.update { it + (agent.id to overview) }
            if (!overview.unread) change(key) { settleAnswers(it, overview, from) }
        }
    }

    fun draft(agent: ExternalAgent, question: CoordinatorQuestion, text: String) =
        changeAnswer(spaceKey(agent), question) { it.copy(draft = text) }

    /** Answers a question in the conversation, as the person. It never carries `force`: a coordinator that waits on a prompt of its own would take the words as the answer to that. */
    fun reply(agent: ExternalAgent, question: CoordinatorQuestion, answer: String, lang: UiLanguage) {
        val key = spaceKey(agent)
        val draft = _answers.value[key]?.get(question.name)?.draft.orEmpty()
        val writtenAt = overviews.value[agent.id]?.writtenAt
        changeAnswer(key, question) { it.copy(sent = answer, draft = "", failed = null, arrived = null) }
        scope.launch {
            val failed = sending.withLock {
                if (snapshot.value.agents.find { it.id == agent.id }?.attention == "blocked") {
                    lang.pick(
                        en = "The coordinator is waiting on a prompt of its own. Answer that in the conversation first; nothing was sent.",
                        zh = "总协调者自己正停在一个提示上，先在对话里处理它。你的回答还没发出。",
                    )
                } else {
                    session.withExternalAgents {
                        sendToExternal(agent.id, lang.pick(en = "On “${question.name}”: $answer", zh = "答“${question.name}”：$answer"), question = question.name, writtenAt = writtenAt)
                    }.exceptionOrNull()?.let { words(it, lang) }
                }
            }
            if (failed != null) changeAnswer(key, question) { it.copy(sent = null, draft = draft, failed = failed) }
            else change(key) { all -> all[question.name]?.takeIf { it.sent != null }?.let { all + (question.name to it.copy(arrived = System.currentTimeMillis())) } ?: all }
            read(agent)
        }
    }

    /** Does something about what stopped or was left; returns why it did not all go through. */
    suspend fun act(agent: ExternalAgent, action: String, gone: List<String>? = null, keys: List<String>? = null, lang: UiLanguage): String? =
        session.withExternalAgents { actOnOverview(agent.id, action, gone, keys) }.fold(
            onSuccess = { result ->
                _overviews.update { it + (agent.id to result.overview) }
                listOfNotNull(
                    result.failed.takeIf { it.isNotEmpty() }?.let { failed ->
                        val why = failed.map { it.reason }.distinct().joinToString(" ")
                        lang.pick(en = "${failed.size} did not resume. $why", zh = "${failed.size} 件没有恢复：$why")
                    },
                    lang.pick(en = "The coordinator could not be told. Tell it in the conversation.", zh = "没能通知总协调者，请在对话里告诉它。").takeIf { result.untold },
                ).joinToString(" ").ifEmpty { null }
            },
            onFailure = { words(it, lang) },
        )

    /** Says something to a coordinator as the person; returns why it did not go. */
    suspend fun say(agent: ExternalAgent, text: String, leftover: Boolean = false, lang: UiLanguage): String? =
        session.withExternalAgents { sendToExternal(agent.id, text, leftover = leftover) }.fold(
            onSuccess = {
                read(agent)
                null
            },
            onFailure = { words(it, lang) },
        )

    suspend fun archive(agent: ExternalAgent): Result<ArchivedOverview> = session.withExternalAgents { coordinatorArchive(agent.id) }

    private fun words(error: Throwable, lang: UiLanguage) = (error as? APIError)?.message(lang) ?: error.message ?: error.toString()

    fun fold(agent: ExternalAgent, group: String, turned: Boolean) {
        val key = spaceKey(agent)
        _folded.update { all -> all[key].orEmpty().let { if (turned) it + group else it - group }.let { if (it.isEmpty()) all - key else all + (key to it) } }
        storage?.edit()?.putString(FOLDED, CompanionJson.encodeToString(_folded.value))?.apply()
    }

    private fun storedFolds(): Map<String, Set<String>> = try {
        storage?.getString(FOLDED, null)?.let { CompanionJson.decodeFromString<Map<String, Set<String>>>(it) }.orEmpty()
    } catch (_: SerializationException) {
        emptyMap()
    }

    private fun changeAnswer(key: String, question: CoordinatorQuestion, to: (CoordinatorAnswer) -> CoordinatorAnswer) =
        change(key) { it + (question.name to to(it[question.name]?.copy(task = question) ?: CoordinatorAnswer(question))) }

    private fun change(key: String, to: (Answers) -> Answers) {
        val before = _answers.value
        _answers.update { all -> to(all[key].orEmpty()).let { if (it.isEmpty()) all - key else all + (key to it) } }
        if (_answers.value != before) storage?.edit()?.putString(STORED, CompanionJson.encodeToString(_answers.value))?.apply()
    }

    private fun stored(): Map<String, Answers> = try {
        storage?.getString(STORED, null)?.let { CompanionJson.decodeFromString<Map<String, Answers>>(it) }.orEmpty().mapValues { (_, answers) -> answers.mapValues { it.value.landed() } }
    } catch (_: SerializationException) {
        emptyMap()
    }

    companion object {
        const val STORAGE_NAME = "coordinator-answers"
        private const val STORED = "answers"
        private const val FOLDED = "folded"
        private const val READ_GAP_MS = 3_000L
        private const val WORKING_POLL_MS = 15_000L
    }
}
