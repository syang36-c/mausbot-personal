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
    fun `plain Connecting waits 3s while failures and revoked pairing show at once`() {
        assertEquals(3000L, ConnectionBannerRules.bannerDelayMs(Session.Status.Connecting, null))
        assertEquals(0L, ConnectionBannerRules.bannerDelayMs(Session.Status.Connecting, "超时"))
        assertEquals(0L, ConnectionBannerRules.bannerDelayMs(Session.Status.Offline("断开"), null))
        assertEquals(0L, ConnectionBannerRules.bannerDelayMs(Session.Status.Unauthorized, null))
        assertNull(ConnectionBannerRules.bannerDelayMs(Session.Status.Live, null))
        assertNull(ConnectionBannerRules.bannerDelayMs(Session.Status.Unpaired, "x"))
    }

    @Test
    fun `a retry already running is joined, not restarted by another tap`() {
        assertTrue(ConnectionBannerRules.retryEnabled(offline, "boom", reconnecting = false))
        assertTrue(ConnectionBannerRules.retryEnabled(Session.Status.Connecting, null, reconnecting = false))
        assertEquals(false, ConnectionBannerRules.retryEnabled(Session.Status.Connecting, "boom", reconnecting = false))
        assertEquals(false, ConnectionBannerRules.retryEnabled(offline, "boom", reconnecting = true))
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
