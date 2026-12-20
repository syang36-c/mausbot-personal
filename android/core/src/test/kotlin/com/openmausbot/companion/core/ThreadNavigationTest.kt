package com.openmausbot.companion.core

import kotlinx.serialization.decodeFromString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ThreadNavigationTest {
    private val bot = Bot(
        "scout", "current", "Scout", "Researcher", "", true, "blue", false,
        ModelSelection("default", "default"), 1.0,
    )
    private fun task(id: String, title: String = id, folder: String? = null) =
        BotTask(id, title, 1.0, projectId = folder)
    private val closer = ThreadCloser("helper", "Helper", 4.0)

    @Test
    fun savedFolderOrderKeepsDuplicatesOutAndTheMainThreadLeavesAnEmptyFolder() {
        val folders = listOf(
            BotProject("second", "Second", "📚"), BotProject("first", "First"),
            BotProject("second", "Duplicate"), BotProject("empty", "Empty"),
        )
        val groups = bot.copy(
            projects = folders,
            tasks = listOf(task("first-thread", folder = "first"), task("s2", folder = "second"),
                task("missing", folder = "gone"), task("unfiled"), task("s1", folder = "second")),
        ).threadGroups()

        // first-thread is the canonical main, so it leads and its folder is omitted.
        // Empty folders stay omitted. A duplicate folder id does not add a second group.
        assertEquals(listOf("main", "project:second", "unfiled"), groups.map { it.id })
        assertEquals(listOf("first-thread"), groups[0].tasks.map { it.threadId })
        assertEquals(listOf("s2", "s1"), groups[1].tasks.map { it.threadId })
        assertEquals("📚", groups[1].project?.emoji)
        assertEquals(listOf("missing", "unfiled"), groups[2].tasks.map { it.threadId })
    }

    @Test
    fun theCompactCardListsMainThenPinnedThenTheSelectedThreadAndSkipsSnoozedOnes() {
        val tasks = listOf(
            BotTask("main", "Main", 1.0),
            BotTask("older-pinned", "Pinned", 2.0, pinned = true),
            BotTask("selected", "Selected", 5.0),
            BotTask("snoozed-newer", "Snoozed", 9.0, snoozedUntil = 0.0),
            BotTask("quiet", "Quiet", 4.0),
        )
        val card = bot.copy(threadId = "selected", mainThreadId = "main", tasks = tasks)

        assertEquals(listOf("main", "older-pinned", "selected"), card.compactThreads().map { it.threadId })
        assertEquals("main", card.sidebarMainThreadId())
    }

    @Test
    fun searchMatchesFolderNamesOrTrimmedThreadTitlesAndIncludesClosedThreads() {
        val grouped = bot.copy(
            projects = listOf(BotProject("research", "Research")),
            tasks = listOf(task("a", " Reading ", "research"),
                task("b", "Finished", "research").copy(closedBy = closer), task("blank", "  \n")),
        )
        assertEquals(listOf("a", "b"), grouped.threadGroups("  RESEARCH ").single().tasks.map { it.threadId })
        assertEquals(listOf("a"), grouped.threadGroups("reading").single().tasks.map { it.threadId })
        assertEquals(listOf("b"), grouped.threadGroups("finished").single().tasks.map { it.threadId })
        assertEquals("Untitled thread", grouped.threadGroups("untitled").single().tasks.single().displayTitle)
        assertTrue(grouped.threadGroups("nothing").isEmpty())
    }

    @Test
    fun closedThreadsStayHiddenUnlessTheyNeedAttentionOrAreTheMainOrOpenThread() {
        val closed = listOf("quiet", "current", "unread", "busy", "waiting", "queued").map {
            task(it).copy(closedBy = closer, unread = it == "unread", busy = it == "busy",
                activity = when (it) { "waiting" -> "waiting-on-you"; "queued" -> "queued"; else -> "idle" })
        }
        // home is the saved main, so the quiet closed thread is not promoted to main
        // and stays hidden. current stays because it is the open thread.
        val grouped = bot.copy(
            mainThreadId = "home",
            tasks = closed + task("home") + task("run").copy(routineRunId = "internal"),
        )
        // Main leads. Equal stamps keep stored order after that. orderedThreads is not used by a screen.
        val listed = grouped.threadGroups().single().tasks
        assertEquals(listOf("home", "current", "unread", "busy", "waiting", "queued"), listed.map { it.threadId })
        assertEquals(listOf("waiting", "busy", "queued", "unread", "current", "home"),
            orderedThreads(listed, grouped.threadId).map { it.threadId })
        assertEquals(listOf("quiet", "current", "unread", "busy", "waiting", "queued", "home"),
            grouped.threadGroups(includingClosed = true).single().tasks.map { it.threadId })
        assertTrue(grouped.threadGroups("run").isEmpty())
        assertEquals("run", grouped.forTask("run")?.threadId)
    }

    @Test
    fun snoozedThreadsFoldAwayUnlessTheyAreTheMainThreadOrNeedThePerson() {
        val snoozed = listOf("asleep", "timed", "expired", "unread", "working").map {
            task(it).copy(
                snoozedUntil = when (it) { "timed" -> 900.0; "expired" -> 100.0; else -> 0.0 },
                unread = it == "unread",
                activity = if (it == "working") "working" else "idle",
            )
        }
        // current is the saved main, so the oldest snoozed thread is not promoted
        // into the list. The open thread is that main thread, and it leads.
        val grouped = bot.copy(
            mainThreadId = "current",
            tasks = snoozed + task("current").copy(snoozedUntil = 0.0),
        )
        // the sentinel and a live clock both fold; a timestamp already past stays.
        // Main leads. Equal stamps keep stored order after that.
        assertEquals(listOf("current", "expired", "unread", "working"),
            grouped.threadGroups(now = 500L).single().tasks.map { it.threadId })
        assertEquals(6, grouped.threadGroups(includingClosed = true, now = 500L).single().tasks.size)
        val pinned = grouped.copy(tasks = grouped.tasks!!.map {
            when (it.threadId) {
                "asleep" -> it.copy(pinned = true)
                "unread" -> it.copy(updatedAt = 100.0)
                else -> it
            }
        })
        assertEquals(listOf("current", "asleep", "unread", "expired", "working"),
            pinned.threadGroups(now = 500L).single().tasks.map { it.threadId })
    }

    @Test
    fun theNextWakeTickIgnoresSentinelsAndExpiredSnoozes() {
        val tasks = listOf(
            task("asleep").copy(snoozedUntil = 0.0),
            task("past").copy(snoozedUntil = 100.0),
            task("soon").copy(snoozedUntil = 900.0),
            task("later").copy(snoozedUntil = 1200.0),
        )
        assertEquals(900L, nextSnoozeExpiry(tasks, now = 500L))
        assertNull(nextSnoozeExpiry(listOf(tasks[0], tasks[1]), now = 500L))
    }

    @Test
    fun waitingOnATeammateIsAWaitNotWorkAndKeepsTheThreadVisible() {
        val wait = task("dispatch").copy(busy = false, activity = "idle", waitingOnTeammate = true)
        assertTrue(wait.isWaitingOnTeammate)
        assertFalse(wait.isWorking)
        assertTrue(wait.demandsAttention())

        // The live #1228 wire paints busy+working+waitingOnTeammate together
        // during a coordination wait: the flag outranks the painted work.
        val painted = wait.copy(busy = true, activity = "working")
        assertTrue(painted.isWorking)
        assertTrue(painted.isWaitingOnTeammate)

        // Composed with main: waiting and running ride along exactly as on
        // main and iOS, and the teammate flag is additive on top.
        assertTrue(wait.copy(activity = "running", busy = false, waitingOnTeammate = null).demandsAttention())
        assertTrue(wait.copy(activity = "waiting", busy = false, waitingOnTeammate = null).demandsAttention())

        // The wire flag decodes, and a legacy bot-level wait reaches its
        // single synthesized thread.
        val decoded = CompanionJson.decodeFromString<BotTask>(
            """{"threadId":"dispatch","title":"Dispatch","createdAt":0,"waitingOnTeammate":true}"""
        )
        assertTrue(decoded.waitingOnTeammate == true)
        val legacy = bot.copy(busy = false, activity = "idle", waitingOnTeammate = true)
        val thread = legacy.threadGroups().single().tasks.single()
        assertEquals("current", thread.threadId)
        assertTrue(thread.isWaitingOnTeammate)
    }

    @Test
    fun mainLeadsThenPinsThenNewerUpdatesAboveOlderWaitingThreads() {
        val threads = listOf(
            task("stale").copy(updatedAt = 10.0, activity = "waiting-on-you"),
            task("pinned-old").copy(pinned = true, updatedAt = 5.0),
            task("fresh").copy(updatedAt = 30.0),
            task("pinned-new").copy(pinned = true, updatedAt = 20.0),
        )
        // stale is the canonical main, so it leads even though a pin and a
        // newer update would otherwise sort ahead of it.
        assertEquals(
            listOf("stale", "pinned-new", "pinned-old", "fresh"),
            bot.copy(tasks = threads).threadGroups().single().tasks.map { it.threadId },
        )
    }

    @Test
    fun listKeepsStoredOrderWhileAttentionHelperStillRanks() {
        val threads = listOf(
            task("old-1"), task("unread").copy(unread = true), task("old-2"),
            task("queued").copy(activity = "queued"), task("working").copy(busy = true),
            task("waiting").copy(activity = "waiting-on-you"), task("idle"),
        )
        val grouped = bot.copy(tasks = threads)

        assertEquals(
            listOf("old-1", "unread", "old-2", "queued", "working", "waiting", "idle"),
            grouped.threadGroups().single().tasks.map { it.threadId },
        )
        assertEquals(
            listOf("waiting", "working", "queued", "unread", "old-1", "old-2", "idle"),
            orderedThreads(threads, grouped.threadId).map { it.threadId },
        )
    }

    @Test
    fun equalStampsKeepStoredOrderAndSearchKeepsThatOrder() {
        val threads = listOf(
            task("idle-b"), task("busy").copy(busy = true), task("idle-a"),
            task("current"), task("in-folder", folder = "plans"),
        )
        val grouped = bot.copy(
            projects = listOf(BotProject("plans", "Plans")),
            tasks = threads,
        )

        // idle-b is the canonical main, so it leads, ahead of the folder.
        assertEquals(listOf("main", "project:plans", "unfiled"), grouped.threadGroups().map { it.id })
        assertEquals(listOf("idle-b"), grouped.threadGroups().first { it.id == "main" }.tasks.map { it.threadId })
        assertEquals(
            listOf("busy", "idle-a", "current"),
            grouped.threadGroups().single { it.id == "unfiled" }.tasks.map { it.threadId },
        )
        assertEquals(
            listOf("idle-b", "idle-a"),
            grouped.threadGroups("idle").single().tasks.map { it.threadId },
        )
    }

    @Test
    fun archivedThreadsLeaveTheMainListUnlessTheyAreCurrentEvenWhenTheyNeedAttention() {
        val archived = listOf("quiet", "current", "unread", "busy", "waiting", "open").map {
            task(it).copy(
                archivedAt = if (it == "open") null else 0.0,
                unread = it == "unread", busy = it == "busy",
                activity = if (it == "waiting") "waiting-on-you" else "idle",
            )
        }
        val grouped = bot.copy(tasks = archived)
        // Attention no longer keeps an archived thread in the main list.
        // open is the canonical main. current stays because it is the open thread.
        assertEquals(listOf("open", "current"), shownThreads(grouped))
        assertEquals(listOf("quiet", "unread", "busy", "waiting"), tasksIn(grouped, "archived"))
        assertEquals(6, grouped.threadGroups(includingClosed = true).single().tasks.size)
        assertEquals(listOf("quiet"), grouped.threadGroups("quiet").single().tasks.map { it.threadId })
    }

    @Test
    fun aHeldSendKeepsAClosedRowInTheList() {
        // A queued send is client state, so the closed row stays in the list
        // in stored order. The wire's own "queued" activity does the same.
        val closed = task("held").copy(closedBy = closer)
        // open is the saved main, so the closed row is not promoted just by being older.
        val grouped = bot.copy(mainThreadId = "open", tasks = listOf(closed, task("open")))
        assertEquals(listOf("open"), grouped.threadGroups().single().tasks.map { it.threadId })
        assertEquals(
            listOf("open", "held"),
            grouped.threadGroups(queuedThreadIds = setOf("held")).single().tasks.map { it.threadId },
        )
        // the wire value still surfaces a row; the client flag covers the rest
        assertTrue(task("dead").copy(activity = "queued").demandsAttention())
        assertTrue(task("held").demandsAttention(queued = true))
    }

    @Test
    fun missingTaskMetadataHasALegacyConversationButAnExplicitEmptyListDoesNot() {
        val legacy = bot.copy(unread = true, busy = true)
        val thread = legacy.threadGroups().single().tasks.single()
        assertEquals("current", thread.threadId)
        assertEquals("Untitled thread", thread.displayTitle)
        assertTrue(thread.demandsAttention())
        assertTrue(bot.copy(tasks = emptyList()).threadGroups().isEmpty())
        assertTrue(bot.copy(tasks = listOf(task("run").copy(routineRunId = "internal"))).threadGroups().isEmpty())
    }

    @Test
    fun delegationOpenedThreadsStayAddressableButOutOfPickers() {
        val delegation = task("handoff").copy(
            title = "Scout ←→ Helper",
            busy = true,
            activity = "working",
            openedBy = ThreadOpener("scout", "Scout", "d1", 2.0),
        )
        val grouped = bot.copy(tasks = listOf(task("mine"), delegation))
        assertTrue(delegation.isDelegationRun)
        assertFalse(task("mine").isDelegationRun)
        // Pickers (thread sheet, tab strip, updates, search) skip it …
        assertEquals(listOf("mine"), grouped.visibleTasks.map { it.threadId })
        assertEquals(listOf("mine"), grouped.threadGroups().single().tasks.map { it.threadId })
        assertTrue(grouped.threadGroups("scout").isEmpty())
        // … but opening it directly still resolves, and its wait still shows
        // as a wait on the owning thread rather than as work here.
        assertEquals("handoff", grouped.forTask("handoff")?.threadId)
    }

    @Test
    fun projectsDecodeWithoutChangingOlderPayloads() {
        val projects = CompanionJson.decodeFromString<BotProject>("""{"id":"p","name":"Plans"}""")
        assertNull(projects.emoji)
        assertEquals("p", projects.id)
        assertNull(bot.projects)
    }

    @Test
    fun summariesKeepSiblingIdentityRuntimeUnreadAndBranchPreviewsSeparate() {
        val left = task("a", "Alpha").copy(unread = true, busy = true, activity = "waiting-on-you")
        val right = task("b", "Beta").copy(unread = false, busy = false, activity = "idle")
        val root = Message("root", Message.Role.USER, Message.Kind.TEXT, 1.0, text = "Question")
        val chosen = Message("chosen", Message.Role.BOT, Message.Kind.TEXT, 2.0, text = "Chosen", parentId = "root")
        val alternate = chosen.copy(id = "alternate", at = 3.0, text = "Other branch")
        val state = CompanionState(
            bots = listOf(bot.copy(threadId = "b", tasks = listOf(left, right), unread = true, busy = true)),
            messages = mapOf("a" to listOf(root, chosen, alternate), "b" to emptyList()),
            activeLeafIds = mapOf("a" to "chosen"),
        )
        val a = requireNotNull(state.chatSummary(ChatTarget.Bot("scout", "a")))
        val b = requireNotNull(state.chatSummary(ChatTarget.Bot("scout", "b")))
        assertNotEquals(a.conversationId, b.conversationId)
        assertEquals("bot:scout:a", a.conversationId)
        assertEquals("Alpha", a.chat.threadTitle)
        assertTrue(a.chat.busy)
        assertTrue(a.chat.unread)
        assertFalse(b.chat.busy)
        assertFalse(b.chat.unread)
        assertEquals("Chosen", a.preview)
        assertEquals(2.0, a.lastActivity)
        assertEquals("chosen", state.botForThread("a")?.activeLeafId)
        assertEquals("b", state.bot("scout")?.threadId)
    }

    @Test
    fun localizedTitleTranslatesMainThreadInChinese() {
        assertEquals("主对话", task("m", "Main").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("主对话", task("m", "main").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("主对话", task("m", " MAIN ").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("Main", task("m", "Main").localizedTitle(lang = UiLanguage.EN))
        assertEquals("main", task("m", "main").localizedTitle(lang = UiLanguage.EN))
        assertEquals("Alpha", task("a", "Alpha").localizedTitle(lang = UiLanguage.ZH))
    }

    @Test
    fun localizedTitleTranslatesNewAndUntitledThreadsInChinese() {
        assertEquals("新建对话", task("n", "New thread").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("新建对话", task("n", "New Thread").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("New thread", task("n", "New thread").localizedTitle(lang = UiLanguage.EN))
        assertEquals("New Thread", task("n", "New Thread").localizedTitle(lang = UiLanguage.EN))
        assertEquals("未命名对话", task("u", "Untitled thread").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("未命名对话", task("u", "Untitled").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("Untitled thread", task("u", "Untitled thread").localizedTitle(lang = UiLanguage.EN))
        assertEquals("Untitled", task("u", "Untitled").localizedTitle(lang = UiLanguage.EN))
    }

    @Test
    fun localizedTitleTranslatesMainNewAndUntitledThreadsInChinese() {
        assertEquals("主对话", task("m", "Main").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("新建对话", task("n", "New thread").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("未命名对话", task("u", "Untitled").localizedTitle(lang = UiLanguage.ZH))
        assertEquals("Alpha", task("a", "Alpha").localizedTitle(lang = UiLanguage.ZH))
    }

    @Test
    fun canonicalMainThreadIdPrefersTheSavedMainAndIgnoresTheOpenThread() {
        val source = bot.copy(
            threadId = "main",
            mainThreadId = "main",
            tasks = listOf(
                task("selected").copy(createdAt = 3.0),
                task("main").copy(createdAt = 2.0),
                task("older").copy(createdAt = 1.0),
            ),
        )
        val viewing = requireNotNull(source.forTask("selected"))
        assertEquals("selected", viewing.threadId)
        assertEquals("main", viewing.mainThreadId)
        assertEquals("main", viewing.canonicalMainThreadId())
        assertNotEquals(viewing.threadId, viewing.canonicalMainThreadId())
    }

    @Test
    fun canonicalMainThreadIdFallsBackWhenTheSavedMainIsArchived() {
        val source = bot.copy(
            threadId = "opened",
            mainThreadId = "gone",
            tasks = listOf(
                task("gone").copy(createdAt = 1.0, archivedAt = 9.0),
                task("run").copy(createdAt = 0.5, routineRunId = "internal"),
                task("by-bot").copy(createdAt = 2.0, openedBy = ThreadOpener("helper", "Helper")),
                task("newer").copy(createdAt = 4.0),
                task("oldest").copy(createdAt = 3.0),
            ),
        )
        assertEquals("oldest", source.canonicalMainThreadId())
        val viewing = requireNotNull(source.forTask("by-bot"))
        assertEquals("by-bot", viewing.threadId)
        assertEquals("gone", viewing.mainThreadId)
        assertEquals("oldest", viewing.canonicalMainThreadId())
    }

    @Test
    fun canonicalMainThreadIdDoesNotTreatTheSelectedThreadAsMain() {
        val source = bot.copy(
            threadId = "selected",
            tasks = listOf(
                task("older").copy(createdAt = 1.0),
                task("selected").copy(createdAt = 5.0),
            ),
        )
        assertNull(source.mainThreadId)
        assertEquals("older", source.canonicalMainThreadId())
        val viewing = requireNotNull(source.forTask("selected"))
        assertEquals("selected", viewing.threadId)
        assertNull(viewing.mainThreadId)
        assertEquals("older", viewing.canonicalMainThreadId())
    }

    @Test
    fun unreadBadgeCountsVisibleConversationsWithLegacyAggregateFallback() {
        val modern = bot.copy(unread = true, tasks = listOf(task("a").copy(unread = true),
            task("b").copy(unread = true), task("run").copy(unread = true, routineRunId = "internal")))
        assertEquals(2, CompanionState(bots = listOf(modern)).unreadCount)
        assertEquals(0, CompanionState(bots = listOf(modern.copy(hidden = true))).unreadCount)
        assertEquals(1, CompanionState(bots = listOf(bot.copy(unread = true))).unreadCount)
        assertEquals(1, CompanionState(bots = listOf(bot.copy(unread = true, tasks = listOf(task("a"))))).unreadCount)
        assertEquals(0, CompanionState(bots = listOf(bot.copy(unread = true, tasks = emptyList()))).unreadCount)
    }

    /**
     * Desktop initial sidebar (`Ri` with the ungrouped cap from `ac`): pins and
     * the main thread do not consume the slot. Eight ungrouped threads, one of
     * them main, leave a cap of 6, so the oldest idle thread past that cap is
     * hidden. The open thread is kept even when it sits outside those 6.
     */
    @Test
    fun ungroupedCapIsSixAndTheOpenThreadStaysPastIt() {
        val tasks = (1..8).map { index ->
            task("t$index").copy(createdAt = index.toDouble(), updatedAt = index.toDouble())
        }
        val capped = bot.copy(threadId = "t8", mainThreadId = "t1", tasks = tasks)
        assertEquals(
            listOf("t1", "t8", "t7", "t6", "t5", "t4", "t3"),
            shownThreads(capped),
        )

        val openPastCap = bot.copy(threadId = "t2", mainThreadId = "t1", tasks = tasks)
        assertEquals(
            listOf("t1", "t8", "t7", "t6", "t5", "t4", "t3", "t2"),
            shownThreads(openPastCap),
        )
    }

    @Test
    fun ungroupedCapIsTenWhenMoreThanTenThreadsAreUngrouped() {
        val tasks = (1..12).map { index ->
            task("t$index").copy(createdAt = index.toDouble(), updatedAt = index.toDouble())
        }
        val capped = bot.copy(threadId = "t12", mainThreadId = "t1", tasks = tasks)
        assertEquals(
            listOf("t1") + (12 downTo 3).map { "t$it" },
            shownThreads(capped),
        )
    }

    @Test
    fun pinsDoNotConsumeTheUngroupedCap() {
        val pins = listOf(
            task("p1").copy(pinned = true, updatedAt = 1.0),
            task("p2").copy(pinned = true, updatedAt = 2.0),
        )
        val idle = (1..7).map { index ->
            task("t$index").copy(createdAt = index.toDouble(), updatedAt = index.toDouble())
        }
        val main = task("main").copy(createdAt = 0.0, updatedAt = 0.0)
        // 10 ungrouped threads is not more than 10, so the cap stays 6.
        // Pins and main stay, and only the six newest ordinary threads join them.
        val grouped = bot.copy(
            threadId = "t7",
            mainThreadId = "main",
            tasks = pins + idle + main,
        )
        assertEquals(
            listOf("main", "p2", "p1", "t7", "t6", "t5", "t4", "t3", "t2"),
            shownThreads(grouped),
        )
    }

    @Test
    fun quietBotOpenedThreadsFoldIntoAHelperGroup() {
        val opener = ThreadOpener("helper", "Helper", null, 2.0)
        val tasks = listOf(
            task("main").copy(createdAt = 1.0),
            task("mine").copy(createdAt = 2.0),
            task("helper").copy(createdAt = 3.0, openedBy = opener),
            task("filed", folder = "plans").copy(createdAt = 4.0, openedBy = opener),
            task("pinned-helper").copy(createdAt = 5.0, pinned = true, openedBy = opener),
            task("live-helper").copy(createdAt = 6.0, openedBy = opener, unread = true),
        )
        val grouped = bot.copy(
            threadId = "mine",
            mainThreadId = "main",
            projects = listOf(BotProject("plans", "Plans")),
            tasks = tasks,
        )
        // Folder rows come before the ungrouped list, the way the desktop sidebar lays them out.
        assertEquals(listOf("main", "filed", "pinned-helper", "live-helper", "mine"), shownThreads(grouped))
        assertEquals(listOf("helper"), tasksIn(grouped, "helpers"))
    }

    @Test
    fun archivedThreadsCollapseUnlessTheyAreCurrentMainOrPinned() {
        val tasks = listOf(
            task("main"),
            task("current").copy(archivedAt = 1.0),
            task("pinned").copy(archivedAt = 1.0, pinned = true),
            task("unread").copy(archivedAt = 1.0, unread = true),
            task("quiet").copy(archivedAt = 1.0),
        )
        val grouped = bot.copy(threadId = "current", mainThreadId = "main", tasks = tasks)
        assertEquals(listOf("main", "pinned", "current"), shownThreads(grouped))
        assertEquals(listOf("unread", "quiet"), tasksIn(grouped, "archived"))
    }

    @Test
    fun listStampPrefersLastThreadOrderAtThenUpdatedAtThenCreatedAt() {
        val ordered = task("thread").copy(createdAt = 1.0, updatedAt = 5.0, lastThreadOrderAt = 9.0)
        assertEquals(9.0, ordered.listStamp)
        assertEquals(5.0, ordered.copy(lastThreadOrderAt = null).listStamp)
        assertEquals(1.0, ordered.copy(lastThreadOrderAt = null, updatedAt = null).listStamp)

        val olderUpdate = task("older-update").copy(updatedAt = 50.0, lastThreadOrderAt = 2.0)
        val newerOrder = task("newer-order").copy(updatedAt = 1.0, lastThreadOrderAt = 8.0)
        val main = task("main").copy(createdAt = 0.0, updatedAt = 0.0, lastThreadOrderAt = 0.0)
        // Main leads. After that, lastThreadOrderAt beats a newer updatedAt.
        assertEquals(
            listOf("main", "newer-order", "older-update"),
            bot.copy(mainThreadId = "main", tasks = listOf(olderUpdate, newerOrder, main))
                .threadGroups().single().tasks.map { it.threadId },
        )
    }

    @Test
    fun waitingForTeammatesIsAWaitAndTheOldFlagStillCounts() {
        val modern = task("dispatch").copy(busy = false, activity = "idle", waitingForTeammates = true)
        assertTrue(modern.isWaitingOnTeammate)
        assertTrue(modern.demandsAttention())
        assertTrue(task("legacy").copy(waitingOnTeammate = true, waitingForTeammates = null).isWaitingOnTeammate)
        assertFalse(task("idle").copy(waitingForTeammates = false, waitingOnTeammate = false).isWaitingOnTeammate)

        val decoded = CompanionJson.decodeFromString<BotTask>(
            """{"threadId":"dispatch","title":"Dispatch","createdAt":0,"waitingForTeammates":true,"lastThreadOrderAt":4.5}""",
        )
        assertTrue(decoded.waitingForTeammates == true)
        assertEquals(4.5, decoded.listStamp)
        val opener = CompanionJson.decodeFromString<ThreadOpener>(
            """{"botId":"scout","name":"Scout","at":2,"burstId":"burst-1"}""",
        )
        assertEquals("burst-1", opener.burstId)
    }

    @Test
    fun burstOpenedThreadsShowOnlyWhenCurrentOrNeedingAttention() {
        val burst = ThreadOpener("helper", "Helper", null, 2.0, burstId = "burst-1")
        val tasks = listOf(
            task("main"),
            task("quiet").copy(openedBy = burst),
            task("open").copy(openedBy = burst),
            task("unread").copy(openedBy = burst, unread = true),
            task("pinned").copy(openedBy = burst, pinned = true),
        )
        val grouped = bot.copy(threadId = "open", mainThreadId = "main", tasks = tasks)
        // Equal stamps keep stored order, so the open burst stays ahead of the unread one.
        assertEquals(listOf("main", "pinned", "open", "unread"), shownThreads(grouped))
        assertTrue(tasksIn(grouped, "helpers").isEmpty())
    }

    @Test
    fun searchListsEveryTitleMatchAndDoesNotApplyTheCapOrCollapsedGroups() {
        val opener = ThreadOpener("helper", "Helper")
        val tasks = (1..12).map { index ->
            task("t$index", "Note $index").copy(createdAt = index.toDouble(), updatedAt = index.toDouble())
        } + listOf(
            task("helper", "Note helper").copy(openedBy = opener),
            task("old", "Note old").copy(archivedAt = 1.0),
        )
        val grouped = bot.copy(threadId = "t12", mainThreadId = "t1", tasks = tasks)
        val found = grouped.threadGroups("note")
        assertEquals(14, found.flatMap { it.tasks }.size)
        assertTrue(found.none { it.id == "helpers" || it.id == "archived" })
    }

    private fun shownThreads(subject: Bot, query: String = ""): List<String> =
        subject.threadGroups(matching = query)
            .filter { it.id != "helpers" && it.id != "archived" }
            .flatMap { group -> group.tasks.map { it.threadId } }

    private fun tasksIn(subject: Bot, groupId: String): List<String> =
        subject.threadGroups().filter { it.id == groupId }.flatMap { group -> group.tasks.map { it.threadId } }
}
