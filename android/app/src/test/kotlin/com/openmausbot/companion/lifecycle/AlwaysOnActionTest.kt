package com.openmausbot.companion.lifecycle

import kotlin.test.Test
import kotlin.test.assertEquals

class AlwaysOnActionTest {
    @Test
    fun `the last unpair stops a running service`() {
        assertEquals(AlwaysOnAction.STOP, alwaysOnAction(enabled = true, paired = false, active = true))
    }

    @Test
    fun `a restored pairing starts the service only when it is enabled and not yet running`() {
        assertEquals(AlwaysOnAction.START, alwaysOnAction(enabled = true, paired = true, active = false))
        assertEquals(AlwaysOnAction.NONE, alwaysOnAction(enabled = false, paired = true, active = false))
        assertEquals(AlwaysOnAction.NONE, alwaysOnAction(enabled = true, paired = true, active = true))
    }

    @Test
    fun `an unpaired phone with no service does nothing`() {
        assertEquals(AlwaysOnAction.NONE, alwaysOnAction(enabled = true, paired = false, active = false))
    }
}
