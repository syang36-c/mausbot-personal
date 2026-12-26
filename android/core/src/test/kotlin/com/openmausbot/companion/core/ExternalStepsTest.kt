package com.openmausbot.companion.core

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class ExternalStepsTest {
    private fun call(index: Int, vararg calls: ExternalAgentToolCall) =
        ExternalAgentStep(index, "assistant", toolName = calls.joinToString(", ") { it.name }, toolCalls = calls.toList())

    private fun result(index: Int, content: String? = null, images: List<String> = emptyList()) =
        ExternalAgentStep(index, "tool", content = content, images = images)

    private fun group(vararg steps: ExternalAgentStep) =
        assertIs<TranscriptBlock.ActivityGroup>(Spaces.buildTranscriptBlocks(steps.toList()).single())

    @Test
    fun anImageOnlyMessageIsABubble() {
        val user = assertIs<TranscriptBlock.User>(
            Spaces.buildTranscriptBlocks(listOf(ExternalAgentStep(3, "user", images = listOf("10-0", "10-1")))).single(),
        )
        assertEquals("", user.text)
        assertEquals(listOf("10-0", "10-1"), user.images)
    }

    @Test
    fun anEmptyResultTakesItsPlaceAndImagesStayWithTheirCall() {
        val items = group(
            call(
                1,
                ExternalAgentToolCall("Bash", detail = "Clean"),
                ExternalAgentToolCall("Read", filePath = "/tmp/shot.png"),
                ExternalAgentToolCall("Bash", detail = "Run tests"),
            ),
            result(2),
            result(3, images = listOf("90-0")),
            result(4, "Command exited with code 1\nboom"),
        ).items
        assertEquals(listOf("Clean", "shot.png", "退出码 1 · Run tests"), items.map { it.detail })
        assertEquals(listOf(emptyList(), listOf("90-0"), emptyList()), items.map { it.images })
    }

    @Test
    fun aResultWithOnlyAnImageShowsWithoutACall() {
        assertEquals(listOf("7-0"), group(result(2, images = listOf("7-0"))).items.single().images)
    }

    @Test
    fun claudeToolsReadAsPlainWords() {
        val names = listOf("Read", "Edit", "Write", "Grep", "Glob", "Agent", "exec_command")
        assertEquals(
            listOf("读取文件", "修改文件", "写入文件", "代码搜索", "查找文件", "子代理", "终端命令"),
            group(call(1, *names.map { ExternalAgentToolCall(it, detail = "x") }.toTypedArray())).items.map { it.label },
        )
    }

    @Test
    fun olderStepsGoBeforeTheOldestUnbrokenStepAndAreNotTrimmedAgain() {
        fun step(index: Int) = ExternalAgentStep(index, "tool", content = "s$index")
        // Steps 3 and 90 were kept from before the unbroken tail, which starts at 100.
        val held = listOf(step(3), step(90)) + (100..299).map(::step)
        assertEquals(100, Spaces.oldestUnbroken(held))

        val back = Spaces.prependSteps(held, 100, (50..99).map(::step))
        assertEquals(listOf(3) + (50..299), back.map { it.index })
        assertEquals(back + step(300), Spaces.mergeSteps(back, listOf(step(299), step(300)), trim = false))
        assertEquals((0..5).toList(), Spaces.prependSteps(listOf(step(4), step(5)), 4, (0..3).map(::step)).map { it.index })
    }

    @Test
    fun subagentsReadAsOneLineWithTheRunningOnesFirst() {
        fun sub(id: String, state: String, ended: String? = null) =
            ExternalSubagent(id, "task $id", state, "2026-12-26T01:00:00Z", ended)
        val all = listOf(sub("a", "done", "2026-12-26T01:12:30Z"), sub("b", "running"), sub("c", "failed", "2026-12-26T01:00:20Z"), sub("d", "running"))
        assertEquals("子代理：2 个在跑，1 个完成，1 个没做完", Spaces.subagentLine(all, UiLanguage.ZH))
        assertEquals("子代理：1 个完成", Spaces.subagentLine(all.take(1), UiLanguage.ZH))
        assertEquals(listOf("b", "d", "a", "c"), Spaces.runningFirst(all).map { it.id })
        val now = java.time.Instant.parse("2026-12-26T02:05:00Z").toEpochMilli()
        assertEquals(
            listOf("完成 · 12 分钟", "在跑 1 小时 5 分钟", "没做完 · 不到 1 分钟"),
            all.take(3).map { Spaces.subagentState(it, now, UiLanguage.ZH) },
        )
    }
}
