package com.openmausbot.companion.core

import com.openmausbot.companion.core.OverviewState.DECIDE
import com.openmausbot.companion.core.OverviewState.DOING
import com.openmausbot.companion.core.OverviewState.DONE
import com.openmausbot.companion.core.OverviewState.INSTALL
import com.openmausbot.companion.core.OverviewState.OTHER
import com.openmausbot.companion.core.OverviewState.QUEUED
import com.openmausbot.companion.core.OverviewState.REVIEW
import com.openmausbot.companion.core.OverviewState.STOPPED
import com.openmausbot.companion.core.OverviewState.UNCLEAR
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class CoordinatorPlanTest {
    private fun asks(name: String, state: OverviewState = DECIDE, options: List<String> = emptyList()) =
        OverviewRow("list:$name", name, state, asks = true, options = options)

    private fun worker(id: String, title: String) = ExternalAgent(id, source = "herdr", machine = "wsl", program = "claude", title = title)

    @Test
    fun readsAnOverviewAsTheComputerSendsIt() {
        val json = """
            {"goal":"搬镜像","decisions":["旧镜像先留着"],"writtenAt":"2026-12-27T08:05:00.000Z","later":1,"answered":[{"question":"改名？","text":"答“改名？”：改","read":true},{"question":"换图？","text":"答“换图？”：换"}],"topics":[{"name":"官网","doing":3,"stuck":1,"done":2},{"name":"","doing":4,"stuck":0,"done":0}],
              "archived":7,"putAway":"2026-12-27T08:06:00.000Z","leftover":{"goal":"旧的","decisions":[],"carriedOn":true,"rows":[{"key":"list:甲","name":"甲","state":"queued"},{"key":"list:乙","name":"乙","state":"done"}]},"rows":[
              {"key":"list:重启？","name":"重启？","state":"decide","asks":true,"note":"现在还是今晚","details":"要断一分钟","undelivered":true,"options":["现在","今晚"]},
              {"key":"lost:拷贝","name":"拷贝","state":"stopped","trouble":"restart","topic":"镜像","gone":["w7","w8"],"resumable":["w7"]},
              {"key":"worker:w1","name":"","state":"review","worker":"w1","helpers":2,"progress":"拷完了。"},
              {"key":"list:新","name":"新","state":"paused","trouble":"asleep","later":true}
            ]}
        """.trimIndent()
        assertEquals(
            CoordinatorOverview(
                goal = "搬镜像",
                rows = listOf(
                    OverviewRow("list:重启？", "重启？", DECIDE, asks = true, undelivered = true, note = "现在还是今晚", details = "要断一分钟", options = listOf("现在", "今晚")),
                    OverviewRow("lost:拷贝", "拷贝", STOPPED, trouble = OverviewTrouble.RESTART, topic = "镜像", gone = listOf("w7", "w8"), resumable = listOf("w7")),
                    OverviewRow("worker:w1", "", REVIEW, worker = "w1", helpers = 2, progress = "拷完了。"),
                    OverviewRow("list:新", "新", UNCLEAR, later = true),
                ),
                answered = listOf(OverviewAnswer("改名？", "答“改名？”：改", read = true), OverviewAnswer("换图？", "答“换图？”：换")),
                topics = listOf(OverviewTopic("官网", 3, 1, 2), OverviewTopic("", 4)),
                decisions = listOf("旧镜像先留着"),
                writtenAt = "2026-12-27T08:05:00.000Z",
                leftover = OverviewLeftover("旧的", listOf(OverviewRow("list:甲", "甲", QUEUED), OverviewRow("list:乙", "乙", DONE)), carriedOn = true),
                archived = 7,
                putAway = "2026-12-27T08:06:00.000Z",
            ),
            CompanionJson.decodeFromString<CoordinatorOverview>(json),
        )
        assertEquals(CoordinatorOverview(unread = true), CompanionJson.decodeFromString<CoordinatorOverview>("""{"goal":"","rows":[],"decisions":[],"unread":true}"""))
    }

    @Test
    fun anAnswerJustSentHidesItsQuestionUntilTheComputerHasSeenIt() {
        val which = asks("Which?", options = listOf("A", "B"))
        val name = asks("Name?")
        val later = asks("Later?")
        val overview = CoordinatorOverview(rows = listOf(which, name, later), writtenAt = "t1")
        val answers = mapOf(
            "Which?" to CoordinatorAnswer(which.question(), sent = "A", arrived = 20),
            "Name?" to CoordinatorAnswer(name.question(), draft = "Atl"),
            "Later?" to CoordinatorAnswer(later.question(), sent = "ok"),
            "Gone?" to CoordinatorAnswer(CoordinatorQuestion("Gone?", note = "as asked", details = "why", options = listOf("X")), draft = "hm"),
        )
        val rows = coordinatorRows(overview, answers, emptyList(), UiLanguage.ZH)
        assertEquals(listOf("Gone?" to DECIDE, "Name?" to DECIDE), rows.map { it.task.name to it.task.state })
        assertEquals(listOf("总协调者已经不问这个了" to "why", null to null), rows.map { it.task.note to it.task.details })
        assertEquals(listOf(answers.getValue("Gone?").task, name.question()), rows.map { it.question })
        assertEquals(listOf("hm", "Atl"), rows.map { it.answer?.draft })
        assertEquals("The coordinator no longer asks this", coordinatorRows(overview, answers, emptyList(), UiLanguage.EN).first().task.note)
        assertEquals(listOf(name), overview.openQuestions(answers))
        assertEquals(listOf(which, name, later), overview.openQuestions(emptyMap()))

        assertEquals(answers, settleAnswers(answers, overview, 10))
        assertEquals(answers, settleAnswers(answers, overview.copy(writtenAt = "t2"), 10), "the coordinator wrote its notes again, and the computer has not told what became of the answer")
        assertEquals(setOf("Name?", "Later?", "Gone?"), settleAnswers(answers, overview, 30).keys, "the computer had the answer and asks all the same; the other is still on its way")
        assertEquals(setOf("Which?", "Name?", "Gone?"), settleAnswers(answers, overview.copy(rows = listOf(which)), 10).keys, "words still being written stay")
        assertEquals(setOf("Which?", "Gone?"), settleAnswers(answers, overview.copy(rows = listOf(which), answered = listOf(OverviewAnswer("Name?"))), 10).keys, "answered on another device meanwhile")
        assertEquals(emptyMap(), settleAnswers(mapOf("Name?" to CoordinatorAnswer(name.question())), overview.copy(rows = listOf(which)), 10))
        assertEquals(setOf("Name?"), settleAnswers(mapOf("Name?" to CoordinatorAnswer(name.question())), overview, 10).keys)
    }

    @Test
    fun rowsCarryTheOpenTerminalOnThemAndAreCountedByWhatTheyAre() {
        val overview = CoordinatorOverview(
            rows = listOf(
                OverviewRow("worker:w2", "", DECIDE, worker = "w2"),
                OverviewRow("lost:一", "一", STOPPED, trouble = OverviewTrouble.RESTART),
                OverviewRow("list:二", "二", STOPPED, trouble = OverviewTrouble.NOBODY),
                OverviewRow("worker:w1", "三", DOING, worker = "w1"),
                OverviewRow("worker:w9", "四", REVIEW, worker = "w9"),
                OverviewRow("list:五", "五", INSTALL),
                OverviewRow("list:六", "六", UNCLEAR),
                OverviewRow("list:八", "八", QUEUED),
                OverviewRow("list:十", "十", DONE),
                OverviewRow("worker:w3", "", OTHER, worker = "w3"),
            ),
        )
        val rows = coordinatorRows(overview, emptyMap(), listOf(worker("w1", "job 1"), worker("w2", "job 2"), worker("w3", "job 3")), UiLanguage.ZH)
        assertEquals(
            listOf("job 2" to "w2", "一" to null, "二" to null, "三" to "w1", "四" to null, "五" to null, "六" to null, "八" to null, "十" to null, "job 3" to "w3"),
            rows.map { it.task.name to it.worker?.id },
        )
        assertEquals("1 项等你定 · 2 项停了 · 1 项在做 · 1 项待安装 · 1 项状态不明", coordinatorCounts(rows, overview, UiLanguage.ZH))
        assertEquals("1 needs you · 2 stopped · 1 in progress · 1 to install · 1 unclear", coordinatorCounts(rows, overview, UiLanguage.EN))
        assertEquals("", coordinatorCounts(rows.filter { it.task.state in setOf(QUEUED, DONE, OTHER) }, overview, UiLanguage.ZH))
    }

    @Test
    fun whatAnEarlierCoordinatorLeftWaitsForNobody() {
        val old = listOf(asks("Which?"), OverviewRow("lost:w1", "一", STOPPED, trouble = OverviewTrouble.RESTART), OverviewRow("list:二", "二", DONE))
        val overview = CoordinatorOverview(leftover = OverviewLeftover(rows = old))
        assertEquals(emptyList(), overview.openQuestions(emptyMap()))
        val draft = mapOf("Which?" to CoordinatorAnswer(old.first().question(), draft = "hm"))
        assertEquals(emptyList(), coordinatorRows(overview, draft, emptyList(), UiLanguage.ZH), "a question begun on an old list does not come back as one that waits")
        assertEquals("上次留下 2 件没做完", coordinatorCounts(emptyList(), overview, UiLanguage.ZH))
    }

    @Test
    fun aRowSaysInOneLineWhatStandsInItsWay() {
        fun line(row: OverviewRow, lang: UiLanguage = UiLanguage.ZH) = coordinatorLine(row, lang)
        val doing = OverviewRow("k", "n", DOING, progress = "正在拷第二块盘。")
        assertEquals("正在拷第二块盘。 · 另开了 2 个终端".split(" · ").reversed().joinToString(" · "), line(doing.copy(helpers = 2)))
        assertNull(line(doing.copy(progress = null)))
        assertEquals(
            listOf("出错停了", "重启时断掉的", "AI 出错退出了", "停了，没有记录原因", "没人在做：终端里没有 AI 在跑", "还没有人在做"),
            OverviewTrouble.entries.map { line(OverviewRow("k", "n", STOPPED, trouble = it)) },
        )
        assertEquals("工人在等你处理", line(OverviewRow("k", "n", DECIDE, worker = "w", progress = "要不要删？")))
        assertEquals("今晚还是现在", line(asks("n").copy(note = "今晚还是现在")))
        assertEquals("桌面", line(OverviewRow("k", "n", INSTALL, note = "桌面")))
    }

    @Test
    fun theLineUnderTheGroupsSaysWhenTheCoordinatorLastNoted() {
        val shanghai = ZoneId.of("Asia/Shanghai")
        val overview = CoordinatorOverview(writtenAt = "2026-12-27T08:05:00.000Z")
        assertEquals("正在做是实时的；其余由总协调者记，上次更新 16:05", coordinatorFootnote(overview, UiLanguage.ZH, shanghai))
        assertEquals("In progress is live; the rest is what the coordinator noted, last at 08:05", coordinatorFootnote(overview, UiLanguage.EN, ZoneId.of("UTC")))
        assertEquals("读不到总协调者记的任务，这里只有正在做的", coordinatorFootnote(overview.copy(unread = true), UiLanguage.ZH, shanghai))
        assertEquals("The coordinator's notes could not be read; only what is in progress is shown", coordinatorFootnote(CoordinatorOverview(unread = true), UiLanguage.EN, shanghai))
        assertNull(coordinatorFootnote(CoordinatorOverview(), UiLanguage.ZH, shanghai))
    }

    @Test
    fun answersKeptByAnOlderAppAreLetGoWithoutAFuss() {
        val old = """{"task":{"name":"Which?","state":"DECIDE","terminal":"t3","options":["A"]},"sent":"A"}"""
        assertEquals(CoordinatorAnswer(CoordinatorQuestion("Which?", options = listOf("A")), sent = "A"), CompanionJson.decodeFromString<CoordinatorAnswer>(old))
        assertEquals(emptyMap(), settleAnswers(mapOf("Which?" to CompanionJson.decodeFromString<CoordinatorAnswer>(old).landed()), CoordinatorOverview(rows = listOf(asks("Which?")), writtenAt = "t1"), 10))
    }
}
