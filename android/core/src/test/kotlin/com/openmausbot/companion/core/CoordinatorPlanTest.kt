package com.openmausbot.companion.core

import com.openmausbot.companion.core.CoordinatorTaskState.DECIDE
import com.openmausbot.companion.core.CoordinatorTaskState.DOING
import com.openmausbot.companion.core.CoordinatorTaskState.DONE
import com.openmausbot.companion.core.CoordinatorTaskState.INSTALL
import com.openmausbot.companion.core.CoordinatorTaskState.QUEUED
import com.openmausbot.companion.core.CoordinatorTaskState.UNCLEAR
import kotlin.test.Test
import kotlin.test.assertEquals

/** The first four read the same lists as `src/lib/coordinator-plan.test.ts`. */
class CoordinatorPlanTest {
    @Test
    fun readsTheGoalAndEachTasksStateWordsAndTerminal() {
        val list = listOf(
            "# 把镜像搬到新空间", "- [等你定] 重启装新版 · 现在重启还是今晚？", "- [待安装] 工人消息收成一行 · 桌面 · t3ab", "- [正在做] 迁移镜像 · 正在拷贝 · 剩 2 TB · wsl/t3cd",
            "- [排队] 更新连接器 · 等迁移做完", "- [已完成] 清点空间 · 结论已给你", "", "## 决定", "- 旧镜像先留着", "- [待安装] 写错地方的任务",
        ).joinToString("\r\n")
        assertEquals(
            CoordinatorPlan(
                "把镜像搬到新空间",
                listOf(
                    CoordinatorTask("重启装新版", DECIDE, note = "现在重启还是今晚？"),
                    CoordinatorTask("工人消息收成一行", INSTALL, terminal = "t3ab", note = "桌面"),
                    CoordinatorTask("迁移镜像", DOING, terminal = "wsl/t3cd", note = "正在拷贝 · 剩 2 TB"),
                    CoordinatorTask("更新连接器", QUEUED, note = "等迁移做完"),
                    CoordinatorTask("清点空间", DONE, note = "结论已给你"),
                    CoordinatorTask("写错地方的任务", INSTALL),
                ),
            ),
            parseCoordinatorPlan(list),
        )
    }

    @Test
    fun neverTakesATaskWithoutOneOfTheStatesForInstalled() {
        assertEquals(
            listOf(
                CoordinatorTask("没写状态", UNCLEAR, terminal = "t3ab"), CoordinatorTask("[x] 旧写法", UNCLEAR, note = "已安装"), CoordinatorTask("[ ] 旧写法", UNCLEAR),
                CoordinatorTask("[快好了] 自创状态", UNCLEAR), CoordinatorTask("[已装好] 旧状态", UNCLEAR),
            ),
            parseCoordinatorPlan("- 没写状态 · t3ab\n- [x] 旧写法 · 已安装\n- [ ] 旧写法\n- [快好了] 自创状态\n- [已装好] 旧状态").tasks,
        )
    }

    @Test
    fun findsNothingInAnEmptyOrForeignFile() {
        assertEquals(CoordinatorPlan(), parseCoordinatorPlan("just text\n"))
        assertEquals(CoordinatorPlan(), parseCoordinatorPlan(""))
    }

    @Test
    fun readsWhatAQuestionSaysBelowItsLineAndItsChoices() {
        val list = listOf(
            "- [等你定] 三处要不要改？ · 推荐都改", "  评审提了三处：按钮太小、", "  颜色太浅、缺一张图。", "", "  - 都改（推荐）", "  - 只改按钮", "  - 只改按钮",
            "- [正在做] 迁移镜像 · t3cd", "  - 已拷 2 TB", "  - [排队] 更新连接器", "\t等迁移做完", "## 决定", "- 旧镜像先留着", "  没有别的理由",
        ).joinToString("\n")
        assertEquals(
            listOf(
                CoordinatorTask("三处要不要改？", DECIDE, note = "推荐都改", details = "评审提了三处：按钮太小、\n颜色太浅、缺一张图。", options = listOf("都改（推荐）", "只改按钮")),
                CoordinatorTask("迁移镜像", DOING, terminal = "t3cd", details = "已拷 2 TB"),
                CoordinatorTask("更新连接器", QUEUED, details = "等迁移做完"),
            ),
            parseCoordinatorPlan(list).tasks,
        )
    }

    @Test
    fun anAnswerStaysUntilItsQuestionLeavesTheListOrIsAskedAnew() {
        val which = CoordinatorTask("Which?", DECIDE, options = listOf("A", "B"))
        val name = CoordinatorTask("Name?", DECIDE)
        val answers = mapOf("Which?" to CoordinatorAnswer(which, sent = "A"), "Name?" to CoordinatorAnswer(name, draft = "Atl"))
        assertEquals(answers, settleAnswers(answers, listOf(which)))
        assertEquals(setOf("Name?"), settleAnswers(answers, listOf(which.copy(options = listOf("B", "C")), name)).keys)
        assertEquals(emptyMap(), settleAnswers(mapOf("Name?" to CoordinatorAnswer(name)), listOf(which)))
        assertEquals(listOf(name), CoordinatorPlan(tasks = listOf(which, name)).openQuestions(answers))
    }

    @Test
    fun rowsNameTheirWorkerAndPutWhatNeedsThePersonFirst() {
        fun terminal(name: String, attention: String, parent: String? = "lead") =
            ExternalAgent("w-$name", source = "herdr", machine = "wsl", program = "claude", title = "job $name", attention = attention, terminalId = "wsl/$name", space = "wsl/a", parent = parent)
        val lead = terminal("t0", "idle", parent = null).copy(id = "lead", coordinator = true)
        val agents = listOf(lead, terminal("t1", "working"), terminal("t2", "blocked"), terminal("t3", "working"), terminal("t4", "blocked"), terminal("t5", "idle"), terminal("t6", "working", parent = null))
        val plan = parseCoordinatorPlan("- [正在做] 一 · t1\n- [正在做] 二 · t2\n- [待安装] 三 · t1\n- [等你定] 四？\n- [等你定] 五？\n- [已完成] 六")
        val rows = coordinatorRows(lead, plan, mapOf("五？" to CoordinatorAnswer(plan.tasks[4], sent = "好")), agents, listOf(HerdrSpace(id = "wsl/a", machine = "wsl", name = "a")), UiLanguage.ZH)
        assertEquals(
            listOf("二" to "w-t2", "四？" to null, "job t4" to "w-t4", "三" to "w-t1", "一" to "w-t1", "job t3" to "w-t3"),
            rows.map { it.name to it.worker?.id },
        )
        assertEquals("3 项等你定 · 1 项待安装 · 2 项在做", coordinatorCounts(rows, UiLanguage.ZH))
        assertEquals(listOf(true, false), rows.filter { it.worker?.id == "w-t1" }.sortedBy { it.name }.map { it.live })
    }
}
