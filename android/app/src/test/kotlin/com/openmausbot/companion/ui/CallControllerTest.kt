package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Bot
import kotlin.test.Test
import kotlin.test.assertEquals

class CallControllerTest {
    @Test
    fun `a second Call tap reopens the live call instead of switching its bot`() {
        val controller = CallController()
        val first = Bot(id = "a", threadId = "ta", name = "Scout")
        val other = Bot(id = "b", threadId = "tb", name = "Fixer")

        controller.start(first)
        controller.minimize()
        controller.start(other)

        assertEquals(first, controller.activeBot)
        assertEquals(false, controller.minimized)
    }
}
