package com.openmausbot.companion.ui.spaces

import android.content.SharedPreferences
import androidx.compose.runtime.Stable
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.ExternalAgentProject
import com.openmausbot.companion.core.ExternalAgentSpawnResult
import com.openmausbot.companion.core.ExternalAgentTemplate
import com.openmausbot.companion.core.ExternalMachine
import com.openmausbot.companion.core.HerdrSpace
import com.openmausbot.companion.core.MachineSection
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.produceIn
import kotlinx.coroutines.flow.transformLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class SpacesSnapshot(
    val agents: List<ExternalAgent> = emptyList(),
    val spaces: List<HerdrSpace> = emptyList(),
    val machines: List<ExternalMachine> = emptyList(),
    val agyProjects: List<ExternalAgentProject> = emptyList(),
    val templates: List<ExternalAgentTemplate> = emptyList(),
    val herdrConnected: Boolean = false,
    val agyConnected: Boolean = false,
    val loaded: Boolean = false,
    val error: String? = null,
) {
    val sections: List<MachineSection> by lazy(LazyThreadSafetyMode.NONE) {
        Spaces.sections(
            agents = agents,
            spaces = spaces,
            machines = machines,
            herdrConnected = herdrConnected,
            agyProjects = agyProjects,
            includeShells = true,
        )
    }
}

/**
 * Single app-scoped repository keeping external agent state and Spaces SSE alive
 * across tab switches, Space detail navigation, and ExternalSession screens.
 */
@Stable
class SpacesRepository(
    private val scope: CoroutineScope,
    private val session: Session,
    private val foreground: StateFlow<Boolean> = MutableStateFlow(true),
    answers: SharedPreferences? = null,
) {
    private val _snapshot = MutableStateFlow(SpacesSnapshot())
    val snapshot: StateFlow<SpacesSnapshot> = _snapshot.asStateFlow()

    val coordinators = CoordinatorDesk(scope, session, snapshot, answers)

    /** Last detail shown per computer and agent, so reopening a session paints at once. */
    private val details = java.util.concurrent.ConcurrentHashMap<Pair<String, String>, ExternalAgentDetail>()

    fun cachedDetail(connectionId: String?, agentId: String): ExternalAgentDetail? =
        connectionId?.let { details[it to agentId] }

    fun rememberDetail(connectionId: String?, agentId: String, detail: ExternalAgentDetail) {
        connectionId?.let { details[it to agentId] = detail }
    }

    @Volatile
    private var started = false

    @OptIn(ExperimentalCoroutinesApi::class)
    fun start() {
        if (started) return
        started = true
        scope.launch {
            val lingeredForeground = foreground.transformLatest { fg ->
                if (fg) {
                    emit(true)
                } else {
                    delay(BACKGROUND_GRACE_MS)
                    emit(false)
                }
            }
            var snapshotOwner: String? = null
            combine(
                session.connection.map { it?.id },
                session.status.map { it is Session.Status.Live },
                lingeredForeground,
            ) { connectionId, live, fg -> Triple(connectionId, live, fg) }
                .distinctUntilChanged()
                .collectLatest { (connectionId, live, fg) ->
                    // The snapshot and its templates belong to one computer; another computer starts empty.
                    if (connectionId != snapshotOwner) {
                        snapshotOwner = connectionId
                        _snapshot.value = SpacesSnapshot()
                        coordinators.forgetOverviews()
                    }
                    if (connectionId == null) {
                        details.clear()
                        return@collectLatest
                    }
                    if (!live || !fg) return@collectLatest
                    coroutineScope {
                        launch { coordinators.watch() }
                        streamLoop()
                    }
                }
        }
    }

    private suspend fun fetchTemplatesSafe(fetch: suspend () -> List<ExternalAgentTemplate>): List<ExternalAgentTemplate> =
        try {
            fetch()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            emptyList()
        }

    private suspend fun streamLoop() {
        var reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS
        while (true) {
            try {
                session.withExternalAgents {
                    coroutineScope {
                        val events = externalAgentEvents().produceIn(this)
                        val agentsDef = async { externalAgents() }
                        val spacesDef = async { herdrSpaces() }
                        val machinesDef = async { externalMachines() }
                        val cachedTemplates = _snapshot.value.templates
                        val templatesDef = if (cachedTemplates.isNotEmpty()) {
                            null
                        } else {
                            async { fetchTemplatesSafe { externalTemplates().templates } }
                        }

                        val initialAgents = agentsDef.await()
                        val initialSpaces = spacesDef.await().spaces
                        val machineList = machinesDef.await().machines
                        val templateList = templatesDef?.await() ?: cachedTemplates

                        _snapshot.value = SpacesSnapshot(
                            agents = initialAgents.agents,
                            spaces = initialSpaces,
                            machines = machineList,
                            agyProjects = initialAgents.agyProjects,
                            templates = templateList,
                            herdrConnected = initialAgents.herdrConnected,
                            agyConnected = initialAgents.agyConnected,
                            loaded = true,
                            error = null,
                        )
                        reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS

                        val fallbackPoll = launch {
                            while (isActive) {
                                delay(FALLBACK_POLL_MS)
                                val fresh = externalAgents()
                                _snapshot.update { cur ->
                                    cur.copy(
                                        agents = fresh.agents,
                                        agyProjects = fresh.agyProjects,
                                        herdrConnected = fresh.herdrConnected,
                                        agyConnected = fresh.agyConnected,
                                    )
                                }
                            }
                        }

                        try {
                            while (true) {
                                val received = events.receiveCatching()
                                received.exceptionOrNull()?.let { throw it }
                                val event = received.getOrNull() ?: break
                                _snapshot.update { cur ->
                                    cur.copy(
                                        agents = Spaces.apply(cur.agents, event),
                                        loaded = true,
                                        error = null,
                                    )
                                }
                                if (event.docsChanged) {
                                    val freshSpaces = herdrSpaces().spaces
                                    _snapshot.update { cur -> cur.copy(spaces = freshSpaces) }
                                }
                            }
                        } finally {
                            fallbackPoll.cancel()
                            events.cancel()
                        }
                    }
                }.onFailure { err ->
                    if (err is CancellationException) throw err
                    _snapshot.update { it.copy(error = err.message ?: err.toString()) }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (err: Throwable) {
                _snapshot.update { it.copy(error = err.message ?: err.toString()) }
            }
            val jittered = (reconnectDelayMs * kotlin.random.Random.nextDouble(0.8, 1.2)).toLong()
            delay(jittered)
            reconnectDelayMs = (reconnectDelayMs * 2).coerceAtMost(MAX_RECONNECT_DELAY_MS)
        }
    }

    suspend fun refresh(): Result<SpacesSnapshot> = session.withExternalAgents {
        coroutineScope {
            val agentsDef = async { externalAgents() }
            val spacesDef = async { herdrSpaces() }
            val machinesDef = async { externalMachines() }
            val templatesDef = async {
                try {
                    externalTemplates().templates
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Throwable) {
                    null
                }
            }
            val agentList = agentsDef.await()
            val spaceList = spacesDef.await().spaces
            val machineList = machinesDef.await().machines
            val prev = _snapshot.value
            val next = SpacesSnapshot(
                agents = agentList.agents,
                spaces = spaceList,
                machines = machineList,
                agyProjects = agentList.agyProjects,
                templates = templatesDef.await() ?: prev.templates,
                herdrConnected = agentList.herdrConnected,
                agyConnected = agentList.agyConnected,
                loaded = true,
                error = null,
            )
            _snapshot.value = next
            next
        }
    }.onFailure { err ->
        if (err !is CancellationException) {
            _snapshot.update { it.copy(error = err.message ?: err.toString()) }
        }
    }

    suspend fun spawn(
        program: String,
        space: String? = null,
        cwd: String? = null,
        machine: String? = null,
        task: String? = null,
        template: String? = null,
        source: String? = null,
        name: String? = null,
        projectId: String? = null,
    ): Result<ExternalAgentSpawnResult> = session.withExternalAgents {
        spawnExternalAgent(
            program = program,
            space = space,
            cwd = cwd,
            machine = machine,
            task = task,
            template = template,
            source = source,
            name = name,
            projectId = projectId,
        )
    }.onSuccess { res ->
        res.agent?.let { created ->
            _snapshot.update { snap ->
                val updated = if (snap.agents.any { it.id == created.id }) {
                    snap.agents.map { if (it.id == created.id) created else it }
                } else {
                    snap.agents + created
                }
                snap.copy(agents = updated, loaded = true, error = null)
            }
        }
        scope.launch { refresh() }
    }

    suspend fun closeAgent(agentId: String): Result<Unit> = session.withExternalAgents {
        closeExternalAgent(agentId)
    }.onSuccess {
        _snapshot.update { snap ->
            snap.copy(agents = snap.agents.filterNot { it.id == agentId })
        }
        scope.launch { refresh() }
    }

    suspend fun renameAgent(agentId: String, title: String): Result<Unit> = session.withExternalAgents {
        labelExternalAgent(agentId, title)
    }.onSuccess {
        _snapshot.update { snap ->
            snap.copy(
                agents = snap.agents.map { if (it.id == agentId) it.copy(title = title) else it },
            )
        }
    }

    suspend fun adoptAgent(agentId: String, botId: String? = null, title: String? = null): Result<Unit> =
        session.withExternalAgents {
            adoptExternalAgent(agentId, botId, title)
        }.onSuccess {
            scope.launch { refresh() }
        }

    fun setSnapshotForTesting(snapshot: SpacesSnapshot) {
        _snapshot.value = snapshot
    }

    private companion object {
        const val INITIAL_RECONNECT_DELAY_MS = 2_000L
        const val MAX_RECONNECT_DELAY_MS = 60_000L
        const val FALLBACK_POLL_MS = 30_000L
        const val BACKGROUND_GRACE_MS = 25_000L
    }
}
