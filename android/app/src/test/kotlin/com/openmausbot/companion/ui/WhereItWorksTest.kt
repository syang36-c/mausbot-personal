package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals

class WhereItWorksTest {
    @Test
    fun `names each place the computer can run a bot, as the computer spells it`() {
        val lang = UiLanguage.EN
        assertEquals("Let it choose", WhereItWorks.label(null, lang))
        assertEquals("This computer", WhereItWorks.label("local", lang))
        assertEquals("Virtual machine", WhereItWorks.label("vm", lang))
        assertEquals("Cloud", WhereItWorks.label("cloud", lang))
        assertEquals("Browser", WhereItWorks.label("browser", lang))
        assertEquals("Off", WhereItWorks.label("off", lang))
    }
}
