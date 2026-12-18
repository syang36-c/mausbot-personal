package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

/**
 * The computer's herdr terminals (Claude Code, Codex, Antigravity, shells), read from
 * `/api/external-agents`. Fields mirror `shared/external-agents.ts` on the desktop; only
 * what the phone shows is decoded.
 */
@Serializable
data class ExternalAgent(
    val id: String,
    val source: String = "",
    val machine: String = "",
    val program: String = "",
    val title: String = "",
    /** working | blocked | done | idle | finished | error */
    val attention: String = "idle",
    val blockedKind: String? = null,
    val statusMessage: String? = null,
    val cwd: String? = null,
    val workspace: String? = null,
    val terminalId: String? = null,
    val space: String? = null,
    val projectId: String? = null,
    val hasSwarm: Boolean = false,
    val tab: String? = null,
    val turn: Int? = null,
    val unreadDone: Boolean = false,
    val updatedAt: String = "",
    val canSend: Boolean = false,
    val canKeys: Boolean = false,
    val canInterrupt: Boolean = false,
    val adoptedBotId: String? = null,
    val adoptedThreadId: String? = null,
)

@Serializable
data class ExternalAgentProject(
    val id: String,
    val name: String = "",
    val cwd: String? = null,
)

@Serializable
data class ExternalAgentList(
    val agents: List<ExternalAgent> = emptyList(),
    val agyProjects: List<ExternalAgentProject> = emptyList(),
    val herdrConnected: Boolean = false,
    val agyConnected: Boolean = false,
)

@Serializable
data class ExternalAgentToolCall(
    val name: String = "",
    val detail: String? = null,
    val filePath: String? = null,
    val startLine: Int? = null,
    val endLine: Int? = null,
)

@Serializable
data class ExternalAgentStep(
    val index: Int = 0,
    /** user | assistant | system | tool */
    val role: String = "assistant",
    val summary: String = "",
    val content: String? = null,
    val thinking: String? = null,
    val toolName: String? = null,
    val toolCalls: List<ExternalAgentToolCall> = emptyList(),
    val timestamp: String? = null,
)

@Serializable
data class ExternalAgentTemplate(
    val name: String,
    val description: String = "",
    val command: String = "",
    val error: String? = null,
)

@Serializable
data class ExternalAgentTemplatesResponse(
    val templates: List<ExternalAgentTemplate> = emptyList(),
)

@Serializable
data class ExternalAgentSpawnResult(
    val ok: Boolean = false,
    val agent: ExternalAgent? = null,
    val terminalId: String? = null,
    val sessionId: String? = null,
    val firstMessageSent: Boolean? = null,
)

@Serializable
data class ExternalAgentDetail(
    val agent: ExternalAgent,
    val screenText: String? = null,
    val steps: List<ExternalAgentStep> = emptyList(),
)

/** One `external_agent.updated` event; it carries one of [agent], [agents], [removedId] or [docsChanged]. */
@Serializable
data class ExternalAgentEvent(
    val agent: ExternalAgent? = null,
    val agents: List<ExternalAgent>? = null,
    val removedId: String? = null,
    val docsChanged: Boolean = false,
)

@Serializable
internal data class ExternalAgentFrame(val kind: String = "", val event: ExternalAgentEvent? = null)

@Serializable
data class HerdrPaneNode(
    /** leaf | split */
    val kind: String = "leaf",
    val id: String = "",
    val terminalId: String? = null,
    val agentId: String? = null,
    val first: HerdrPaneNode? = null,
    val second: HerdrPaneNode? = null,
)

@Serializable
data class HerdrTab(val id: String = "", val root: HerdrPaneNode? = null)

@Serializable
data class HerdrSpace(
    val id: String,
    val machine: String = "",
    val name: String = "",
    val rawName: String? = null,
    val cwd: String = "",
    /** An `ansi1`..`ansi6` key or a `#rrggbb` colour. */
    val color: String = "",
    val tabs: List<HerdrTab> = emptyList(),
)

@Serializable
data class HerdrSpaces(val spaces: List<HerdrSpace> = emptyList())

@Serializable
data class ExternalMachine(val name: String = "", val state: String = "")

@Serializable
data class ExternalMachines(val machines: List<ExternalMachine> = emptyList())

data class SpaceGroup(val space: HerdrSpace, val sessions: List<ExternalAgent>)

data class AgyProjectGroup(val project: ExternalAgentProject, val sessions: List<ExternalAgent>)

enum class SpacesFilter { ALL, ACTIVE, HIDE_EMPTY }

/** [key] is `win32` for this computer, `wsl`, or a remote machine's name. */
data class MachineSection(
    val key: String,
    val connected: Boolean,
    val spaces: List<SpaceGroup>,
    val agyProjects: List<AgyProjectGroup> = emptyList(),
    val unspacedAgents: List<ExternalAgent> = emptyList(),
)

/** The desktop sidebar's Spaces section, ported from `src/lib/external-agents-store.ts`. */
object Spaces {
    const val SESSIONS_PER_SPACE = 5
    const val MAX_STEPS = 200

    private val ATTENTION_ORDER = listOf("blocked", "working", "done", "error", "idle", "finished")
    private val SOURCE_ORDER = listOf("herdr", "agy-desktop", "claude-standalone", "codex-standalone")

    fun sourceLabel(source: String): String = when (source.trim().lowercase()) {
        "herdr" -> "Herdr"
        "agy-desktop" -> "Antigravity"
        "claude-standalone" -> "Claude"
        "codex-standalone" -> "Codex"
        else -> source.trim().ifEmpty { "Session" }
    }

    fun machineBucket(machine: String?): String {
        val raw = machine?.trim().orEmpty()
        return when (raw.lowercase()) {
            "", "local", "win32" -> "win32"
            "wsl" -> "wsl"
            else -> raw
        }
    }

    private fun agentMachine(agent: ExternalAgent): String {
        val terminal = agent.terminalId
        return if (agent.source == "herdr" && terminal != null && '/' in terminal) terminal.substringBefore('/') else agent.machine
    }

    private fun isLive(agent: ExternalAgent): Boolean =
        if (agent.source == "herdr") agent.attention != "finished"
        else agent.attention == "working" || agent.attention == "blocked"

    private fun rank(order: List<String>, value: String): Int = order.indexOf(value).let { if (it < 0) order.size else it }

    val order: Comparator<ExternalAgent> = compareByDescending<ExternalAgent> { isLive(it) }
        .thenBy { rank(ATTENTION_ORDER, it.attention) }
        .thenBy { rank(SOURCE_ORDER, it.source) }
        .thenByDescending { it.updatedAt }

    private fun leaves(node: HerdrPaneNode?): List<HerdrPaneNode> = when {
        node == null -> emptyList()
        node.kind == "split" -> leaves(node.first) + leaves(node.second)
        else -> listOf(node)
    }

    /** Mounted pane first, then space id, then space name on same machine, then matching cwd. */
    fun spaceFor(agent: ExternalAgent, spaces: List<HerdrSpace>): HerdrSpace? {
        val terminal = agent.terminalId?.takeIf { it.isNotEmpty() }
        spaces.firstOrNull { space ->
            space.tabs.any { tab -> leaves(tab.root).any { it.agentId == agent.id || (terminal != null && it.terminalId == terminal) } }
        }?.let { return it }
        val named = agent.space
        if (named != null) {
            spaces.firstOrNull { it.id == named }?.let { return it }
            if (agent.source == "herdr") {
                val bucket = machineBucket(agentMachine(agent))
                spaces.firstOrNull {
                    machineBucket(it.machine) == bucket && (it.name == named || it.rawName == named)
                }?.let { return it }
            }
        }
        val agentCwd = (agent.cwd ?: agent.workspace)?.trim()?.trimEnd('/', '\\')?.takeIf { it.isNotEmpty() }
            ?: return null
        val bucket = machineBucket(agentMachine(agent))
        return spaces.firstOrNull { space ->
            val spaceCwd = space.cwd.trim().trimEnd('/', '\\')
            spaceCwd.isNotEmpty() &&
                machineBucket(space.machine) == bucket &&
                spaceCwd.equals(agentCwd, ignoreCase = true)
        }
    }

    fun needsLook(agent: ExternalAgent): Boolean =
        agent.unreadDone || agent.attention in setOf("blocked", "error", "working", "done")

    /** Everything that needs a look, then the rest up to [limit]. */
    fun visible(sessions: List<ExternalAgent>, limit: Int = SESSIONS_PER_SPACE): List<ExternalAgent> {
        var room = limit - sessions.count(::needsLook)
        return sessions.filter { agent ->
            if (needsLook(agent)) true else { room -= 1; room >= 0 }
        }
    }

    fun sections(
        agents: List<ExternalAgent>,
        spaces: List<HerdrSpace>,
        machines: List<ExternalMachine>,
        herdrConnected: Boolean,
        agyProjects: List<ExternalAgentProject> = emptyList(),
        includeShells: Boolean = true,
    ): List<MachineSection> {
        val listed = agents
            .filter { agent ->
                agent.attention != "finished" &&
                    (includeShells || agent.program != "shell")
            }
            .sortedWith(order)
        val bySpace = HashMap<String, MutableList<ExternalAgent>>()
        val byProject = HashMap<String, MutableList<ExternalAgent>>()
        val unspacedByMachine = HashMap<String, MutableList<ExternalAgent>>()
        val projectIds = agyProjects.mapTo(HashSet()) { it.id }

        for (agent in listed) {
            val space = spaceFor(agent, spaces)
            if (space != null) {
                bySpace.getOrPut(space.id) { mutableListOf() } += agent
                continue
            }
            val pid = agent.projectId?.takeIf { it in projectIds }
            if (pid != null) {
                byProject.getOrPut(pid) { mutableListOf() } += agent
                continue
            }
            val bucket = machineBucket(agentMachine(agent))
            unspacedByMachine.getOrPut(bucket) { mutableListOf() } += agent
        }

        val byBucket = spaces
            .map { SpaceGroup(it, bySpace[it.id].orEmpty()) }
            .groupBy { machineBucket(it.space.machine) }
        val agyGroups = agyProjects.map { proj -> AgyProjectGroup(proj, byProject[proj.id].orEmpty()) }
        val wslConnected = machines.any { machineBucket(it.name) == "wsl" && it.state == "connected" }
        val remotes = LinkedHashSet<String>()
        machines.map { it.name.trim() }.filter { it.isNotEmpty() && machineBucket(it) !in setOf("win32", "wsl") }.forEach { remotes += it }
        byBucket.keys.filter { it != "win32" && it != "wsl" }.forEach { remotes += it }
        unspacedByMachine.keys.filter { it != "win32" && it != "wsl" }.forEach { remotes += it }

        return listOf(
            MachineSection(
                key = "win32",
                connected = herdrConnected,
                spaces = byBucket["win32"].orEmpty(),
                agyProjects = agyGroups,
                unspacedAgents = unspacedByMachine["win32"].orEmpty(),
            ),
            MachineSection(
                key = "wsl",
                connected = wslConnected,
                spaces = byBucket["wsl"].orEmpty(),
                unspacedAgents = unspacedByMachine["wsl"].orEmpty(),
            ),
        ) + remotes.map { name ->
            val state = machines.firstOrNull { it.name.trim() == name }?.state
            MachineSection(
                key = name,
                connected = state == null || state == "connected",
                spaces = byBucket[name].orEmpty(),
                unspacedAgents = unspacedByMachine[name].orEmpty(),
            )
        }
    }

    fun filterSections(
        sections: List<MachineSection>,
        filter: SpacesFilter,
        query: String = "",
    ): List<MachineSection> {
        val q = query.trim().lowercase()
        fun matchesAgent(agent: ExternalAgent): Boolean =
            q.isEmpty() ||
                title(agent).lowercase().contains(q) ||
                agent.program.lowercase().contains(q) ||
                agent.space.orEmpty().lowercase().contains(q) ||
                sourceLabel(agent.source).lowercase().contains(q)

        return sections.mapNotNull { section ->
            val filteredSpaces = section.spaces.mapNotNull { group ->
                val spaceHit = q.isNotEmpty() && (
                    group.space.name.lowercase().contains(q) ||
                        group.space.cwd.lowercase().contains(q)
                    )
                val matchedSessions = group.sessions.filter { agent ->
                    val filterOk = when (filter) {
                        SpacesFilter.ALL, SpacesFilter.HIDE_EMPTY -> true
                        SpacesFilter.ACTIVE -> needsLook(agent)
                    }
                    filterOk && (spaceHit || matchesAgent(agent))
                }
                val keepSpace = when {
                    filter == SpacesFilter.ACTIVE -> matchedSessions.isNotEmpty()
                    filter == SpacesFilter.HIDE_EMPTY -> matchedSessions.isNotEmpty()
                    q.isNotEmpty() -> spaceHit || matchedSessions.isNotEmpty()
                    else -> true
                }
                if (keepSpace) group.copy(sessions = matchedSessions) else null
            }
            val filteredProjects = section.agyProjects.mapNotNull { group ->
                val projHit = q.isNotEmpty() && (
                    group.project.name.lowercase().contains(q) ||
                        group.project.cwd.orEmpty().lowercase().contains(q)
                    )
                val matchedSessions = group.sessions.filter { agent ->
                    val filterOk = when (filter) {
                        SpacesFilter.ALL, SpacesFilter.HIDE_EMPTY -> true
                        SpacesFilter.ACTIVE -> needsLook(agent)
                    }
                    filterOk && (projHit || matchesAgent(agent))
                }
                val keepProj = when {
                    filter == SpacesFilter.ACTIVE -> matchedSessions.isNotEmpty()
                    filter == SpacesFilter.HIDE_EMPTY -> matchedSessions.isNotEmpty()
                    q.isNotEmpty() -> projHit || matchedSessions.isNotEmpty()
                    else -> true
                }
                if (keepProj) group.copy(sessions = matchedSessions) else null
            }
            val filteredUnspaced = section.unspacedAgents.filter { agent ->
                val filterOk = filter != SpacesFilter.ACTIVE || needsLook(agent)
                filterOk && matchesAgent(agent)
            }
            if (filteredSpaces.isEmpty() && filteredProjects.isEmpty() && filteredUnspaced.isEmpty() && q.isNotEmpty()) {
                null
            } else {
                section.copy(
                    spaces = filteredSpaces,
                    agyProjects = filteredProjects,
                    unspacedAgents = filteredUnspaced,
                )
            }
        }
    }

    fun apply(agents: List<ExternalAgent>, event: ExternalAgentEvent): List<ExternalAgent> {
        event.agents?.let { return it }
        event.removedId?.let { gone -> return agents.filterNot { it.id == gone } }
        val changed = event.agent ?: return agents
        return if (agents.any { it.id == changed.id }) agents.map { if (it.id == changed.id) changed else it } else agents + changed
    }

    /**
     * [fresh] answers `screen?after=<last held index>`: it starts at that step when the server still has it.
     * Null when it does not continue [held], so the caller fetches the whole tail again.
     */
    fun mergeSteps(held: List<ExternalAgentStep>, fresh: List<ExternalAgentStep>): List<ExternalAgentStep>? {
        val anchor = held.lastOrNull() ?: return fresh
        val first = fresh.firstOrNull() ?: return null
        if (first.index != anchor.index) return fresh
        if (first != anchor) return null
        return (held.dropLast(1) + fresh).takeLast(MAX_STEPS)
    }

    fun detailPollMs(agent: ExternalAgent?): Long =
        if (agent?.attention == "working" || agent?.attention == "blocked") 2_000L else 6_000L

    fun programLabel(program: String): String = when (program.trim().lowercase()) {
        "claude", "claude-code" -> "Claude Code"
        "codex" -> "Codex"
        "agy", "antigravity" -> "Antigravity"
        "shell", "bash", "zsh", "pwsh", "powershell" -> "Terminal"
        else -> program.trim().ifEmpty { "Agent" }
    }

    /** The title with separators deduplicated and a bare program name replaced by program · space. */
    fun title(agent: ExternalAgent): String {
        val label = programLabel(agent.program)
        val generic = setOf(label.lowercase(), agent.program.trim().lowercase())
        val parts = agent.title.replace(Regex("\\s+"), " ").trim()
            .split(Regex("\\s*·\\s*|\\s+/\\s+"))
            .map { it.trim() }
            .filter { it.isNotEmpty() && it != "~" }
            .distinctBy { it.lowercase() }
        val kept = if (parts.size > 1) parts.filter { it.lowercase() !in generic }.ifEmpty { parts } else parts
        val joined = kept.joinToString(" · ")
        if (joined.isNotEmpty() && joined.lowercase() !in generic) return joined
        val space = agent.space?.trim()?.takeIf { it.isNotEmpty() && it != "~" && it.lowercase() !in generic }
        return if (space != null) "$label · $space" else label
    }

    fun relativeAge(updatedAt: String, nowMs: Long): String {
        val then = runCatching { java.time.Instant.parse(updatedAt).toEpochMilli() }.getOrNull() ?: return ""
        val mins = maxOf(0L, (nowMs - then) / 60_000L)
        return when {
            mins < 1 -> "1m"
            mins < 60 -> "${mins}m"
            mins < 60 * 24 -> "${mins / 60}h"
            mins < 60 * 24 * 30 -> "${mins / (60 * 24)}d"
            else -> "${mins / (60 * 24 * 30)}mo"
        }
    }
}
