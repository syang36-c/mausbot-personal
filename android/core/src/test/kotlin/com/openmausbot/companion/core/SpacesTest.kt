package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlinx.serialization.decodeFromString

class SpacesTest {
    private fun agent(
        id: String,
        attention: String = "idle",
        space: String? = null,
        terminalId: String? = null,
        program: String = "claude",
        title: String = "",
        updatedAt: String = "2026-12-17T10:00:00Z",
        unreadDone: Boolean = false,
    ) = ExternalAgent(
        id = id, source = "herdr", machine = "wsl", program = program, title = title, attention = attention,
        space = space, terminalId = terminalId, updatedAt = updatedAt, unreadDone = unreadDone,
    )

    private val libtv = HerdrSpace(
        id = "wsl/sp1", machine = "wsl", name = "libTV",
        tabs = listOf(HerdrTab("t", HerdrPaneNode(kind = "split", first = HerdrPaneNode(agentId = "a-mounted"), second = HerdrPaneNode(terminalId = "wsl/t9")))),
    )
    private val storagent = HerdrSpace(id = "wsl/sp2", machine = "wsl", name = "StoraGent")

    @Test
    fun decodesTheDesktopWireShape() {
        val json = """{"spaces":[{"id":"wsl/sp1","machine":"wsl","name":"libTV","cwd":"/x","color":"ansi6","tabs":[{"id":"t","title":"x",
            "root":{"kind":"split","id":"p","direction":"row","ratio":0.5,"first":{"kind":"leaf","id":"l1","agentId":"a"},"second":{"kind":"leaf","id":"l2"}}}]}],"versions":{}}"""
        val spaces = CompanionJson.decodeFromString<HerdrSpaces>(json)
        assertEquals("a", spaces.spaces.single().tabs.single().root?.first?.agentId)
    }

    @Test
    fun groupsByMountedPaneThenSpaceIdThenName() {
        val sections = Spaces.sections(
            agents = listOf(
                agent("a-mounted"),
                agent("a-terminal", terminalId = "wsl/t9"),
                agent("a-by-id", space = "wsl/sp2"),
                agent("a-by-name", space = "StoraGent"),
                agent("a-nowhere", space = "gone"),
                agent("a-shell", space = "wsl/sp2", program = "shell"),
                agent("a-finished", space = "wsl/sp2", attention = "finished"),
            ),
            spaces = listOf(libtv, storagent),
            machines = listOf(ExternalMachine("wsl", "connected")),
            herdrConnected = true,
        )
        assertEquals(listOf("win32", "wsl"), sections.map { it.key })
        val wsl = sections[1]
        assertEquals(true, wsl.connected)
        assertEquals(listOf("a-mounted", "a-terminal"), wsl.spaces[0].sessions.map { it.id })
        assertEquals(listOf("a-by-id", "a-by-name", "a-shell"), wsl.spaces[1].sessions.map { it.id })
        assertEquals(listOf("a-nowhere"), wsl.unspacedAgents.map { it.id })
    }

    @Test
    fun groupsNonHerdrSourcesAndAgyProjects() {
        val agyProj = ExternalAgentProject(id = "proj-1", name = "MobileApp", cwd = "/work/app")
        val agySession = ExternalAgent(
            id = "agy:1", source = "agy-desktop", machine = "win32", program = "agy",
            title = "Refactor navigation", attention = "working", projectId = "proj-1", canSend = true,
        )
        val claudeStandalone = ExternalAgent(
            id = "cli:1", source = "claude-standalone", machine = "wsl", program = "claude",
            title = "Fix build", attention = "blocked", statusMessage = "Approve command",
        )
        val sections = Spaces.sections(
            agents = listOf(agySession, claudeStandalone),
            spaces = listOf(libtv),
            machines = listOf(ExternalMachine("wsl", "connected")),
            herdrConnected = true,
            agyProjects = listOf(agyProj),
        )
        val win32 = sections.first { it.key == "win32" }
        assertEquals(listOf("proj-1"), win32.agyProjects.map { it.project.id })
        assertEquals(listOf("agy:1"), win32.agyProjects.single().sessions.map { it.id })
        val wsl = sections.first { it.key == "wsl" }
        assertEquals(listOf("cli:1"), wsl.unspacedAgents.map { it.id })

        val activeOnly = Spaces.filterSections(sections, SpacesFilter.ACTIVE)
        assertEquals(emptyList(), activeOnly.first { it.key == "wsl" }.spaces)
        assertEquals(listOf("cli:1"), activeOnly.first { it.key == "wsl" }.unspacedAgents.map { it.id })
    }

    @Test
    fun ordersBlockedThenWorkingThenNewest() {
        val sorted = listOf(
            agent("old", updatedAt = "2026-12-17T09:00:00Z"),
            agent("new", updatedAt = "2026-12-17T11:00:00Z"),
            agent("working", attention = "working"),
            agent("blocked", attention = "blocked"),
        ).sortedWith(Spaces.order)
        assertEquals(listOf("blocked", "working", "new", "old"), sorted.map { it.id })
    }

    @Test
    fun visibleKeepsEverythingThatNeedsALook() {
        val sessions = (1..7).map { agent("idle$it") } + agent("done", unreadDone = true)
        val shown = Spaces.visible(sessions, limit = 5)
        assertEquals(listOf("idle1", "idle2", "idle3", "idle4", "done"), shown.map { it.id })
    }

    @Test
    fun titleDropsTheBareProgramName() {
        assertEquals("shell-ux 动效", Spaces.title(agent("a", title = "Claude Code · shell-ux 动效 · shell-ux 动效")))
        assertEquals("Claude Code · libTV", Spaces.title(agent("a", title = "claude", space = "libTV")))
        assertEquals("Codex", Spaces.title(agent("a", title = "", program = "codex")))
    }

    @Test
    fun relativeAge() {
        val now = java.time.Instant.parse("2026-12-17T12:00:00Z").toEpochMilli()
        assertEquals("1m", Spaces.relativeAge("2026-12-17T11:59:30Z", now))
        assertEquals("4m", Spaces.relativeAge("2026-12-17T11:56:00Z", now))
        assertEquals("2h", Spaces.relativeAge("2026-12-17T10:00:00Z", now))
        assertEquals("", Spaces.relativeAge("not a date", now))
    }

    @Test
    fun appliesEachUpdateKind() {
        val held = listOf(agent("a"), agent("b"))
        assertEquals(listOf("working", "idle"), Spaces.apply(held, ExternalAgentEvent(agent = agent("a", attention = "working"))).map { it.attention })
        assertEquals(listOf("a", "b", "c"), Spaces.apply(held, ExternalAgentEvent(agent = agent("c"))).map { it.id })
        assertEquals(listOf("b"), Spaces.apply(held, ExternalAgentEvent(removedId = "a")).map { it.id })
        assertEquals(listOf("z"), Spaces.apply(held, ExternalAgentEvent(agents = listOf(agent("z")))).map { it.id })
        assertEquals(held, Spaces.apply(held, ExternalAgentEvent(docsChanged = true)))
    }

    @Test
    fun mergesStepsOnlyWhenTheyContinueTheHeldOnes() {
        fun step(index: Int, summary: String = "s$index") = ExternalAgentStep(index = index, summary = summary)
        val held = (0..2).map { step(it) }

        assertEquals((0..4).map { step(it) }, Spaces.mergeSteps(held, listOf(step(2), step(3), step(4))))
        assertEquals(held, Spaces.mergeSteps(held, listOf(step(2))))
        assertEquals(listOf(step(7), step(8)), Spaces.mergeSteps(held, listOf(step(7), step(8))), "anchor gone: the server sent the whole tail")
        assertEquals(null, Spaces.mergeSteps(held, listOf(step(2, "rewritten"), step(3))), "same index, different step: a new transcript")
        assertEquals(null, Spaces.mergeSteps(held, emptyList()))
        assertEquals(listOf(step(0)), Spaces.mergeSteps(emptyList(), listOf(step(0))))
        val long = (0 until Spaces.MAX_STEPS).map { step(it) }
        assertEquals(Spaces.MAX_STEPS, Spaces.mergeSteps(long, listOf(step(Spaces.MAX_STEPS - 1), step(Spaces.MAX_STEPS)))!!.size)
    }
}
