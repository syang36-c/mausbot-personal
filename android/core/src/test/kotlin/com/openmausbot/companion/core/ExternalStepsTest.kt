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
            listOf("读取文件", "修改文件", "写入文件", "代码搜索", "查找文件", "子代理", "运行命令"),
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

    /** `> ` is a `user` step, `< ` an answer, `$ ` a call and its result, `@ ` a prompt the program had scheduled, `~ ` an answer given before the turn is over. */
    private fun talk(vararg lines: String): List<ExternalAgentStep> = lines.flatMap { line ->
        val text = line.drop(2)
        when (line.take(2)) {
            "> " -> listOf(ExternalAgentStep(role = "user", content = text))
            "@ " -> listOf(ExternalAgentStep(role = "user", content = text, origin = "program"))
            "~ " -> listOf(ExternalAgentStep(content = text, interim = true))
            "$ " -> listOf(call(0, ExternalAgentToolCall("Bash", detail = text)), result(0, "ok"))
            else -> listOf(ExternalAgentStep(content = text))
        }
    }.mapIndexed { index, step -> step.copy(index = index) }

    private fun shape(blocks: List<TranscriptBlock>): List<Any> = blocks.map { block ->
        when (block) {
            is TranscriptBlock.User -> "user:${block.text}"
            is TranscriptBlock.Assistant -> "assistant:${block.text}"
            is TranscriptBlock.Letter -> "${block.from}:${block.text}"
            is TranscriptBlock.ActivityGroup -> "steps"
            is TranscriptBlock.AutoRun -> listOf(block.count) + shape(block.blocks)
        }
    }

    private fun shapeOf(vararg lines: String) = shape(Spaces.buildTranscriptBlocks(talk(*lines)))

    @Test
    fun turnsThatWorkersSubagentsAndProgramsStartFormOneRunBesideTheQuestionAndItsAnswer() {
        assertEquals(
            listOf<Any>(
                "user:现在到哪了？", "steps", "assistant:两个在做。",
                listOf(2, "t2 fix:改好了", "steps", "assistant:收下 t2。", "子代理汇报:Review finished"), "assistant:审查过了。",
                listOf(1, "程序通知:t3 build exited (exit 0)."), "assistant:构建好了。",
                listOf(1, "程序通知:继续跟进"), "assistant:都做完了。",
                "user:装吧", "assistant:在装。",
            ),
            shapeOf(
                "> 现在到哪了？", "$ git log", "< 两个在做。",
                "> <pasted_content id=\"1f\"><hc from=\"t2 fix\">改好了</hc>\n</pasted_content id=\"1f\">", "$ git show", "< 收下 t2。",
                "> <task-notification><summary>Review finished</summary></task-notification>", "< 审查过了。",
                "> <hc>t3 build exited (exit 0).</hc>", "< 构建好了。",
                "@ 继续跟进", "< 都做完了。",
                "> 装吧", "< 在装。",
            ),
        )
    }

    private fun letter(text: String) = "> <hc from=\"t2 fix\">$text</hc>"

    @Test
    fun aTurnShowsWhatItEndsWithAndFoldsWholeWhenThatIsNothingOrWasSaidOnTheWay() {
        assertEquals(
            listOf<Any>(
                "user:到哪了？", "assistant:在做。",
                listOf(
                    3, "t2 fix:一", "assistant:我先核对。", "steps", "assistant:已处理",
                    "t2 fix:二", "assistant:再看一眼。", "steps", "assistant:**已处理。**", "t2 fix:三", "steps",
                ),
                "assistant:t2 的问题已处理，要现在装吗？",
                listOf(1, "t2 fix:四", "assistant:先读屏幕。"),
            ),
            shapeOf(
                "> 到哪了？", "< 在做。",
                letter("一"), "< 我先核对。", "$ ls", "< 已处理",
                letter("二"), "~ 再看一眼。", "$ ls", "< **已处理。**",
                letter("三"), "$ ls", "< t2 的问题已处理，要现在装吗？",
                letter("四"), "~ 先读屏幕。",
            ),
        )
    }

    @Test
    fun theLastThreeRepliesSinceThePersonSpokeAndAnyInViewAreInFull() {
        fun turns(range: IntRange) = range.flatMap { listOf(letter("信$it"), "< 答$it") }.toTypedArray()
        val steps = talk("> 开始", "< 好。", *turns(1..5), "> 继续", "< 好。", *turns(6..6))
        val blocks = Spaces.buildTranscriptBlocks(steps)
        assertEquals(
            listOf<Any>(
                "user:开始", "assistant:好。", listOf(3, "t2 fix:信1", "assistant:答1", "t2 fix:信2", "assistant:答2", "t2 fix:信3"), "assistant:答3",
                listOf(1, "t2 fix:信4"), "assistant:答4", listOf(1, "t2 fix:信5"), "assistant:答5",
                "user:继续", "assistant:好。", listOf(1, "t2 fix:信6"), "assistant:答6",
            ),
            shape(blocks),
        )
        assertEquals(2, assertIs<TranscriptBlock.AutoRun>(blocks[2]).earlier)
        assertEquals(
            listOf<Any>(listOf(2, "t2 fix:信1", "assistant:答1", "t2 fix:信2"), "assistant:答2", listOf(1, "t2 fix:信3"), "assistant:答3"),
            shape(Spaces.buildTranscriptBlocks(steps, inView = setOf(5))).subList(2, 6),
        )
    }

    @Test
    fun anAnswerStaysWholeWhenAWorkerWritesBeforeItOrThePersonSpeaksDuringAnAutomaticTurn() {
        assertEquals(
            listOf<Any>(
                "user:为什么慢？", "steps", "t2 fix:改好了", "assistant:因为要重读。",
                listOf(1, "t3 look:看完了", "steps"), "user:先别装", "assistant:好，不装。",
                "user:还有吗？", "t4 log:日志在这", "assistant:没有了。",
                "user:查一下", "assistant:我先看看。", "assistant:查到了。",
            ),
            shapeOf(
                "> 为什么慢？", "$ rg slow", "> <hc from=\"t2 fix\">改好了</hc>", "< 因为要重读。",
                "> <hc from=\"t3 look\">看完了</hc>", "$ cat log", "> 先别装", "< 好，不装。",
                "> 还有吗？", "> <hc from=\"t4 log\">日志在这</hc>", "< 没有了。",
                "> 查一下", "~ 我先看看。", "> <hc>t5 exited (exit 0).</hc>", "< 查到了。",
            ),
        )
    }

    @Test
    fun wordsAfterALetterAreThePersonsAndTheCoordinatorsBriefIsHidden() {
        assertEquals(
            listOf<Any>("user:<hc from=\"t2 fix\">改好了</hc> 这条是什么意思？", "assistant:是汇报。"),
            shapeOf(
                "> Read ~/.config/herdr-core/coordinator.md in full and work by it. Reply in one line that you are ready.", "< 已就绪。",
                "> <hc from=\"t2 fix\">改好了</hc> 这条是什么意思？", "< 是汇报。",
            ),
        )
        assertEquals(listOf<Any>("user:第一行\n第二行"), shapeOf("> <pasted_content id=\"1f\">\n第一行\n第二行\n</pasted_content id=\"1f\">"))
    }

    @Test
    fun theLastQuestionItsAnswerAndEveryMessageSinceAreKeptAsStepsArrive() {
        val turns = (0 until 12).flatMap { n -> listOf("> <hc from=\"t$n job\">report $n</hc>") + List(30) { "$ step" } + "< took $n" }
        val steps = talk("> an old question", "< an old answer", "> how far?", "< two left", *turns.toTypedArray())
        var held = steps.take(150)
        for (upTo in 151..steps.size) held = Spaces.mergeSteps(held, steps.subList(upTo - 2, upTo))!!
        assertEquals(steps.takeLast(Spaces.MAX_STEPS), held.takeLast(Spaces.MAX_STEPS))
        assertEquals(listOf("how far?", "two left", "<hc from=\"t0 job\">report 0</hc>", "took 0"), held.take(4).map { it.content })
        val blocks = Spaces.buildTranscriptBlocks(held)
        assertEquals(listOf<Any>("user:how far?", "assistant:two left"), shape(blocks).take(2))
        assertEquals(12, blocks.filterIsInstance<TranscriptBlock.AutoRun>().sumOf { it.count })
    }
}
