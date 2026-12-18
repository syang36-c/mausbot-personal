package com.openmausbot.companion.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * One OS microphone prompt, many possible waiters — the call screen and the
 * composer's dictation both reach for [MicPermissionController.ensure].
 *
 * The controller has to be a broadcast, not a single slot: a second caller
 * must neither replace the first nor put a second system dialog on screen, and
 * a callback is allowed to re-enter `ensure` without disturbing the round it
 * was answered from.
 */
class MicPermissionControllerTest {

    private class FakeMic(initialGranted: Boolean = false) {
        var granted: Boolean = initialGranted
        var requests: Int = 0
        val controller = MicPermissionController(
            isGranted = { granted },
            request = { requests += 1 },
        )
    }

    @Test
    fun `every waiting caller hears the one answer`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()

        mic.controller.ensure { heard += "call:$it" }
        mic.controller.ensure { heard += "dictation:$it" }
        mic.controller.ensure { heard += "third:$it" }

        assertEquals(1, mic.requests, "three callers share one OS prompt")
        assertTrue(heard.isEmpty(), "nothing is answered before the platform answers")

        mic.controller.onResult(false)

        assertEquals(
            listOf("call:false", "dictation:false", "third:false"),
            heard,
            "no caller may be overwritten by a later one",
        )
        assertEquals(1, mic.requests, "the answer must not raise another prompt")
    }

    @Test
    fun `the system prompt is raised once per waiting round, not once per caller`() {
        val mic = FakeMic()
        var first = 0
        var second = 0

        mic.controller.ensure { first += 1 }
        assertEquals(1, mic.requests)

        mic.controller.ensure { second += 1 }
        assertEquals(1, mic.requests, "a second caller joins the prompt already in flight")

        mic.controller.onResult(true)
        assertEquals(1, first)
        assertEquals(1, second)

        mic.controller.ensure { first += 1 }
        assertEquals(2, mic.requests, "a fresh round after everyone was answered asks again")
    }

    @Test
    fun `an existing grant answers immediately without a prompt`() {
        val mic = FakeMic(initialGranted = true)
        val heard = mutableListOf<Boolean>()

        mic.controller.ensure { heard += it }
        mic.controller.ensure { heard += it }

        assertEquals(listOf(true, true), heard)
        assertEquals(0, mic.requests)
    }

    @Test
    fun `refresh only answers when the platform now grants, and drains the round it answered`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()

        mic.controller.ensure { heard += "a:$it" }
        mic.controller.ensure { heard += "b:$it" }

        mic.controller.refresh()
        assertTrue(heard.isEmpty(), "still denied: refresh leaves the waiting callers pending")
        assertEquals(1, mic.requests)

        mic.granted = true
        mic.controller.refresh()
        assertEquals(listOf("a:true", "b:true"), heard)
        assertEquals(1, mic.requests, "a Settings grant does not raise another prompt")

        mic.controller.refresh()
        assertEquals(listOf("a:true", "b:true"), heard, "a settled round is not replayed")
        assertEquals(1, mic.requests)

        mic.controller.ensure { heard += "late:$it" }
        assertEquals(listOf("a:true", "b:true", "late:true"), heard)
        assertEquals(1, mic.requests, "an already-granted late caller needs no prompt")
    }

    @Test
    fun `a callback may ensure again without losing the other waiters or double-asking`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()

        mic.controller.ensure { granted ->
            heard += "a:$granted"
            mic.controller.ensure { next -> heard += "late:$next" }
        }
        mic.controller.ensure { granted -> heard += "b:$granted" }
        assertEquals(1, mic.requests)

        mic.controller.onResult(false)

        assertEquals(
            listOf("a:false", "b:false"),
            heard,
            "the snapshot is taken before callbacks run, so re-entry cannot lose b",
        )
        assertEquals(2, mic.requests, "the late caller starts a fresh round once the snapshot is drained")

        mic.controller.onResult(true)
        assertEquals(listOf("a:false", "b:false", "late:true"), heard)
        assertEquals(2, mic.requests)
    }

    @Test
    fun `a callback that answers again neither replays the snapshot nor drops a waiter`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()

        mic.controller.ensure { granted ->
            heard += "a:$granted"
            mic.controller.onResult(!granted)
        }
        mic.controller.ensure { granted -> heard += "b:$granted" }

        mic.controller.onResult(false)

        assertEquals(listOf("a:false", "b:false"), heard)
        assertEquals(1, mic.requests)
    }

    @Test
    fun `a refresh callback that ensures again sees the platform grant immediately`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()

        mic.controller.ensure { granted ->
            heard += "a:$granted"
            mic.controller.ensure { next -> heard += "late:$next" }
        }
        mic.controller.ensure { granted -> heard += "b:$granted" }

        mic.granted = true
        mic.controller.refresh()

        // a's re-entrant ensure is already granted, so it answers immediately,
        // before b — the remaining waiter from the drained snapshot — runs.
        assertEquals(listOf("a:true", "late:true", "b:true"), heard)
        assertEquals(1, mic.requests)
    }

    @Test
    fun `cancel removes only the caller that left and the rest still finish together`() {
        val mic = FakeMic()
        val heard = mutableListOf<String>()
        val leaving: (Boolean) -> Unit = { heard += "leaving:$it" }

        mic.controller.ensure(leaving)
        mic.controller.ensure { heard += "staying:$it" }
        mic.controller.cancel(leaving)
        mic.controller.ensure { heard += "joined:$it" }

        assertEquals(1, mic.requests, "the remaining waiters still share the prompt already raised")

        mic.controller.onResult(true)

        assertEquals(listOf("staying:true", "joined:true"), heard)
        assertEquals(1, mic.requests)
    }

    @Test
    fun `cancelling the last waiter empties the round so the next caller asks again`() {
        val mic = FakeMic()
        var heard = 0
        val leaving: (Boolean) -> Unit = { heard += 1 }

        mic.controller.ensure(leaving)
        mic.controller.cancel(leaving)
        mic.controller.onResult(false)
        assertEquals(0, heard)
        assertEquals(1, mic.requests)

        mic.controller.ensure { heard += 1 }
        assertEquals(2, mic.requests, "nobody was left waiting, so the next ensure is a fresh round")
        mic.controller.onResult(true)
        assertEquals(1, heard)
    }

    @Test
    fun `cancel on an unknown or already answered callback is a harmless no-op`() {
        val mic = FakeMic()
        var heard = 0
        val stranger: (Boolean) -> Unit = { heard += 1 }
        val answered: (Boolean) -> Unit = { heard += 1 }

        mic.controller.cancel(stranger)
        mic.controller.ensure(answered)
        mic.controller.onResult(true)
        assertEquals(1, heard)

        mic.controller.cancel(answered)
        mic.controller.cancel(stranger)
        assertEquals(1, heard, "cancelling a settled callback must not fail or replay it")

        mic.controller.ensure { heard += 1 }
        assertEquals(2, mic.requests, "a settled round is empty again for the next caller")
        mic.controller.onResult(true)
        assertEquals(2, heard)
    }
}
