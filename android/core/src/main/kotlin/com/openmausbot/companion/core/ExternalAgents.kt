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
    /** [title] was given to the terminal, not taken from its program. */
    val named: Boolean = false,
    /** working | blocked | done | idle | finished | error */
    val attention: String = "idle",
    val blockedKind: String? = null,
    val statusMessage: String? = null,
    val cwd: String? = null,
    val workspace: String? = null,
    val terminalId: String? = null,
    val sessionId: String? = null,
    val space: String? = null,
    val projectId: String? = null,
    val coordinator: Boolean = false,
    /** The `id` of the terminal that started this one. */
    val parent: String? = null,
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
    /** Claude is compacting its conversation, as its own hooks say: `manual` or `auto`. */
    val compacting: String? = null,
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
    /** Opaque refs for [CompanionClient.externalImage], in order. */
    val images: List<String> = emptyList(),
    val timestamp: String? = null,
    /** `program` on a `user` step the program wrote itself, such as a prompt it had scheduled. */
    val origin: String? = null,
    /** On an `assistant` step its program marks as said before the turn is over. */
    val interim: Boolean = false,
)

/** A background subagent of a Claude session; times are ISO. */
@Serializable
data class ExternalSubagent(
    val id: String,
    val title: String = "",
    /** running | done | failed */
    val state: String = "running",
    val startedAt: String = "",
    val endedAt: String? = null,
)

data class ActivityItem(
    val index: Int,
    val rawToolName: String,
    val label: String,
    val detail: String,
    val filePath: String? = null,
    val startLine: Int? = null,
    val endLine: Int? = null,
    val images: List<String> = emptyList(),
)

sealed interface TranscriptBlock {
    data class User(
        val index: Int,
        val text: String,
        val timestamp: String? = null,
        val images: List<String> = emptyList(),
    ) : TranscriptBlock

    /** [closing]: its turn was over once it was said. */
    data class Assistant(
        val index: Int,
        val text: String,
        val timestamp: String? = null,
        val images: List<String> = emptyList(),
        val closing: Boolean = false,
    ) : TranscriptBlock

    data class ActivityGroup(
        val startIndex: Int,
        val totalCount: Int,
        val toolsLabel: String,
        val items: List<ActivityItem>,
        val thinkingEntries: List<String> = emptyList(),
    ) : TranscriptBlock

    /** [from] is the sending terminal's `hc` address and name, or what sent it when that was no terminal. */
    data class Letter(
        val index: Int,
        val from: String,
        val text: String,
        val timestamp: String? = null,
    ) : TranscriptBlock

    /** Turns in a row that something other than the person started, by [count] messages; [earlier] of them had words for the person, since followed by newer ones. */
    data class AutoRun(
        val index: Int,
        val count: Int,
        val blocks: List<TranscriptBlock>,
        val earlier: Int = 0,
    ) : TranscriptBlock
}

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
    val choices: List<String> = emptyList(),
    val model: String? = null,
    /** Percent of the context still free. */
    val contextLeft: Int? = null,
    val subagents: List<ExternalSubagent> = emptyList(),
    val steps: List<ExternalAgentStep> = emptyList(),
)

/** One thing a terminal's program takes; [text] is typed as it stands. */
@Serializable
data class ExternalAgentCommand(
    val text: String,
    val about: String = "",
    /** builtin | skill */
    val group: String = "",
    /** send | fill | confirm */
    val tap: String = "",
) {
    /** [text] without the plugin or folders before a skill's name. */
    val label: String get() = text.take(1) + text.drop(1).substringAfterLast(':')
}

@Serializable
internal data class ExternalAgentCommands(val commands: List<ExternalAgentCommand> = emptyList())

@Serializable
internal data class StagedFile(val path: String)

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
    private const val MIN_CONVERSATION_STEPS = 12
    private const val RECENT_COMMANDS = 5

    private val ATTENTION_ORDER = listOf("blocked", "working", "done", "error", "idle", "finished")
    private val SOURCE_ORDER = listOf("herdr", "agy-desktop", "claude-standalone", "codex-standalone")
    private val WHITESPACE_RE = Regex("\\s+")
    private val SPLIT_TITLE_RE = Regex("\\s*·\\s*|\\s+/\\s+")
    private val MD_LINK_RE = Regex("""\[([^\]]+)\]\([^)]*\)""")
    private val TRUNCATED_MD_LINK_RE = Regex("""\[([^\]]+)\]\((?:file:|https?:|\.?/)[^\s)]*$""")
    private val MD_INLINE_RE = Regex("""(\*\*|__|`)""")
    private val MD_HEADING_RE = Regex("""^\s{0,3}#{1,6}\s+""")
    private val RAW_HASH_RE = Regex(
        """^(?:wsl/)?(?:sp|t)[0-9a-z]{4,}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$""",
        RegexOption.IGNORE_CASE,
    )
    private val HOME_UNIX_RE = Regex("""^/(?:home|Users)/[^/]+(?=/|$)""", RegexOption.IGNORE_CASE)
    private val HOME_WIN_RE = Regex("""^[A-Za-z]:[/\\]Users[/\\][^/\\]+(?=[/\\]|$)""", RegexOption.IGNORE_CASE)

    fun stripMarkdown(raw: String): String =
        raw.replace(MD_LINK_RE, "$1")
            .replace(TRUNCATED_MD_LINK_RE, "$1")
            .replace(MD_HEADING_RE, "")
            .replace(MD_INLINE_RE, "")
            .replace(WHITESPACE_RE, " ")
            .trim()

    fun isRawHash(value: String): Boolean = RAW_HASH_RE.matches(value.trim())

    fun leafName(path: String): String =
        path.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\').ifBlank { path }

    fun shortenHomePath(path: String): String {
        val trimmed = path.trim()
        if (trimmed.isEmpty()) return ""
        return trimmed
            .replaceFirst(HOME_UNIX_RE, "~")
            .replaceFirst(HOME_WIN_RE, "~")
    }

    private fun parseInstantMs(ts: String): Long? =
        runCatching { java.time.Instant.parse(ts).toEpochMilli() }.getOrNull()
            ?: runCatching { java.time.OffsetDateTime.parse(ts).toInstant().toEpochMilli() }.getOrNull()

    /** When its state last changed; 0 when the computer gave none. */
    fun updatedMs(agent: ExternalAgent): Long = parseInstantMs(agent.updatedAt) ?: 0L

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

    fun agentMachine(agent: ExternalAgent): String {
        val terminal = agent.terminalId
        return if (agent.source == "herdr" && terminal != null && '/' in terminal) terminal.substringBefore('/') else agent.machine
    }

    private fun isLive(agent: ExternalAgent): Boolean =
        if (agent.source == "herdr") agent.attention != "finished"
        else agent.attention == "working" || agent.attention == "blocked"

    private fun rank(order: List<String>, value: String): Int = order.indexOf(value).let { if (it < 0) order.size else it }

    val coordinatorFirst = compareByDescending(ExternalAgent::coordinator)

    val order = coordinatorFirst
        .thenByDescending(::isLive)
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
        if (agent.source == "herdr") return null
        val agentCwd = normalizePath(agent.cwd ?: agent.workspace).takeIf { it.isNotEmpty() }
            ?: return null
        val bucket = machineBucket(agentMachine(agent))
        return spaces.firstOrNull { space ->
            val spaceCwd = normalizePath(space.cwd)
            spaceCwd.isNotEmpty() &&
                machineBucket(space.machine) == bucket &&
                spaceCwd.equals(agentCwd, ignoreCase = true)
        }
    }

    private fun normalizePath(raw: String?): String =
        raw?.trim()?.replace('\\', '/')?.let { if (it.length > 1) it.trimEnd('/') else it }.orEmpty()

    fun needsLook(agent: ExternalAgent): Boolean =
        agent.coordinator || agent.unreadDone || agent.attention in setOf("blocked", "error", "working", "done")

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
            .sortedBy { it.sessions.isEmpty() }
            .groupBy { machineBucket(it.space.machine) }
        val agyGroups = agyProjects.map { proj -> AgyProjectGroup(proj, byProject[proj.id].orEmpty()) }
            .sortedBy { it.sessions.isEmpty() }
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

    fun filterSections(sections: List<MachineSection>, query: String, lang: UiLanguage): List<MachineSection> {
        val q = query.trim().lowercase()
        if (q.isEmpty()) return sections
        fun matchesAgent(agent: ExternalAgent): Boolean =
            title(agent, lang).lowercase().contains(q) ||
                agent.program.lowercase().contains(q) ||
                agent.space.orEmpty().lowercase().contains(q) ||
                sourceLabel(agent.source).lowercase().contains(q) ||
                agent.statusMessage.orEmpty().lowercase().contains(q) ||
                (agent.cwd ?: agent.workspace).orEmpty().lowercase().contains(q)

        fun matching(sessions: List<ExternalAgent>, name: String, cwd: String): List<ExternalAgent>? {
            if (name.lowercase().contains(q) || cwd.lowercase().contains(q)) return sessions
            return sessions.filter(::matchesAgent).ifEmpty { null }
        }

        return sections.mapNotNull { section ->
            val spaces = section.spaces.mapNotNull { group ->
                matching(group.sessions, group.space.name, group.space.cwd)?.let { group.copy(sessions = it) }
            }
            val projects = section.agyProjects.mapNotNull { group ->
                matching(group.sessions, group.project.name, group.project.cwd.orEmpty())?.let { group.copy(sessions = it) }
            }
            val unspaced = section.unspacedAgents.filter(::matchesAgent)
            if (spaces.isEmpty() && projects.isEmpty() && unspaced.isEmpty()) null
            else section.copy(spaces = spaces, agyProjects = projects, unspacedAgents = unspaced)
        }
    }

    fun apply(agents: List<ExternalAgent>, event: ExternalAgentEvent): List<ExternalAgent> {
        event.agents?.let { return it }
        event.removedId?.let { gone -> return agents.filterNot { it.id == gone } }
        val changed = event.agent ?: return agents
        return if (agents.any { it.id == changed.id }) agents.map { if (it.id == changed.id) changed else it } else agents + changed
    }

    private fun isConversationStep(step: ExternalAgentStep): Boolean = when (step.role) {
        "user" -> step.images.isNotEmpty() || cleanStepText(step.recorded).isNotEmpty()
        "assistant" -> {
            val text = step.content?.let(::cleanStepText).orEmpty()
            text.isNotEmpty() && !TOOL_PREFIX_RE.matches(text)
        }
        else -> false
    }

    private val ExternalAgentStep.recorded: String get() = (content?.takeIf { it.isNotBlank() } ?: summary).trim()

    /**
     * The newest [maxTail] steps, topped up to 12 of the conversation's own, with all that was said since the person last
     * spoke and since the message that opened the turn the tail starts in, as the computer's own window keeps them.
     */
    internal fun trimSteps(steps: List<ExternalAgentStep>, maxTail: Int = MAX_STEPS): List<ExternalAgentStep> {
        if (steps.size <= maxTail) return steps
        val splitAt = steps.size - maxTail
        val tail = steps.subList(splitAt, steps.size)
        val needed = MIN_CONVERSATION_STEPS - tail.count(::isConversationStep)
        val opened = steps.subList(0, splitAt + 1).indexOfLast { it.role == "user" }
        val spoke = steps.indexOfLast { it.role == "user" && StepSpeaker.of(it, cleanStepText(it.recorded)) == StepSpeaker.Person }
        val whole = listOf(opened, spoke).filter { it >= 0 }.minOrNull() ?: splitAt
        val preserved = ArrayList<ExternalAgentStep>()
        for (i in (splitAt - 1) downTo 0) {
            if (i < whole && preserved.size >= needed) break
            if (isConversationStep(steps[i])) preserved.add(steps[i])
        }
        preserved.reverse()
        return preserved + tail
    }

    /**
     * [fresh] answers `screen?after=<last held index>`: it starts at that step when the server still has it.
     * Null when it does not continue [held], so the caller fetches the whole tail again.
     */
    fun mergeSteps(held: List<ExternalAgentStep>, fresh: List<ExternalAgentStep>, trim: Boolean = true): List<ExternalAgentStep>? {
        val anchor = held.lastOrNull() ?: return fresh
        val first = fresh.firstOrNull() ?: return null
        if (first.index != anchor.index) return fresh
        if (first != anchor) return null
        val merged = held.dropLast(1) + fresh
        return if (trim) trimSteps(merged) else merged
    }

    /** Where the unbroken run at the end of a trimmed list starts; what is before it was kept with gaps. */
    fun oldestUnbroken(steps: List<ExternalAgentStep>): Int? = steps.getOrNull(maxOf(0, steps.size - MAX_STEPS))?.index

    /** [older] answers `screen?before=<before>`, where [before] is the first step of the unbroken run in [held]. */
    fun prependSteps(held: List<ExternalAgentStep>, before: Int, older: List<ExternalAgentStep>): List<ExternalAgentStep> {
        val first = older.firstOrNull() ?: return held
        val tailAt = held.indexOfFirst { it.index == before }
        return held.take(tailAt).filter { it.index < first.index } + older + held.drop(tailAt)
    }

    /** What [draft] looks for in the command list opened when it was [kept]; null once it is more than a command's name. */
    fun commandQuery(kept: String, draft: String): String? =
        draft.takeIf { it.startsWith(kept) }?.removePrefix(kept)?.takeIf { it.none(Char::isWhitespace) }?.trimStart('/', '$')

    /** [recent] is newest first. */
    fun narrowCommands(commands: List<ExternalAgentCommand>, recent: List<String>, query: String): List<ExternalAgentCommand> {
        val used = recent.mapNotNull { text -> commands.firstOrNull { it.text == text } }.take(RECENT_COMMANDS)
        fun rank(command: ExternalAgentCommand) = when {
            command.label.drop(1).startsWith(query, ignoreCase = true) -> 0
            command.label.contains(query, ignoreCase = true) -> 1
            command.text.contains(query, ignoreCase = true) -> 2
            command.about.contains(query, ignoreCase = true) -> 3
            else -> null
        }
        return (used + (commands - used.toSet())).filter { rank(it) != null }.sortedBy(::rank)
    }

    fun runningFirst(subagents: List<ExternalSubagent>): List<ExternalSubagent> = subagents.sortedBy { it.state != "running" }

    fun subagentLine(subagents: List<ExternalSubagent>, lang: UiLanguage): String {
        val counts = subagents.groupingBy { it.state }.eachCount()
        val parts = listOfNotNull(
            counts["running"]?.let { lang.pick(en = "$it running", zh = "$it 个在跑") },
            counts["done"]?.let { lang.pick(en = "$it done", zh = "$it 个完成") },
            counts["failed"]?.let { lang.pick(en = "$it unfinished", zh = "$it 个没做完") },
        )
        return lang.pick(en = "Subagents: ${parts.joinToString(", ")}", zh = "子代理：${parts.joinToString("，")}")
    }

    fun subagentState(subagent: ExternalSubagent, nowMs: Long, lang: UiLanguage): String {
        val from = parseInstantMs(subagent.startedAt)
        val to = if (subagent.state == "running") nowMs else subagent.endedAt?.let(::parseInstantMs)
        val took = if (from == null || to == null) null else {
            val minutes = maxOf(0L, to - from) / 60_000L
            when {
                minutes < 1 -> lang.pick(en = "under 1 min", zh = "不到 1 分钟")
                minutes < 60 -> lang.pick(en = "$minutes min", zh = "$minutes 分钟")
                else -> lang.pick(en = "${minutes / 60} h ${minutes % 60} min", zh = "${minutes / 60} 小时 ${minutes % 60} 分钟")
            }
        }
        return when (subagent.state) {
            "running" -> listOfNotNull(lang.pick(en = "Running", zh = "在跑"), took).joinToString(" ")
            "done" -> listOfNotNull(lang.pick(en = "Done", zh = "完成"), took).joinToString(" · ")
            else -> listOfNotNull(lang.pick(en = "Unfinished", zh = "没做完"), took).joinToString(" · ")
        }
    }

    fun sessionAgent(detail: ExternalAgentDetail?, live: ExternalAgent?): ExternalAgent? {
        val screen = detail?.agent ?: return live
        if (live == null) return screen
        if (live.attention == "blocked" && screen.attention == "blocked") return live.copy(statusMessage = screen.statusMessage ?: live.statusMessage)
        if (live.attention == "finished" || live.updatedAt > screen.updatedAt) return live
        if (screen.compacting != null || live.compacting != null) return screen
        return live
    }

    fun detailPollMs(agent: ExternalAgent?): Long =
        if (agent?.attention == "working" || agent?.attention == "blocked") 3_000L else 10_000L

    private val HOUSEKEEPING_TOOLS = setOf("update_focus", "update_steps")
    private val COMMAND_TOOL_NAMES = setOf("run_command", "bash", "exec_command", "shell_command", "shell")
    private val FILE_TOOL_NAMES = setOf(
        "read_file", "view_file", "view_file_outline",
        "edit_file", "multi_edit", "write_file",
        "replace_file_content", "multi_replace_file_content",
    )
    private val TOOL_PREFIX_RE = Regex("""^Tool(?:\s+call)?:\s*([A-Za-z0-9_.,\s:-]+)$""", RegexOption.IGNORE_CASE)
    private val SWARM_BOARD_BANNER_RE = Regex("""(?im)^\s*Run\s+/swarm\s+board\b[^\r\n]*(?:\r?\n|$)""")
    private val HARNESS_WRAPPER_RE = Regex(
        """<(?:CONTEXT_SUMMARY|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE|EPHEMERAL_MESSAGE|system-reminder|local-command-stdout)>[\s\S]*?(?:</(?:CONTEXT_SUMMARY|ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE|EPHEMERAL_MESSAGE|system-reminder|local-command-stdout)>|$)""",
        RegexOption.IGNORE_CASE,
    )
    private val CLOSED_USER_REQ_RE = Regex("""<USER_REQUEST>\s*([\s\S]*?)\s*</USER_REQUEST>""", RegexOption.IGNORE_CASE)
    private val OPEN_USER_REQ_RE = Regex("""<USER_REQUEST>\s*([\s\S]*)$""", RegexOption.IGNORE_CASE)
    private val USER_TAIL_META_RE = Regex("""<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE)>[\s\S]*$""", RegexOption.IGNORE_CASE)
    private val OPEN_CLOSED_USER_TAG_RE = Regex("""</?(?:USER_REQUEST|USER_SETTINGS_CHANGE)>""", RegexOption.IGNORE_CASE)
    private val SYSTEM_PREFACE_RE = Regex(
        """The following is a <(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>[\s\S]*?<(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>[\s\S]*?(?:</(?:SYSTEM_MESSAGE|EPHEMERAL_MESSAGE)>|$)""",
        RegexOption.IGNORE_CASE,
    )
    private val TIMESTAMP_META_RE = Regex("""(?im)(?:^|\r?\n)(?:tool\s+)?(?:Created|Completed)\s+At:\s*\d{4}-\d{2}-\d{2}T[^\r\n]*""")
    private val TRUNCATED_NOTICE_RE = Regex(
        """^The tool's output was truncated due to being too long\.[^\r\n]*(?:\r?\n+Here is a preview[^\r\n]*:)?""",
        RegexOption.IGNORE_CASE,
    )
    private val SEARCH_SUMMARY_RE = Regex("""^The search for\s+(['"`][\s\S]+?['"`])\s+returned the following summary:""", RegexOption.IGNORE_CASE)
    private val READ_RANGE_CALL_RE = Regex("""^(.*?)\s*\(L(\d+-\d+|\d+\+)\)\s*$""", RegexOption.IGNORE_CASE)
    private val SHOWING_LINES_RE = Regex("""(?:^|\r?\n)(?:Showing lines|Partial read \(lines)\s+(\d+-\d+)\s+of\s+(\d+)\)?""", RegexOption.IGNORE_CASE)
    private val BINARY_FILE_RE = Regex("""^Showing binary file of type\s+(\S+)""", RegexOption.IGNORE_CASE)
    private val EXIT_CODE_RE = Regex("""(?:^|\r?\n)Command exited with code\s+(-?\d+)""", RegexOption.IGNORE_CASE)
    private val BACKGROUND_TASK_RE = Regex("""^Tool is running as a background task""", RegexOption.IGNORE_CASE)
    private val ENCOUNTERED_ERROR_RE = Regex("""^Encountered error""", RegexOption.IGNORE_CASE)
    private val EDIT_DIFF_RE = Regex("""\(([+-]\d+/[+-]\d+)\s+lines\)""", RegexOption.IGNORE_CASE)

    private fun friendlyToolName(rawName: String, lang: UiLanguage): String {
        val trimmed = rawName.trim()
        return when (trimmed.lowercase()) {
            "search_web" -> lang.pick(en = "Web search", zh = "网页检索")
            "search_marketplace" -> lang.pick(en = "Plugin search", zh = "插件检索")
            "read_file", "view_file", "read" -> lang.pick(en = "Read file", zh = "读取文件")
            "view_file_outline" -> lang.pick(en = "Outline", zh = "文件大纲")
            "view_code_item" -> lang.pick(en = "Symbol", zh = "查看符号")
            "edit_file", "multi_edit", "replace_file_content", "multi_replace_file_content", "edit", "apply_patch" ->
                lang.pick(en = "Edit file", zh = "修改文件")
            "write_file", "write" -> lang.pick(en = "Write file", zh = "写入文件")
            "run_command", "bash", "exec_command", "shell_command" -> lang.pick(en = "Command", zh = "运行命令")
            "shell" -> lang.pick(en = "Shell", zh = "运行命令")
            "grep_search", "code_search", "grep" -> lang.pick(en = "Code search", zh = "代码搜索")
            "find_by_name", "glob" -> lang.pick(en = "Find files", zh = "查找文件")
            "list_dir" -> lang.pick(en = "List dir", zh = "浏览目录")
            "exit_plan_mode" -> lang.pick(en = "Exit plan", zh = "退出规划")
            "enter_plan_mode" -> lang.pick(en = "Plan", zh = "进入规划")
            "manage_task" -> lang.pick(en = "Task", zh = "后台任务")
            "schedule" -> lang.pick(en = "Schedule", zh = "定时任务")
            "run_workflow" -> lang.pick(en = "Workflow", zh = "运行工作流")
            "list_resources" -> lang.pick(en = "List resources", zh = "列出资源")
            "read_resource" -> lang.pick(en = "Read resource", zh = "读取资源")
            "list_plugin_accounts" -> lang.pick(en = "Plugin accounts", zh = "插件账号")
            "define_subagent" -> lang.pick(en = "Define subagent", zh = "定义子代理")
            "invoke_subagent", "manage_subagents", "agent" -> lang.pick(en = "Subagent", zh = "子代理")
            "send_message" -> lang.pick(en = "Message", zh = "智能体通信")
            "swarm", "swarm_wait" -> lang.pick(en = "Swarm", zh = "蜂群协作")
            "post_message" -> lang.pick(en = "Post", zh = "看板消息")
            "read_board" -> lang.pick(en = "Board", zh = "读取看板")
            "mcp_agy-fast_fast_batch_search" -> lang.pick(en = "Code search", zh = "代码检索")
            "mcp_agy-fast_fast_read_slices" -> lang.pick(en = "Read slices", zh = "批量读取")
            "mcp_agy-fast_fast_quick_outline" -> lang.pick(en = "Outline", zh = "文件大纲")
            "mcp_agy-fast_fast_apply_edits" -> lang.pick(en = "Batch edit", zh = "批量修改")
            "mcp_agy-fast_fast_run_checks" -> lang.pick(en = "Checks", zh = "执行检查")
            "ask_question" -> lang.pick(en = "Question", zh = "向你提问")
            "subagent" -> lang.pick(en = "Subagent", zh = "子代理汇报")
            "tool" -> lang.pick(en = "Tool", zh = "工具")
            else -> trimmed.ifEmpty { lang.pick(en = "Tool", zh = "工具") }
        }
    }

    internal fun cleanStepText(raw: String): String {
        if (raw.isBlank()) return ""
        var out = raw
        val closed = CLOSED_USER_REQ_RE.find(out)
        if (closed != null) {
            out = closed.groupValues[1]
        } else {
            val open = OPEN_USER_REQ_RE.find(out)
            if (open != null) {
                out = open.groupValues[1].replace(USER_TAIL_META_RE, "")
            }
        }
        return out
            .replace(SYSTEM_PREFACE_RE, "")
            .replace(HARNESS_WRAPPER_RE, "")
            .replace(OPEN_CLOSED_USER_TAG_RE, "")
            .replace(TIMESTAMP_META_RE, "")
            .replace(SWARM_BOARD_BANNER_RE, "")
            .trim()
    }

    private fun stripToolResultBoilerplate(raw: String): String =
        raw.replace(TIMESTAMP_META_RE, "")
            .replace(TRUNCATED_NOTICE_RE, "")
            .replace(SWARM_BOARD_BANNER_RE, "")
            .trim()

    private fun looksLikeJsonPayload(text: String): Boolean {
        val t = text.trim()
        if (t.isEmpty()) return false
        return (t.startsWith('{') && (t.endsWith('}') || t.contains("\":"))) ||
            (t.startsWith('[') && (t.endsWith(']') || t.contains("\":") || t.contains("{\"")))
    }

    private fun summarizeToolDetail(rawResultText: String, lang: UiLanguage): String {
        val stripped = stripToolResultBoilerplate(rawResultText)
        if (stripped.isEmpty() || stripped == "OK") return ""
        if (looksLikeJsonPayload(stripped)) return lang.pick(en = "Completed", zh = "已完成")
        SEARCH_SUMMARY_RE.find(stripped)?.let { match ->
            return match.groupValues[1].replace(WHITESPACE_RE, " ").trim()
        }
        SHOWING_LINES_RE.find(stripped)?.let { match ->
            return "L${match.groupValues[1]} / ${match.groupValues[2]}"
        }
        val firstLine = stripped.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() }.orEmpty()
        if (firstLine.isEmpty()) return ""
        if (looksLikeJsonPayload(firstLine)) return lang.pick(en = "Completed", zh = "已完成")
        return if (firstLine.length > 100) "${firstLine.take(99)}…" else firstLine
    }

    private fun mergeToolCallAndResultDetail(
        rawToolName: String,
        callDetail: String,
        rawResultText: String,
        lang: UiLanguage,
    ): String {
        val baseDetail = callDetail.trim().trim('"').trim()
        if (baseDetail.isEmpty()) return summarizeToolDetail(rawResultText, lang)

        val stripped = stripToolResultBoilerplate(rawResultText)
        val key = rawToolName.trim().lowercase()

        if (key == "read_file" || key == "view_file") {
            val reqMatch = READ_RANGE_CALL_RE.find(baseDetail)
            val fileLabel = (reqMatch?.groupValues?.get(1) ?: baseDetail).trim().ifEmpty { baseDetail }
            val reqRange = reqMatch?.groupValues?.get(2)
            SHOWING_LINES_RE.find(stripped)?.let { shown ->
                val range = shown.groupValues[1]
                val total = shown.groupValues[2]
                return if (range == "1-$total") "$fileLabel · L$range" else "$fileLabel · L$range / $total"
            }
            BINARY_FILE_RE.find(stripped)?.let { bin ->
                return "$fileLabel · ${bin.groupValues[1]}"
            }
            if (ENCOUNTERED_ERROR_RE.containsMatchIn(stripped)) {
                return "$fileLabel · ${lang.pick(en = "Read failed", zh = "读取失败")}"
            }
            return if (reqRange != null) "$fileLabel · L$reqRange" else fileLabel
        }

        if (key in COMMAND_TOOL_NAMES) {
            EXIT_CODE_RE.find(stripped)?.let { exit ->
                val code = exit.groupValues[1]
                return if (code == "0") {
                    "$baseDetail · ${lang.pick(en = "Done", zh = "完成")}"
                } else {
                    "${lang.pick(en = "Exit $code", zh = "退出码 $code")} · $baseDetail"
                }
            }
            if (BACKGROUND_TASK_RE.containsMatchIn(stripped)) {
                return "$baseDetail · ${lang.pick(en = "Background", zh = "后台运行中")}"
            }
            if (ENCOUNTERED_ERROR_RE.containsMatchIn(stripped)) {
                return "$baseDetail · ${lang.pick(en = "Failed", zh = "执行失败")}"
            }
            return baseDetail
        }

        if (key == "edit_file" || key == "multi_edit" || key == "write_file" ||
            key == "replace_file_content" || key == "multi_replace_file_content"
        ) {
            EDIT_DIFF_RE.find(stripped)?.let { diff ->
                return "$baseDetail · ${diff.groupValues[1]}"
            }
            if (ENCOUNTERED_ERROR_RE.containsMatchIn(stripped)) {
                return "$baseDetail · ${lang.pick(en = "Write failed", zh = "写入失败")}"
            }
            return baseDetail
        }

        if (ENCOUNTERED_ERROR_RE.containsMatchIn(stripped)) {
            return "$baseDetail · ${lang.pick(en = "Failed", zh = "失败")}"
        }
        return baseDetail
    }

    private class MutableActivityGroup(
        val startIndex: Int,
        var totalCount: Int = 0,
        val items: MutableList<MutableActivityItem> = mutableListOf(),
        val thinkingEntries: MutableList<String> = mutableListOf(),
    )

    private class MutableActivityItem(
        val index: Int,
        val rawToolName: String,
        val label: String,
        var detail: String,
        val filePath: String? = null,
        val startLine: Int? = null,
        val endLine: Int? = null,
        var images: List<String> = emptyList(),
    )

    private class MutableAutoRun(val index: Int) {
        var count = 0
        val blocks = ArrayList<Any>()
    }

    private data class PendingToolEntry(
        val rawName: String,
        val initialDetail: String,
        val item: MutableActivityItem,
    )

    /** [inView]: the steps whose replies the reader has on screen, which stay in full. */
    fun buildTranscriptBlocks(
        steps: List<ExternalAgentStep>,
        lang: UiLanguage = UiLanguage.ZH,
        inView: Set<Int> = emptySet(),
    ): List<TranscriptBlock> {
        val top = ArrayList<Any>(steps.size)
        // Where the current turn's blocks go: `top`, or the run it belongs to.
        var rawBlocks = top
        var turnOpen = false
        var gettingReady = false
        val pendingToolQueue = ArrayDeque<PendingToolEntry>()

        fun ensureGroup(stepIndex: Int): MutableActivityGroup {
            val prev = rawBlocks.lastOrNull() as? MutableActivityGroup
            if (prev != null) return prev
            return MutableActivityGroup(startIndex = stepIndex).also { rawBlocks.add(it) }
        }

        fun enqueueToolCalls(step: ExternalAgentStep, fallbackRaw: String?) {
            val calls: List<ExternalAgentToolCall> = if (step.toolCalls.isNotEmpty()) {
                step.toolCalls.filter { it.name.isNotBlank() }
            } else {
                (step.toolName ?: fallbackRaw.orEmpty())
                    .split(',')
                    .map { it.trim() }
                    .filter { it.isNotEmpty() }
                    .map { ExternalAgentToolCall(name = it) }
            }
            val meaningful = calls.filter { it.name.trim().lowercase() !in HOUSEKEEPING_TOOLS }
            if (meaningful.isEmpty() && calls.isNotEmpty()) return
            val effective = meaningful.ifEmpty { listOf(ExternalAgentToolCall(name = "tool")) }
            val group = ensureGroup(step.index)
            group.totalCount += effective.size
            for (call in effective) {
                val rawName = call.name.trim()
                val rawDetail = call.detail?.trim().orEmpty()
                val fileFallbackDetail = if (rawDetail.isEmpty() && !call.filePath.isNullOrBlank()) {
                    val leaf = leafName(call.filePath)
                    when {
                        call.startLine != null && call.endLine != null -> "$leaf (L${call.startLine}-${call.endLine})"
                        call.startLine != null -> "$leaf (L${call.startLine}+)"
                        else -> leaf
                    }
                } else {
                    rawDetail
                }
                val initialDetail = if (fileFallbackDetail.isNotEmpty()) {
                    mergeToolCallAndResultDetail(rawName, fileFallbackDetail, "", lang)
                } else {
                    ""
                }
                val inferredFilePath = call.filePath?.takeIf { it.isNotBlank() }
                    ?: if (rawName.lowercase() in FILE_TOOL_NAMES && rawDetail.isNotEmpty()) {
                        READ_RANGE_CALL_RE.find(rawDetail)?.groupValues?.get(1)?.trim('"')?.trim()?.ifEmpty { null }
                            ?: rawDetail.trim('"').trim().ifEmpty { null }
                    } else {
                        null
                    }
                val item = MutableActivityItem(
                    index = step.index,
                    rawToolName = rawName,
                    label = friendlyToolName(rawName, lang),
                    detail = initialDetail,
                    filePath = inferredFilePath,
                    startLine = call.startLine,
                    endLine = call.endLine,
                )
                group.items.add(item)
                pendingToolQueue.addLast(PendingToolEntry(rawName, fileFallbackDetail, item))
            }
        }

        for (step in steps) {
            if (gettingReady && step.role != "user") continue
            val rawText = cleanStepText(step.recorded)
            val toolPrefixMatch = TOOL_PREFIX_RE.find(rawText)
            val hasToolCalls = step.toolCalls.isNotEmpty() || !step.toolName.isNullOrBlank() || toolPrefixMatch != null
            val trimmedContent = step.content?.let(::cleanStepText).orEmpty()
            val trimmedThinking = step.thinking?.trim().orEmpty()
            val isPureToolOrThinking = step.role == "assistant" &&
                ((trimmedContent.isEmpty() && (hasToolCalls || trimmedThinking.isNotEmpty())) || toolPrefixMatch != null)

            if (step.role == "user") {
                val speaker = StepSpeaker.of(step, rawText)
                if (speaker == StepSpeaker.Brief) {
                    gettingReady = top.isEmpty()
                    continue
                }
                gettingReady = false
                if (speaker == StepSpeaker.Person) {
                    val text = StepSpeaker.unwrap(rawText)
                    if (text.isEmpty() && step.images.isEmpty()) continue
                    pendingToolQueue.clear()
                    rawBlocks = top
                    turnOpen = true
                    rawBlocks.add(TranscriptBlock.User(step.index, text, step.timestamp, step.images))
                    continue
                }
                if (!turnOpen) {
                    rawBlocks = MutableAutoRun(step.index).also { top.add(it) }.blocks
                }
                turnOpen = true
                val run = top.lastOrNull() as? MutableAutoRun
                if (run != null) {
                    run.count += 1
                } else if (speaker is StepSpeaker.Hc) {
                    continue
                } else if (speaker is StepSpeaker.Subagent) {
                    val group = ensureGroup(step.index)
                    group.totalCount += 1
                    group.items.add(
                        MutableActivityItem(
                            index = step.index,
                            rawToolName = "subagent",
                            label = friendlyToolName("subagent", lang),
                            detail = summarizeToolDetail(speaker.text, lang),
                        ),
                    )
                    continue
                }
                pendingToolQueue.clear()
                val notice = lang.pick(en = "Notice from the program", zh = "程序通知")
                val (from, said) = when (speaker) {
                    is StepSpeaker.Terminal -> speaker.from to speaker.text
                    is StepSpeaker.Subagent -> friendlyToolName("subagent", lang) to speaker.text
                    is StepSpeaker.Hc -> notice to speaker.text
                    is StepSpeaker.Program -> notice to speaker.text
                    StepSpeaker.Person, StepSpeaker.Brief -> continue
                }
                rawBlocks.add(TranscriptBlock.Letter(step.index, from, said, step.timestamp))
                continue
            }
            if (step.role != "system") {
                turnOpen = step.role == "tool" || hasToolCalls || step.content.isNullOrBlank() || step.interim
            }

            if (step.role == "assistant" && !isPureToolOrThinking) {
                pendingToolQueue.clear()
                if (!hasToolCalls && trimmedThinking.isNotEmpty()) {
                    ensureGroup(step.index).thinkingEntries.add(trimmedThinking)
                }
                if (rawText.isNotEmpty() || step.images.isNotEmpty()) {
                    rawBlocks.add(TranscriptBlock.Assistant(step.index, rawText, step.timestamp, step.images, closing = !turnOpen))
                }
                if (hasToolCalls) {
                    if (trimmedThinking.isNotEmpty()) {
                        ensureGroup(step.index).thinkingEntries.add(trimmedThinking)
                    }
                    enqueueToolCalls(step, toolPrefixMatch?.groupValues?.getOrNull(1))
                }
                continue
            }

            if (isPureToolOrThinking) {
                if (trimmedThinking.isNotEmpty()) {
                    ensureGroup(step.index).thinkingEntries.add(trimmedThinking)
                }
                if (hasToolCalls) {
                    enqueueToolCalls(step, toolPrefixMatch?.groupValues?.getOrNull(1))
                }
                continue
            }

            // tool / system / other activity steps
            val strippedRaw = stripToolResultBoilerplate(rawText)
            val silent = (strippedRaw.isEmpty() || strippedRaw == "OK") && step.toolName.isNullOrBlank() && step.images.isEmpty()
            if (silent && step.role != "tool") continue

            val matched = if (pendingToolQueue.isNotEmpty()) pendingToolQueue.removeFirst() else null
            if (matched == null && silent) continue
            if (matched != null) {
                matched.item.images = step.images
                matched.item.detail = mergeToolCallAndResultDetail(matched.rawName, matched.initialDetail, rawText, lang)
                continue
            }

            val rawLabel = step.toolName?.trim()?.substringBefore(',')?.trim().orEmpty().ifEmpty { "tool" }
            val detail = summarizeToolDetail(rawText, lang)
            if (rawLabel.lowercase() in HOUSEKEEPING_TOOLS && detail.isEmpty() && step.images.isEmpty()) continue
            val group = ensureGroup(step.index)
            group.totalCount += 1
            val label = if (rawLabel == "tool" && step.role == "tool") {
                lang.pick(en = "Result", zh = "执行结果")
            } else {
                friendlyToolName(rawLabel, lang)
            }
            group.items.add(
                MutableActivityItem(
                    index = step.index,
                    rawToolName = rawLabel,
                    label = label,
                    detail = detail,
                    images = step.images,
                ),
            )
        }

        val genericSkip = setOf("执行结果", "Result", "system", "assistant")
        fun settle(entries: List<Any>): List<TranscriptBlock> = entries.mapNotNull { entry ->
            when (entry) {
                is TranscriptBlock -> entry
                is MutableAutoRun -> TranscriptBlock.AutoRun(entry.index, entry.count, settle(entry.blocks))
                is MutableActivityGroup -> {
                    if (entry.items.isEmpty() && entry.thinkingEntries.isEmpty()) return@mapNotNull null
                    val counts = LinkedHashMap<String, Int>()
                    for (item in entry.items) {
                        if (item.label.isBlank() || item.label in genericSkip) continue
                        counts[item.label] = (counts[item.label] ?: 0) + 1
                    }
                    val toolsLabel = counts.entries.take(3).joinToString(" · ") { (name, count) ->
                        if (count > 1) "$name ×$count" else name
                    }
                    TranscriptBlock.ActivityGroup(
                        startIndex = entry.startIndex,
                        totalCount = maxOf(entry.totalCount, entry.items.size),
                        toolsLabel = toolsLabel,
                        items = entry.items.map { item ->
                            ActivityItem(
                                index = item.index,
                                rawToolName = item.rawToolName,
                                label = item.label,
                                detail = item.detail,
                                filePath = item.filePath,
                                startLine = item.startLine,
                                endLine = item.endLine,
                                images = item.images,
                            )
                        },
                        thinkingEntries = entry.thinkingEntries.toList(),
                    )
                }
                else -> null
            }
        }
        return foldAutoTurns(settle(top), inView)
    }

    fun programLabel(program: String, lang: UiLanguage = UiLanguage.EN): String = when (program.trim().lowercase()) {
        "claude", "claude-code" -> "Claude Code"
        "codex" -> "Codex"
        "agy", "antigravity" -> "Antigravity"
        "shell", "bash", "zsh", "pwsh", "powershell" -> lang.pick(en = "Terminal", zh = "终端")
        else -> program.trim().ifEmpty { "Agent" }
    }

    /** The title with separators deduplicated and a bare program name replaced by program · space. */
    fun title(agent: ExternalAgent, lang: UiLanguage = UiLanguage.EN): String {
        if (agent.coordinator) return if (agent.named) agent.title else lang.pick(en = "Coordinator", zh = "总协调者")
        val label = programLabel(agent.program, lang)
        val generic = setOf(label.lowercase(), agent.program.trim().lowercase(), "antigravity cli", "claude code")
        val cleaned = stripMarkdown(agent.title).replace(TERMINAL_ADDRESS_RE, "")
        val parts = cleaned
            .split(SPLIT_TITLE_RE)
            .map { it.trim() }
            .filter { it.isNotEmpty() && it != "~" && !isRawHash(it) }
            .distinctBy { it.lowercase() }
        val kept = if (parts.size > 1) parts.filter { it.lowercase() !in generic }.ifEmpty { parts } else parts
        val joined = kept.joinToString(" · ")
        if (joined.isNotEmpty() && joined.lowercase() !in generic) return joined
        val space = sequenceOf(agent.workspace, agent.space).mapNotNull { it?.trim() }.firstOrNull {
            it.isNotEmpty() && it != "~" && it.lowercase() !in generic && !isRawHash(it)
        }?.let(::leafName)
        return if (space != null) "$label · $space" else label
    }

    /** The name a rename box opens with: none for a coordinator nobody has named. */
    fun nameToEdit(agent: ExternalAgent, lang: UiLanguage): String = if (agent.coordinator && !agent.named) "" else title(agent, lang)

    /** The computer's last resort for a name: "shell (wsl/t3f5)". */
    private val TERMINAL_ADDRESS_RE = Regex("""\s*\([\w-]+/[\w-]+\)$""")

    /** The program's own words, which only matter while it waits on the person or failed. */
    fun subtitle(agent: ExternalAgent): String? {
        if (agent.attention != "blocked" && agent.attention != "error") return null
        val raw = stripMarkdown(agent.statusMessage.orEmpty())
        if (raw.isEmpty() || isRawHash(raw)) return null
        val t = title(agent).trimEnd('…', '.').trim().lowercase()
        val s = raw.trimEnd('…', '.').trim().lowercase()
        if (t.isNotEmpty() && (t.contains(s) || s.contains(t))) return null
        return raw
    }

    /** What it is doing and for which project; [withProject] is false under a heading that names the project. */
    fun stateLine(agent: ExternalAgent, lang: UiLanguage, withProject: Boolean = true): String {
        val state = when {
            agent.attention == "blocked" -> lang.pick(en = "Waiting for you", zh = "等你回答")
            agent.attention == "error" -> lang.pick(en = "Failed", zh = "出错了")
            agent.attention == "working" -> lang.pick(en = "Running", zh = "在跑")
            agent.unreadDone -> lang.pick(en = "Finished", zh = "做完了")
            agent.attention == "finished" -> lang.pick(en = "Closed", zh = "已关闭")
            else -> lang.pick(en = "Idle", zh = "空闲")
        }
        val project = sequenceOf(agent.workspace, agent.space, agent.cwd)
            .mapNotNull { it?.trim()?.takeIf { name -> name.isNotEmpty() && name != "~" && !isRawHash(name) } }
            .firstOrNull()?.let(::leafName)
        return if (!withProject || project == null || title(agent, lang).contains(project)) state else "$state · $project"
    }
}
