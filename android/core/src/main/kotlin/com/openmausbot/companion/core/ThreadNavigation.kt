package com.openmausbot.companion.core

/** Where a row sits in the desktop sidebar: a folder, the unfiled list, the
 * main thread pulled in front of those, or a group that starts collapsed. */
enum class ThreadGroupKind { PROJECT, UNFILED, MAIN, HELPER, ARCHIVED }

/** A saved folder's visible threads, the unfiled threads after the folders,
 * or one of the collapsed sidebar groups. */
data class BotThreadGroup(
    val project: BotProject?,
    val tasks: List<BotTask>,
    val kind: ThreadGroupKind = if (project != null) ThreadGroupKind.PROJECT else ThreadGroupKind.UNFILED,
) {
    val id: String
        get() = when (kind) {
            ThreadGroupKind.HELPER -> "helpers"
            ThreadGroupKind.ARCHIVED -> "archived"
            ThreadGroupKind.MAIN -> "main"
            else -> project?.let { "project:${it.id}" } ?: "unfiled"
        }
}

val BotTask.displayTitle: String
    get() = title.trim().ifEmpty { "Untitled thread" }

fun BotTask.localizedTitle(lang: UiLanguage): String = when {
    lang == UiLanguage.EN -> displayTitle
    displayTitle.equals("Main", ignoreCase = true) -> lang.pick(en = "Main", zh = "主对话")
    displayTitle.equals("New thread", ignoreCase = true) -> lang.pick(en = "New thread", zh = "新建对话")
    displayTitle.equals("Untitled thread", ignoreCase = true) ||
        displayTitle.equals("Untitled", ignoreCase = true) -> lang.pick(en = "Untitled", zh = "未命名对话")
    else -> displayTitle
}

/**
 * Desktop `mainThread(tasks, chosenId)`. The saved [Bot.mainThreadId] when that
 * thread is still open, else the oldest thread the person opened. [Bot.threadId]
 * is only the last resort: [Bot.forTask] puts the open thread there.
 */
fun Bot.canonicalMainThreadId(): String {
    val open = tasks.orEmpty().filter { it.routineRunId == null && it.archivedAt == null }
    val chosen = mainThreadId?.takeIf { id -> open.any { it.threadId == id } }
    if (chosen != null) return chosen
    return open.filter { it.openedBy == null }.minByOrNull { it.createdAt }?.threadId
        ?: open.minByOrNull { it.createdAt }?.threadId
        ?: threadId
}

/** The thread's own turn is running — the desktop's isWorking exactly.
 * A run counts as work here exactly as its row labels it Working. */
val BotTask.isWorking: Boolean
    get() = activity == "working" || activity == "running" || busy == true

/** Waiting on a dispatched teammate (#1223). The live #1228 wire paints busy
 * and working during a coordination wait, so the flag outranks the painted
 * work: the row shows the wait, never the work spinner.
 * [waitingForTeammates] is the name current desktops send; [waitingOnTeammate]
 * is the older one. Either one being true is a wait. */
val BotTask.isWaitingOnTeammate: Boolean
    get() = waitingForTeammates == true || waitingOnTeammate == true

/** Running, needing the person, unread, or holding a queued send — client
 * state passed in, because the harness reports queues out-of-band, never as
 * task activity. */
fun BotTask.demandsAttention(queued: Boolean = false): Boolean =
    // The activity set is the BotActivity wire contract (working,
    // waiting-on-you, waiting, idle, no-signal, dead) plus the queued wait;
    // work states arrive through isWorking.
    isWaitingOnTeammate || isWorking || busy == true || unread == true || queued ||
        activity in setOf("waiting-on-you", "waiting", "queued")

/** The soonest still-future timed snooze in a list, or null when nothing is
 * scheduled to wake: the 0 sentinel sleeps until activity and never ticks,
 * and a timestamp already in the past has nothing left to wait for
 * (`nextSnoozeExpiry` in `SidebarThreadRow.tsx`). */
fun nextSnoozeExpiry(tasks: List<BotTask>, now: Long = System.currentTimeMillis()): Long? =
    tasks.asSequence()
        .mapNotNull { it.snoozedUntil }
        .filter { it > 0 && it > now }
        .minOrNull()
        ?.toLong()

/**
 * Attention rank for [orderedThreads]. The thread list does not use it:
 * the tree, the sheet, and the pickers use [listedThreads]. The inbox ranks
 * its own entries. waiting-on-you, then working/busy, then queued, then
 * unread, then the open thread, then idle. Equal ranks keep stored order.
 */
fun attentionRank(task: BotTask, activeThreadId: String, queued: Boolean = false): Int = when {
    task.activity == "waiting-on-you" -> 0
    task.busy == true || task.activity == "working" -> 1
    task.activity == "queued" || queued -> 2
    task.unread == true -> 3
    task.threadId == activeThreadId -> 4
    else -> 5
}

/** Pin, then newest update. Equal stamps keep the caller's order. Attention
 * does not move a row. [orderedThreads] still ranks by attention, and no
 * screen calls it. */
fun listedThreads(tasks: List<BotTask>): List<BotTask> =
    tasks.withIndex().sortedWith(
        compareByDescending<IndexedValue<BotTask>> { it.value.pinned == true }
            .thenByDescending { it.value.listStamp }
            .thenBy { it.index },
    ).map { it.value }

/** Order, never filter: whatever the caller passes stays visible, only the
 * position changes. Sorting is stable, so equal ranks keep stored order. */
fun orderedThreads(
    tasks: List<BotTask>,
    activeThreadId: String,
    queuedThreadIds: Set<String> = emptySet(),
): List<BotTask> =
    tasks.sortedBy { attentionRank(it, activeThreadId, queued = it.threadId in queuedThreadIds) }

/** Routine results are ordinary threads; only their internal per-run executions are hidden. */
val Bot.visibleTasks: List<BotTask>
    get() = tasks.orEmpty().filter { it.routineRunId == null && !it.isDelegationRun }

/**
 * A thread a bot opened on a teammate through delegation. It is the working
 * state of a coordination the person already watches through the owning
 * thread's working row ("Checking in with the team"), not a conversation of
 * its own — so like a routine run it stays addressable through [Bot.forTask]
 * but out of every picker built on [visibleTasks].
 */
val BotTask.isDelegationRun: Boolean
    get() = openedBy?.delegationId != null

/**
 * Home tree and chat tabs. The default path matches the desktop sidebar's
 * initial set (`Sidebar` `ac`: helper split, then `Ri`, main in front, folder
 * rows, then the ungrouped cap). Search and [includingClosed] keep every
 * title or folder match and every thread, with no cap and no collapsed groups,
 * so the management sheet and search stay the full list.
 */
fun Bot.threadGroups(
    matching: String = "",
    includingClosed: Boolean = false,
    now: Long = System.currentTimeMillis(),
    /** Threads holding a queued send. A closed thread with a held send stays
     * in the list the way a running one does. */
    queuedThreadIds: Set<String> = emptySet(),
): List<BotThreadGroup> {
    val search = matching.trim()
    val threads = when {
        tasks == null -> listOf(BotTask(
            threadId = threadId, title = "", createdAt = createdAt,
            modelSelection = modelSelection, busy = busy, activity = activity, unread = unread,
            waitingOnTeammate = waitingOnTeammate,
            approvalMode = approvalMode, autoApprove = autoApprove, alwaysAllow = alwaysAllow,
        ))
        includingClosed || search.isNotEmpty() -> visibleTasks
        else -> return sidebarGroups(now, queuedThreadIds)
    }
    return groupInSavedFolderOrder(threads, search)
}

/** Chat tabs: the sidebar rows that are visible before a collapsed group is opened. */
fun Bot.sidebarTabs(
    now: Long = System.currentTimeMillis(),
    queuedThreadIds: Set<String> = emptySet(),
): List<BotTask> = threadGroups(now = now, queuedThreadIds = queuedThreadIds)
    .filter { it.kind != ThreadGroupKind.HELPER && it.kind != ThreadGroupKind.ARCHIVED }
    .flatMap { it.tasks }

/**
 * The few rows an expanded Chats card shows: the sidebar's own order (main first,
 * then pins and recent activity, snoozed and archived left out) cut to [limit].
 */
fun Bot.compactThreads(
    now: Long = System.currentTimeMillis(),
    queuedThreadIds: Set<String> = emptySet(),
    limit: Int = 3,
): List<BotTask> = sidebarTabs(now, queuedThreadIds).take(limit)

/** Saved [mainThreadId] when that thread is still a real conversation, else [canonicalMainThreadId]. */
fun Bot.sidebarMainThreadId(): String {
    val saved = mainThreadId?.takeIf { id ->
        visibleTasks.any { it.threadId == id }
    }
    return saved ?: canonicalMainThreadId()
}

/**
 * Desktop `ac` with `showAll` false. Main is always first. Folder rows come
 * from the global cap of 6. The ungrouped pool uses 10 slots when it holds
 * more than 10 threads, otherwise 6. Pins and the main thread do not consume
 * a slot. Quiet bot-opened threads fold into [ThreadGroupKind.HELPER], except
 * a burst, which stays hidden unless it is open or needs attention. Archived
 * threads that are not the main thread, not pinned, and not open fold into
 * [ThreadGroupKind.ARCHIVED].
 */
private fun Bot.sidebarGroups(now: Long, queuedThreadIds: Set<String>): List<BotThreadGroup> {
    val activeId = threadId
    val mainId = sidebarMainThreadId()
    val knownProjects = projects.orEmpty().distinctBy { it.id }
    val projectIds = knownProjects.mapTo(hashSetOf()) { it.id }
    val pool = visibleTasks

    fun needs(task: BotTask) =
        task.threadId == activeId || task.demandsAttention(queued = task.threadId in queuedThreadIds)

    fun isHelper(task: BotTask): Boolean {
        val opener = task.openedBy ?: return false
        if (!opener.burstId.isNullOrBlank()) return false
        if (task.threadId == mainId || task.pinned == true) return false
        if (task.projectId in projectIds) return false
        if (needs(task) || task.isClosed || task.isArchived || task.isSnoozed(now)) return false
        return true
    }

    val helpers = listedThreads(pool.filter { isHelper(it) })
    val own = pool.filterNot { isHelper(it) }

    fun archivedAway(task: BotTask) =
        task.isArchived && task.pinned != true && task.threadId != activeId && task.threadId != mainId

    val archived = listedThreads(own.filter { archivedAway(it) })

    fun passes(candidates: List<BotTask>, cap: Int): List<BotTask> {
        var slots = 0
        return listedThreads(candidates).filter { task ->
            when {
                task.pinned == true || task.threadId == mainId -> true
                !task.openedBy?.burstId.isNullOrBlank() -> needs(task)
                task.isArchived -> task.threadId == activeId
                task.isClosed || task.isSnoozed(now) -> needs(task)
                else -> {
                    val keep = slots < cap || needs(task)
                    slots += 1
                    keep
                }
            }
        }
    }

    val global = passes(own, cap = 6)
    val mainTask = global.firstOrNull { it.threadId == mainId }
    val ungroupedPool = own.filter { task ->
        !archivedAway(task) && task.projectId !in projectIds
    }
    val ungroupedCap = if (ungroupedPool.size > 10) 10 else 6
    val ungrouped = passes(ungroupedPool, ungroupedCap).filter { it.threadId != mainId }

    val folderGroups = knownProjects.withIndex()
        .sortedWith(
            compareBy<IndexedValue<BotProject>> { (_, project) ->
                val at = global.indexOfFirst { it.threadId != mainId && it.projectId == project.id }
                if (at < 0) Int.MAX_VALUE else at
            }.thenBy { it.index },
        )
        .mapNotNull { (_, project) ->
            val filed = global.filter { it.projectId == project.id && it.threadId != mainId }
            if (filed.isEmpty()) null else BotThreadGroup(project, filed)
        }

    val helperGroup = helpers.takeIf { it.isNotEmpty() }?.let {
        BotThreadGroup(null, it, ThreadGroupKind.HELPER)
    }
    val archivedGroup = archived.takeIf { it.isNotEmpty() }?.let {
        BotThreadGroup(null, it, ThreadGroupKind.ARCHIVED)
    }
    val rows = buildList {
        if (folderGroups.isEmpty() && helperGroup == null && archivedGroup == null) {
            val flat = listOfNotNull(mainTask) + ungrouped
            if (flat.isNotEmpty()) add(BotThreadGroup(null, flat))
        } else {
            if (mainTask != null) add(BotThreadGroup(null, listOf(mainTask), ThreadGroupKind.MAIN))
            addAll(folderGroups)
            if (ungrouped.isNotEmpty()) add(BotThreadGroup(null, ungrouped))
            if (helperGroup != null) add(helperGroup)
            if (archivedGroup != null) add(archivedGroup)
        }
    }
    return rows
}

/** Saved folder order, then unfiled. Search keeps a whole folder whose name matches. */
private fun Bot.groupInSavedFolderOrder(threads: List<BotTask>, search: String): List<BotThreadGroup> {
    val ordered = listedThreads(threads)
    val projectIds = mutableSetOf<String>()
    val groups = buildList {
        projects.orEmpty().forEach { project ->
            if (projectIds.add(project.id)) {
                val filed = ordered.filter { it.projectId == project.id }
                if (filed.isNotEmpty()) add(BotThreadGroup(project, filed))
            }
        }
        val unfiled = ordered.filter { it.projectId !in projectIds }
        if (unfiled.isNotEmpty()) add(BotThreadGroup(null, unfiled))
    }
    if (search.isEmpty()) return groups
    return groups.mapNotNull { group ->
        if (group.project?.name?.contains(search, ignoreCase = true) == true) group
        else group.tasks.filter { it.displayTitle.contains(search, ignoreCase = true) }
            .takeIf { it.isNotEmpty() }?.let { BotThreadGroup(group.project, it) }
    }
}
