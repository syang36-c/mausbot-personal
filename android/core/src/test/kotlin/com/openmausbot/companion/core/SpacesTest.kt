package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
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
        statusMessage: String? = null,
    ) = ExternalAgent(
        id = id, source = "herdr", machine = "wsl", program = program, title = title, attention = attention,
        space = space, terminalId = terminalId, updatedAt = updatedAt, unreadDone = unreadDone,
        statusMessage = statusMessage,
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
    }

    @Test
    fun idleCoordinatorStaysFirstEvenWithFiveBusyTerminals() {
        val lead = CompanionJson.decodeFromString<ExternalAgent>(
            """{"id":"lead","source":"herdr","machine":"wsl","space":"wsl/sp1","title":"Claude Code · libTV","coordinator":true}""",
        )
        val workers = (1..5).map { agent("busy$it", "working", space = libtv.id) }
        val sections = Spaces.sections(workers + lead + agent("idle", space = libtv.id), listOf(libtv), emptyList(), true)
        val sessions = sections.single { it.key == "wsl" }.spaces.single().sessions
        assertEquals(lead, sessions.first())
        assertEquals(listOf(lead) + workers, Spaces.visible(sessions))
        assertEquals("总协调者", Spaces.title(lead, UiLanguage.ZH))
        assertEquals("Coordinator", Spaces.title(lead, UiLanguage.EN))
        assertEquals(listOf(lead), Spaces.filterSections(sections, "总协调者", UiLanguage.ZH).single().spaces.single().sessions)
    }

    @Test
    fun aCoordinatorGoesByTheNameItWasGivenAndOnlyWithoutOneByTheUsual() {
        fun lead(extra: String) = CompanionJson.decodeFromString<ExternalAgent>(
            """{"id":"lead","source":"herdr","machine":"wsl","program":"claude","space":"wsl/sp1","title":"装修总管","coordinator":true$extra}""",
        )
        val named = lead(""","named":true""")
        assertEquals("装修总管", Spaces.title(named, UiLanguage.ZH))
        assertEquals("装修总管", Spaces.nameToEdit(named, UiLanguage.ZH))
        val sections = Spaces.sections(listOf(named), listOf(libtv), emptyList(), true)
        assertEquals(listOf(named), Spaces.filterSections(sections, "装修", UiLanguage.ZH).single().spaces.single().sessions)

        assertEquals("总协调者", Spaces.title(lead(""), UiLanguage.ZH), "a title its program made up is not a name")
        assertEquals("", Spaces.nameToEdit(lead(""), UiLanguage.ZH), "saving an untouched box must not name it")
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
        assertEquals("终端 · video-skills", Spaces.title(agent("a", title = "shell (wsl/t3f5)", program = "shell", space = "wsl/sp9abc12").copy(workspace = "video-skills"), UiLanguage.ZH))
    }

    @Test
    fun spacesWithSessionsComeFirstAndOtherwiseKeepTheirOrder() {
        val empty = HerdrSpace(id = "wsl/sp0", machine = "wsl", name = "novel write")
        val wsl = Spaces.sections(
            agents = listOf(agent("a", space = "wsl/sp2"), agent("b", space = "wsl/sp1")),
            spaces = listOf(empty, libtv, storagent),
            machines = listOf(ExternalMachine("wsl", "connected")),
            herdrConnected = true,
        ).first { it.key == "wsl" }
        assertEquals(listOf("libTV", "StoraGent", "novel write"), wsl.spaces.map { it.space.name })
    }

    @Test
    fun theSecondLineSaysTheStateAndTheProject() {
        fun line(agent: ExternalAgent) = Spaces.stateLine(agent.copy(title = "剪第一场", workspace = "video-skills"), UiLanguage.ZH)
        assertEquals("在跑 · video-skills", line(agent("a", attention = "working", statusMessage = "2 shells still running")))
        assertEquals("做完了 · video-skills", line(agent("a", attention = "done", unreadDone = true, statusMessage = "Task complete")))
        assertEquals("等你回答 · video-skills", line(agent("a", attention = "blocked")))
        assertEquals("出错了 · video-skills", line(agent("a", attention = "error")))
        assertEquals("空闲 · video-skills", line(agent("a")))
        assertEquals("空闲", Spaces.stateLine(agent("a", space = "video-skills", title = "claude"), UiLanguage.ZH), "the title already names it")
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
    fun compactionFollowsTheCurrentScreenUntilANewerTerminalEvent() {
        val idle = agent("a").copy(canInterrupt = true)
        val compacting = idle.copy(attention = "working", statusMessage = "compacting", compacting = "manual")
        val screen = ExternalAgentDetail(compacting)
        assertEquals(compacting, Spaces.sessionAgent(screen, idle))
        assertEquals(3_000L, Spaces.detailPollMs(Spaces.sessionAgent(screen, idle)))
        val blocked = idle.copy(attention = "blocked", updatedAt = "2026-12-17T10:01:00Z")
        assertEquals(blocked, Spaces.sessionAgent(screen, blocked))
        val finished = idle.copy(attention = "finished", canInterrupt = false)
        assertEquals(finished, Spaces.sessionAgent(screen, finished))
        assertEquals(idle, Spaces.sessionAgent(ExternalAgentDetail(idle), compacting))
        assertEquals(compacting, Spaces.sessionAgent(screen, null))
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

    @Test
    fun stripsMarkdownRemovesHashesAndDeduplicatesSubtitle() {
        assertEquals("Build passed", Spaces.stripMarkdown("## **Build** [passed](file:///tmp/out.log)"))
        assertTrue(Spaces.isRawHash("wsl/sp9abc12"))
        assertTrue(Spaces.isRawHash("123e4567-e89b-12d3-a456-426614174000"))
        assertFalse(Spaces.isRawHash("Build project"))

        val withHashTitle = agent("a", title = "Claude Code · wsl/sp9abc12 · Fix crash", statusMessage = "Fix crash...")
        assertEquals("Fix crash", Spaces.title(withHashTitle))
        assertNull(Spaces.subtitle(withHashTitle.copy(attention = "blocked")))

        val distinctSub = agent("b", title = "Refactor auth", statusMessage = "`Waiting` for approval")
        assertEquals("Waiting for approval", Spaces.subtitle(distinctSub.copy(attention = "blocked")))
        assertEquals("Waiting for approval", Spaces.subtitle(distinctSub.copy(attention = "error")))
        assertNull(Spaces.subtitle(distinctSub.copy(attention = "working")))
    }

    @Test
    fun isolatesHerdrCwdFallbackAndNormalizesPathsAndTimestamps() {
        val herdrSameCwd = ExternalAgent(
            id = "h1", source = "herdr", machine = "win32", program = "claude",
            title = "Unspaced", space = "missing", cwd = "C:\\repo\\sub\\",
        )
        val standaloneSameCwd = ExternalAgent(
            id = "s1", source = "claude-standalone", machine = "win32", program = "claude",
            title = "Standalone", cwd = "C:\\repo\\sub\\",
        )
        val winSpace = HerdrSpace(id = "win32/sp1", machine = "win32", name = "Repo", cwd = "C:/repo/sub")
        assertNull(Spaces.spaceFor(herdrSameCwd, listOf(winSpace)))
        assertEquals("win32/sp1", Spaces.spaceFor(standaloneSameCwd, listOf(winSpace))?.id)

        assertEquals("OpenMausBot", Spaces.leafName("/home/alice/OpenMausBot/"))
        assertEquals("~/project/app", Spaces.shortenHomePath("/home/alice/project/app"))
        assertEquals("~\\work\\repo", Spaces.shortenHomePath("C:\\Users\\bob\\work\\repo"))

        assertEquals(java.time.Instant.parse("2026-12-17T11:56:00Z").toEpochMilli(), Spaces.updatedMs(agent("a", updatedAt = "2026-12-17T19:56:00+08:00")))

        val sections = Spaces.sections(
            agents = listOf(standaloneSameCwd.copy(statusMessage = "Waiting on test run")),
            spaces = listOf(winSpace),
            machines = emptyList(),
            herdrConnected = true,
        )
        val hit = Spaces.filterSections(sections, "waiting on test", UiLanguage.EN)
        assertEquals(listOf("s1"), hit.first { it.key == "win32" }.spaces.single().sessions.map { it.id })
    }

    @Test
    fun buildsUnifiedTranscriptBlocksAndFoldsToolResultsAndThinking() {
        val steps = listOf(
            ExternalAgentStep(index = 1, role = "user", summary = "Check board", content = "<USER_REQUEST>\nCheck board\n</USER_REQUEST>"),
            ExternalAgentStep(index = 2, role = "assistant", summary = "Run /swarm board (default shortcut alt+s) to open the live board.", content = "Run /swarm board (default shortcut alt+s) to open the live board."),
            ExternalAgentStep(
                index = 3,
                role = "assistant",
                summary = "Tool call: update_steps",
                toolName = "update_steps",
                toolCalls = listOf(ExternalAgentToolCall(name = "update_steps")),
            ),
            ExternalAgentStep(index = 4, role = "tool", summary = "OK", content = "OK"),
            ExternalAgentStep(
                index = 5,
                role = "assistant",
                summary = "Tool call: read_board, swarm, manage_subagents",
                thinking = "Should inspect current board state first.",
                toolName = "read_board, swarm, manage_subagents",
                toolCalls = listOf(
                    ExternalAgentToolCall(name = "read_board", detail = "since #40"),
                    ExternalAgentToolCall(name = "swarm", detail = "status"),
                    ExternalAgentToolCall(name = "manage_subagents", detail = "list"),
                ),
            ),
            ExternalAgentStep(index = 6, role = "tool", summary = """{"messages":[],"head":40}""", content = """{"messages":[],"head":40}"""),
            ExternalAgentStep(index = 7, role = "tool", summary = """{"title":"Fix layout","board":"local"}""", content = """{"title":"Fix layout","board":"local"}"""),
            ExternalAgentStep(index = 8, role = "tool", summary = "You have 4 active subagent(s):", content = "You have 4 active subagent(s):\n- worker-1"),
            ExternalAgentStep(
                index = 9,
                role = "assistant",
                summary = "Tool call: read_file",
                toolName = "read_file",
                toolCalls = listOf(
                    ExternalAgentToolCall(
                        name = "read_file",
                        detail = "transcript.jsonl (L1-132)",
                        filePath = "/tmp/transcript.jsonl",
                        startLine = 1,
                        endLine = 132,
                    ),
                ),
            ),
            ExternalAgentStep(
                index = 10,
                role = "tool",
                summary = "Partial read",
                content = "Partial read (lines 1-132 of 132). Showing bytes 0-46080 of 245250 in this line range, truncated at the 46080-byte limit.",
            ),
            ExternalAgentStep(index = 11, role = "tool", summary = """{"orphaned":true}""", content = """{"orphaned":true}"""),
            ExternalAgentStep(index = 12, role = "assistant", summary = "Done checking", thinking = "Ready to report.", content = "All checks complete."),
            ExternalAgentStep(index = 13, role = "user", summary = "Summarize", content = "Summarize"),
            ExternalAgentStep(index = 14, role = "assistant", summary = "Summary", thinking = "Double check final wording.", content = "Summary answer."),
        )

        val zhBlocks = Spaces.buildTranscriptBlocks(steps, UiLanguage.ZH)
        // 0: User("Check board")
        // 1: ActivityGroup (read_board, swarm, manage_subagents, read_file, orphan result; merged thinking)
        // 2: Assistant("All checks complete.")
        // 3: User("Summarize")
        // 4: ActivityGroup (thinking-only "Double check final wording.")
        // 5: Assistant("Summary answer.")
        assertEquals(6, zhBlocks.size)
        val user = assertIs<TranscriptBlock.User>(zhBlocks[0])
        assertEquals("Check board", user.text)

        val activity = assertIs<TranscriptBlock.ActivityGroup>(zhBlocks[1])
        assertEquals(5, activity.totalCount)
        assertEquals("读取看板 · 蜂群协作 · 子代理", activity.toolsLabel)
        assertEquals(
            listOf("Should inspect current board state first.", "Ready to report."),
            activity.thinkingEntries,
        )
        assertEquals("since #40", activity.items[0].detail)
        assertEquals("status", activity.items[1].detail)
        assertEquals("list", activity.items[2].detail)
        assertEquals("transcript.jsonl · L1-132", activity.items[3].detail)
        assertEquals("/tmp/transcript.jsonl", activity.items[3].filePath)
        assertEquals("已完成", activity.items[4].detail)

        val reply = assertIs<TranscriptBlock.Assistant>(zhBlocks[2])
        assertEquals("All checks complete.", reply.text)

        val user2 = assertIs<TranscriptBlock.User>(zhBlocks[3])
        assertEquals("Summarize", user2.text)

        val thinkOnly = assertIs<TranscriptBlock.ActivityGroup>(zhBlocks[4])
        assertTrue(thinkOnly.items.isEmpty())
        assertEquals(listOf("Double check final wording."), thinkOnly.thinkingEntries)

        val reply2 = assertIs<TranscriptBlock.Assistant>(zhBlocks[5])
        assertEquals("Summary answer.", reply2.text)

        val enBlocks = Spaces.buildTranscriptBlocks(steps, UiLanguage.EN)
        val enActivity = assertIs<TranscriptBlock.ActivityGroup>(enBlocks[1])
        assertEquals("Board · Swarm · Subagent", enActivity.toolsLabel)
        assertEquals("Completed", enActivity.items[4].detail)
    }

    @Test
    fun `mergeSteps preserves recent conversation steps past MAX_STEPS, maps mcp_agy-fast labels, and strips Antigravity CLI prefix`() {
        val held = listOf(
            ExternalAgentStep(index = 0, role = "user", summary = "Check logs", content = "Check logs"),
            ExternalAgentStep(index = 1, role = "assistant", summary = "Investigating", content = "Investigating"),
        ) + (2..100).map { idx ->
            ExternalAgentStep(
                index = idx,
                role = if (idx % 2 == 0) "assistant" else "tool",
                summary = if (idx % 2 == 0) "Tool call: mcp_agy-fast_fast_batch_search" else "result",
                toolName = if (idx % 2 == 0) "mcp_agy-fast_fast_batch_search" else null,
                content = if (idx % 2 == 0) null else "hit",
            )
        }
        val fresh = (100..260).map { idx ->
            ExternalAgentStep(
                index = idx,
                role = if (idx % 2 == 0) "assistant" else "tool",
                summary = if (idx % 2 == 0) "Tool call: mcp_agy-fast_fast_batch_search" else "result",
                toolName = if (idx % 2 == 0) "mcp_agy-fast_fast_batch_search" else null,
                content = if (idx % 2 == 0) null else "hit",
            )
        }

        val merged = Spaces.mergeSteps(held, fresh)
        assertNotNull(merged)
        assertEquals(listOf(0, 1), merged.take(2).map { it.index })

        val blocks = Spaces.buildTranscriptBlocks(
            listOf(
                ExternalAgentStep(
                    index = 10,
                    role = "assistant",
                    summary = "Tool call: mcp_agy-fast_fast_batch_search",
                    toolName = "mcp_agy-fast_fast_batch_search",
                    toolCalls = listOf(ExternalAgentToolCall(name = "mcp_agy-fast_fast_batch_search", detail = "pattern")),
                ),
            ),
            UiLanguage.ZH,
        )
        val group = assertIs<TranscriptBlock.ActivityGroup>(blocks.single())
        assertEquals("代码检索", group.toolsLabel)
        assertEquals("代码检索", group.items.single().label)

        val cliAgent = agent("herdr:wsl:t2bp", program = "antigravity", title = "Antigravity CLI · Android App Redesign Plan")
        assertEquals("Android App Redesign Plan", Spaces.title(cliAgent))
    }

    @Test
    fun `commands narrow by name first and then by what they do`() {
        val ponytail = "/config:..:..:marketplaces:ponytail:skills:tail-audit"
        val commands = listOf(
            ExternalAgentCommand("/compact", "压缩对话，腾出空间", "builtin", "send"),
            ExternalAgentCommand("/model", "换模型", "builtin", "send"),
            ExternalAgentCommand("/docs", "Write about a model.", "skill", "fill"),
            ExternalAgentCommand("/data-model", "Draw tables.", "skill", "fill"),
            ExternalAgentCommand("\$writing-plans", "TDD plans.", "skill", "fill"),
            ExternalAgentCommand(ponytail, "Quality audit.", "skill", "fill"),
        )
        fun texts(query: String, recent: List<String> = emptyList()) = Spaces.narrowCommands(commands, recent, query).map { it.text }

        assertEquals(commands.map { it.text }, texts(""))
        assertEquals(listOf("/model", "/data-model", "/docs"), texts("mod"))
        assertEquals(listOf("/compact"), texts("空间"))
        assertEquals(listOf("\$writing-plans"), texts("WRITING"))
        assertEquals(listOf(ponytail), texts("ponytail"), "the whole path is searched")
        assertEquals(emptyList(), texts("nothing like it"))
        assertEquals("/tail-audit", commands.last().label)
        assertEquals("\$writing-plans", commands[4].label)
    }

    @Test
    fun `the last five used commands come first`() {
        val commands = ('a'..'h').map { ExternalAgentCommand("/$it", "", "skill", "fill") }
        val used = listOf("/h", "/gone", "/b", "/g", "/c", "/f", "/e")
        assertEquals("hbgcfade".map { "/$it" }, Spaces.narrowCommands(commands, used, "").map { it.text })
    }

    @Test
    fun `a draft narrows the list until it is more than a command's name`() {
        assertEquals("", Spaces.commandQuery("", "/"))
        assertEquals("mod", Spaces.commandQuery("", "/mod"))
        assertEquals("writ", Spaces.commandQuery("", "\$writ"))
        assertEquals("", Spaces.commandQuery("看一下这个", "看一下这个"))
        assertEquals("压缩", Spaces.commandQuery("看一下这个", "看一下这个压缩"))
        assertNull(Spaces.commandQuery("", "/model opus"))
        assertNull(Spaces.commandQuery("看一下这个", "看一下"))
    }

    @Test
    fun aPermissionIsShownAsTheOpenTerminalGivesItNotShortenedByTheList() {
        val listed = ExternalAgent("a", attention = "blocked", statusMessage = "rm -rf build …", updatedAt = "2026-12-27T08:00:09Z")
        val opened = listed.copy(statusMessage = "rm -rf build\nrm -rf ~/work", updatedAt = "2026-12-27T08:00:00Z")
        assertEquals("rm -rf build\nrm -rf ~/work", Spaces.sessionAgent(ExternalAgentDetail(agent = opened), listed)?.statusMessage)
        assertEquals("working", Spaces.sessionAgent(ExternalAgentDetail(agent = opened), listed.copy(attention = "working"))?.attention)
    }
}
