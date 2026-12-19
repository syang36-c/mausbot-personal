package com.openmausbot.companion.ui

import com.openmausbot.companion.core.CompanionEndpoint
import com.openmausbot.companion.core.CompanionEndpointKind
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.UiLanguage
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ConnectionBannerRulesTest {
    private val offline = Session.Status.Offline("boom")

    @Test
    fun `a failure survives the Connecting of each retry and clears when live`() {
        var failure = ConnectionBannerRules.lastFailure(offline, null)
        assertEquals("boom", failure)
        failure = ConnectionBannerRules.lastFailure(Session.Status.Connecting, failure)
        assertEquals("boom", failure)
        assertNull(ConnectionBannerRules.lastFailure(Session.Status.Live, failure))
        assertNull(ConnectionBannerRules.lastFailure(Session.Status.Unpaired, failure))
    }

    @Test
    fun `first connect has no failure`() {
        assertNull(ConnectionBannerRules.lastFailure(Session.Status.Connecting, null))
    }

    @Test
    fun `route label names the kind of the active endpoint`() {
        fun conn(kind: CompanionEndpointKind): Connection {
            val url = if (kind == CompanionEndpointKind.HOSTED) "https://phone.example.com" else "http://192.168.1.2:8810"
            return Connection(
                name = "pc", host = "192.168.1.2", port = 8810,
                activeEndpoint = requireNotNull(CompanionEndpoint.create(url, kind, 0)),
            )
        }
        assertEquals("本地 Wi‑Fi 直连", ConnectionBannerRules.routeLabel(conn(CompanionEndpointKind.LAN), UiLanguage.ZH))
        assertEquals("Remote server", ConnectionBannerRules.routeLabel(conn(CompanionEndpointKind.HOSTED), UiLanguage.EN))
        assertNull(ConnectionBannerRules.routeLabel(null, UiLanguage.ZH))
        assertNull(ConnectionBannerRules.routeLabel(Connection(name = "pc", host = "h", port = 1), UiLanguage.ZH))
    }

    @Test
    fun `xiaomi family detection`() {
        assertTrue(XiaomiBackgroundGuide.isXiaomiFamily("Xiaomi"))
        assertTrue(XiaomiBackgroundGuide.isXiaomiFamily("Redmi"))
        assertTrue(XiaomiBackgroundGuide.isXiaomiFamily("POCO"))
        assertEquals(false, XiaomiBackgroundGuide.isXiaomiFamily("samsung"))
    }
}
