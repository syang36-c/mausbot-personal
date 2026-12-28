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
import kotlin.test.Test
import kotlin.test.assertEquals

class CoordinatorPlanTest {
    private fun asks(name: String, state: OverviewState = DECIDE, options: List<String> = emptyList()) =
        OverviewRow("list:$name", name, state, asks = true, options = options)

    private fun worker(id: String, title: String) = ExternalAgent(id, source = "herdr", machine = "wsl", program = "claude", title = title)

    @Test
    fun readsAnOverviewAsTheComputerSendsIt() {
        val json = """
            {"goal":"搬镜像","decisions":["旧镜像先留着"],"writtenAt":"2026-12-27T08:05:00.000Z","later":1,"answered":[{"question":"改名？","text":"答“改名？”：改","read":true},{"question":"换图？","text":"答“换图？”：换"}],"topics":[{"name":"官网","doing":3,"stuck":1,"done":2}],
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
    fun readsTheJobsOfASpaceThatHasThem() {
        val json = """
            {"goal":"","decisions":[],"rows":[{"key":"item:W1","name":"价格页","state":"stopped","trouble":"held","note":"要动 docs/","step":"review","item":"W1"}],"items":[
              {"id":"W1","title":"价格页","kind":"ui","state":"stopped","goal":"g","dirs":[],"writer":"claude","round":1,"cap":3,"steps":["ask","do","review","install","done"],
               "asked":{"answers":[{"question":"要全部列？","answer":"要"}]},"runs":[{"n":1,"role":"write","engine":"claude","state":"reported","at":1}],
               "report":{"summary":"做好了","checks":["x"],"decided":["左右滑"],"shots":["/s/1.png"],"at":2},"reviews":[{"verdict":"fail","findings":"看不全","round":1,"engine":"agy","at":3},{"verdict":"pass","findings":"","round":2,"engine":"agy","at":4}],
               "log":[{"at":1790000000000,"what":"back","engine":"agy","note":"看不全"},{"at":5,"what":"teleported"}]},
              {"id":"W2","steps":["do","install","done"],"asked":{"why":"只改字"}}]}
        """.trimIndent()
        val overview = CompanionJson.decodeFromString<CoordinatorOverview>(json)
        assertEquals(OverviewRow("item:W1", "价格页", STOPPED, OverviewTrouble.HELD, OverviewStep.REVIEW, "W1", note = "要动 docs/"), overview.rows.single())
        val (first, second) = overview.items
        assertEquals(OverviewStep.entries, first.steps)
        assertEquals(1, first.timesBack)
        assertEquals(FlowReport("做好了", listOf("左右滑"), listOf("/s/1.png")), first.report)
        assertEquals(listOf(FlowAnswer("要全部列？", "要")), first.asked?.answers)
        assertEquals(listOf(FlowEvent(1790000000000, FlowWhat.BACK, "agy", "看不全"), FlowEvent(5)), first.log)
        assertEquals(FlowAsked(), second.asked)
        assertEquals(listOf(OverviewStep.DO, OverviewStep.INSTALL, OverviewStep.DONE), second.steps)
    }

    @Test
    fun whatStoppedSaysWhy() {
        assertEquals(
            listOf("出错停了", "重启时断掉的", "AI 出错退出了", "停了，没有记录原因", "没人在做：终端里没有 AI 在跑", "还没有人在做", "停下来了，总协调者在处理"),
            OverviewTrouble.entries.map { whyStopped(OverviewRow("k", "n", STOPPED, trouble = it), UiLanguage.ZH) },
        )
        assertEquals("要动 docs/", whyStopped(OverviewRow("k", "n", STOPPED, trouble = OverviewTrouble.HELD, note = "要动 docs/"), UiLanguage.ZH))
        assertEquals("重启时断掉的", whyStopped(OverviewRow("k", "n", STOPPED, trouble = OverviewTrouble.RESTART, note = "桌面"), UiLanguage.ZH))
    }

    @Test
    fun oneSentenceSaysWhetherThePersonIsNeeded() {
        fun says(vararg states: OverviewState, overview: CoordinatorOverview = CoordinatorOverview(rows = states.map { OverviewRow("k", "n", it) })) =
            coordinatorVerdict(states.map { CoordinatorRow(OverviewRow("k", "n", it)) }, overview, UiLanguage.ZH)
        assertEquals("2 件要你定", says(DECIDE, DECIDE, DOING))
        assertEquals("1 件要你定，1 件卡住了", says(DECIDE, STOPPED))
        assertEquals("没有要你答的，1 件卡住了", says(STOPPED, DONE))
        assertEquals("现在没有要你管的", says(DOING))
        assertEquals("还没有任务", says())
        assertEquals("现在没有要你管的", says(overview = CoordinatorOverview(answered = listOf(OverviewAnswer("改名？")))), "the last question was answered a moment ago")
    }

    @Test
    fun whatCouldNotBeReadIsSaid() {
        assertEquals(listOf("读不到总协调者记的任务，这里只有正在做的", "读不到活的记录，这里只有清单和终端"), coordinatorUnread(CoordinatorOverview(unread = true, itemsUnread = true), UiLanguage.ZH))
        assertEquals(emptyList(), coordinatorUnread(CoordinatorOverview(), UiLanguage.ZH))
    }

    @Test
    fun theMarkOfARecommendedChoiceIsNotPartOfItsLabel() {
        assertEquals(CoordinatorChoice("要（推荐）", "要", true), coordinatorChoice("要（推荐）"))
        assertEquals(CoordinatorChoice("Yes (Recommended)", "Yes", true), coordinatorChoice("Yes (Recommended)"))
        assertEquals(CoordinatorChoice("（推荐）的那个", "（推荐）的那个", false), coordinatorChoice("（推荐）的那个"))
    }

    @Test
    fun answersKeptByAnOlderAppAreLetGoWithoutAFuss() {
        val old = """{"task":{"name":"Which?","state":"DECIDE","terminal":"t3","options":["A"]},"sent":"A"}"""
        assertEquals(CoordinatorAnswer(CoordinatorQuestion("Which?", options = listOf("A")), sent = "A"), CompanionJson.decodeFromString<CoordinatorAnswer>(old))
        assertEquals(emptyMap(), settleAnswers(mapOf("Which?" to CompanionJson.decodeFromString<CoordinatorAnswer>(old).landed()), CoordinatorOverview(rows = listOf(asks("Which?")), writtenAt = "t1"), 10))
    }
}
