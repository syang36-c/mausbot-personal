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
    val statusMessage: String? = null,
    val cwd: String? = null,
    val workspace: String? = null,
    val terminalId: String? = null,
    val space: String? = null,
    val turn: Int? = null,
    val unreadDone: Boolean = false,
    val updatedAt: String = "",
    val canSend: Boolean = false,
    val canKeys: Boolean = false,
    val canInterrupt: Boolean = false,
)

@Serializable
data class ExternalAgentList(
    val agents: List<ExternalAgent> = emptyList(),
    val herdrConnected: Boolean = false,
)

@Serializable
data class ExternalAgentStep(
    val index: Int = 0,
    /** user | assistant | system | tool */
    val role: String = "assistant",
    val summary: String = "",
    val content: String? = null,
    val toolName: String? = null,
    val timestamp: String? = null,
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

/** [key] is `win32` for this computer, `wsl`, or a remote machine's name. */
data class MachineSection(val key: String, val connected: Boolean, val spaces: List<SpaceGroup>)

/** The desktop sidebar's Spaces section, ported from `src/lib/external-agents-store.ts`. */
object Spaces {
    const val SESSIONS_PER_SPACE = 5
    const val MAX_STEPS = 200

    private val ATTENTION_ORDER = listOf("blocked", "working", "done", "error", "idle", "finished")
    private val SOURCE_ORDER = listOf("herdr", "agy-desktop", "claude-standalone", "codex-standalone")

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

    /** Mounted pane first, then the space id, then the space name on the same machine. */
    fun spaceFor(agent: ExternalAgent, spaces: List<HerdrSpace>): HerdrSpace? {
        val terminal = agent.terminalId?.takeIf { it.isNotEmpty() }
        spaces.firstOrNull { space ->
            space.tabs.any { tab -> leaves(tab.root).any { it.agentId == agent.id || (terminal != null && it.terminalId == terminal) } }
        }?.let { return it }
        val named = agent.space ?: return null
        spaces.firstOrNull { it.id == named }?.let { return it }
        if (agent.source != "herdr") return null
        val bucket = machineBucket(agentMachine(agent))
        return spaces.firstOrNull { machineBucket(it.machine) == bucket && (it.name == named || it.rawName == named) }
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
    ): List<MachineSection> {
        val listed = agents
            .filter { it.source == "herdr" && it.attention != "finished" && it.program != "shell" }
            .sortedWith(order)
        val bySpace = HashMap<String, MutableList<ExternalAgent>>()
        for (agent in listed) {
            val space = spaceFor(agent, spaces) ?: continue
            bySpace.getOrPut(space.id) { mutableListOf() } += agent
        }
        val byBucket = spaces
            .map { SpaceGroup(it, bySpace[it.id].orEmpty()) }
            .groupBy { machineBucket(it.space.machine) }
        val wslConnected = machines.any { machineBucket(it.name) == "wsl" && it.state == "connected" }
        val remotes = LinkedHashSet<String>()
        machines.map { it.name.trim() }.filter { it.isNotEmpty() && machineBucket(it) !in setOf("win32", "wsl") }.forEach { remotes += it }
        byBucket.keys.filter { it != "win32" && it != "wsl" }.forEach { remotes += it }
        return listOf(
            MachineSection("win32", herdrConnected, byBucket["win32"].orEmpty()),
            MachineSection("wsl", wslConnected, byBucket["wsl"].orEmpty()),
        ) + remotes.map { name ->
            val state = machines.firstOrNull { it.name.trim() == name }?.state
            MachineSection(name, state == null || state == "connected", byBucket[name].orEmpty())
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
