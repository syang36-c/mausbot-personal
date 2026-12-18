package com.openmausbot.companion.ui

import com.openmausbot.companion.core.CommChip
import com.openmausbot.companion.core.CompanionJson
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.RuntimeEvent
import com.openmausbot.companion.core.ThreadRuntimeStatus
import com.openmausbot.companion.core.ToolActivity
import com.openmausbot.companion.core.ToolStep
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class WorkingStepsTest {

    private fun userMessage(id: String, text: String = "hi", steered: Boolean? = null): Message =
        Message(
            id = id,
            role = Message.Role.USER,
            kind = Message.Kind.TEXT,
            at = 1.0,
            text = text,
            steered = steered,
        )

    private fun activityMessage(
        id: String,
        tool: ToolActivity,
        comm: CommChip? = null,
    ): Message = Message(
        id = id,
        role = Message.Role.BOT,
        kind = Message.Kind.ACTIVITY,
        at = 2.0,
        tool = tool,
        comm = comm,
    )

    @Test
    fun `slices after last non-steered user message`() {
        val transcript = listOf(
            userMessage("u1", "older prompt"),
            activityMessage("a-old", ToolActivity(name = "readFile", ok = true, label = "Old read")),
            userMessage("u2", "current prompt"),
            activityMessage("a-1", ToolActivity(name = "readFile", ok = true, step = ToolStep(activity = "readFile", file = "src/App.kt"))),
            userMessage("u3", "steered follow-up", steered = true),
            activityMessage("a-2", ToolActivity(name = "editFile", ok = false, step = ToolStep(activity = "editFile", file = "src/App.kt", detail = "line 42"))),
        )

        val details = WorkingSteps.build(transcript, runtimeStatus = null, lang = UiLanguage.EN)
        assertEquals(2, details.steps.size)
        assertEquals("a-1", details.steps[0].id)
        assertEquals("Reading App.kt", details.steps[0].label)
        assertEquals(WorkingStepState.DONE, details.steps[0].state)
        assertEquals("a-2", details.steps[1].id)
        assertEquals("Editing App.kt", details.steps[1].label)
        assertEquals(WorkingStepState.FAILED, details.steps[1].state)
        assertEquals("line 42", details.steps[1].detail)
    }

    @Test
    fun `skips rescue and comm activities`() {
        val transcript = listOf(
            userMessage("u1"),
            activityMessage("a-rescue", ToolActivity(name = "rescue_tool", ok = true, rescue = true)),
            activityMessage(
                "a-comm",
                ToolActivity(name = "send_message", ok = true),
                comm = CommChip(groupId = "g1", withBotId = "b2", withName = "Scout", withColor = "blue"),
            ),
            activityMessage("a-real", ToolActivity(name = "runCommand", ok = true)),
        )

        val details = WorkingSteps.build(transcript, runtimeStatus = null, lang = UiLanguage.ZH)
        assertEquals(1, details.steps.size)
        assertEquals("a-real", details.steps.single().id)
        assertEquals("正在执行命令", details.steps.single().label)
    }

    @Test
    fun `appends live runtimeStatus step when itemId is new and avoids duplicates`() {
        val transcript = listOf(
            userMessage("u1"),
            activityMessage("a-1", ToolActivity(name = "readFile", ok = true, itemId = "item-1")),
        )

        val liveNew = ThreadRuntimeStatus(
            activity = "runCommand",
            tool = "bash",
            target = "./gradlew test",
            itemId = "item-2",
        )
        val detailsNew = WorkingSteps.build(transcript, runtimeStatus = liveNew, lang = UiLanguage.EN)
        assertEquals(2, detailsNew.steps.size)
        assertEquals("item-2", detailsNew.steps[1].id)
        assertEquals("Running command", detailsNew.steps[1].label)
        assertEquals(WorkingStepState.RUNNING, detailsNew.steps[1].state)
        assertEquals("./gradlew test", detailsNew.steps[1].detail)

        val liveDuplicate = liveNew.copy(itemId = "item-1")
        val detailsDup = WorkingSteps.build(transcript, runtimeStatus = liveDuplicate, lang = UiLanguage.EN)
        assertEquals(1, detailsDup.steps.size)
        assertEquals("item-1", detailsDup.steps.single().id)
    }

    @Test
    fun `appends live step without itemId only when no running step exists`() {
        val transcriptDone = listOf(
            userMessage("u1"),
            activityMessage("a-1", ToolActivity(name = "readFile", ok = true)),
        )
        val status = ThreadRuntimeStatus(activity = "editFile", file = "Main.kt")
        val withLive = WorkingSteps.build(transcriptDone, runtimeStatus = status, lang = UiLanguage.ZH)
        assertEquals(2, withLive.steps.size)
        assertEquals("live", withLive.steps[1].id)
        assertEquals("正在编辑 Main.kt", withLive.steps[1].label)
        assertEquals(WorkingStepState.RUNNING, withLive.steps[1].state)

        val transcriptRunning = listOf(
            userMessage("u1"),
            activityMessage("a-1", ToolActivity(name = "readFile", ok = null)),
        )
        val withoutExtra = WorkingSteps.build(transcriptRunning, runtimeStatus = status, lang = UiLanguage.ZH)
        assertEquals(1, withoutExtra.steps.size)
    }

    @Test
    fun `caps steps at maxSteps keeping most recent`() {
        val transcript = listOf(userMessage("u1")) + (1..6).map { i ->
            activityMessage("a-$i", ToolActivity(name = "custom_$i", ok = true, label = "Step $i"))
        }

        val details = WorkingSteps.build(transcript, runtimeStatus = null, maxSteps = 4, lang = UiLanguage.EN)
        assertEquals(listOf("a-3", "a-4", "a-5", "a-6"), details.steps.map(WorkingStep::id))
        assertEquals(listOf("Step 3", "Step 4", "Step 5", "Step 6"), details.steps.map(WorkingStep::label))
    }

    @Test
    fun `extracts non-blank tailLines from runtimeStatus`() {
        val status = ThreadRuntimeStatus(
            tailLines = listOf("  ", "Compiling :core...", "", "BUILD SUCCESSFUL  "),
        )
        val details = WorkingSteps.build(emptyList(), runtimeStatus = status, lang = UiLanguage.EN)
        assertTrue(details.steps.isEmpty())
        assertEquals(listOf("Compiling :core...", "BUILD SUCCESSFUL"), details.tailLines)
    }

    @Test
    fun `handles empty state cleanly`() {
        val details = WorkingSteps.build(emptyList(), runtimeStatus = null, lang = UiLanguage.ZH)
        assertTrue(details.steps.isEmpty())
        assertTrue(details.tailLines.isEmpty())
    }

    @Test
    fun `runtime event decodes array tail, string tail, object quiet, and boolean quiet`() {
        val arrayFrame = CompanionJson.decodeFromString(
            Frame.serializer(),
            """{"kind":"runtime","event":{"type":"turn.progress","threadId":"t1","activity":"runCommand","quiet":{"kind":"soft","at":1234},"tail":["line 1","line 2"]}}""",
        ) as Frame.Runtime
        assertEquals(true, arrayFrame.event.quiet)
        assertEquals(listOf("line 1", "line 2"), arrayFrame.event.tailLines)
        assertEquals("line 2", arrayFrame.event.tail)

        val legacyEvent = CompanionJson.decodeFromString(
            RuntimeEvent.serializer(),
            """{"type":"turn.progress","threadId":"t1","quiet":false,"tail":"single line"}""",
        )
        assertEquals(false, legacyEvent.quiet)
        assertEquals(listOf("single line"), legacyEvent.tailLines)
        assertEquals("single line", legacyEvent.tail)

        val nullEvent = CompanionJson.decodeFromString(
            RuntimeEvent.serializer(),
            """{"type":"turn.progress","threadId":"t1","quiet":null,"tail":null}""",
        )
        assertNull(nullEvent.quiet)
        assertTrue(nullEvent.tailLines.isEmpty())
        assertNull(nullEvent.tail)
    }
}
