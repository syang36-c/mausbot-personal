package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

private const val SNAPSHOT_MESSAGES_PER_THREAD = 30

/** What the phone draws before the first fetch of a cold start finishes. */
@Serializable
data class RosterSnapshot(val cursor: String?, val fleet: Fleet)

fun CompanionState.rosterSnapshot(): RosterSnapshot = RosterSnapshot(
    cursor = cursor,
    fleet = Fleet(
        bots = bots.map { it.copy(messages = messages[it.threadId]?.takeLast(SNAPSHOT_MESSAGES_PER_THREAD)) },
        groups = rooms.map { it.copy(messages = messages[it.threadId]?.takeLast(SNAPSHOT_MESSAGES_PER_THREAD)) },
        botQueuedMessages = pendingQueued,
        sections = sections,
        departmentMeta = departmentMeta,
    ),
)

/** The stored roster as state; like any hydrate it marks no thread as page-loaded. */
fun CompanionState.restoring(snapshot: RosterSnapshot): CompanionState =
    hydrate(snapshot.fleet).copy(cursor = snapshot.cursor)
