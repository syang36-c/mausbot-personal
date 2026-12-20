package com.openmausbot.companion.ui.spaces

import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SpawnAgentRulesTest {
    @Test
    fun `a plain terminal takes no initial task but an agent or a template does`() {
        assertFalse(spawnTakesTask("shell", hasTemplate = false))
        assertTrue(spawnTakesTask("shell", hasTemplate = true))
        assertTrue(spawnTakesTask("claude", hasTemplate = false))
        assertTrue(spawnTakesTask("agy", hasTemplate = false))
    }
}
