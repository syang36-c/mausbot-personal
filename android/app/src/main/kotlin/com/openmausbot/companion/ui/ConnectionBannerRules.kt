package com.openmausbot.companion.ui

import com.openmausbot.companion.core.CompanionEndpointKind
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.UiLanguage

/** What [ConnectionStatusBanner] decides from the session, kept pure so it can be tested. */
internal object ConnectionBannerRules {
    /**
     * The last failure message, held across the "Connecting" of each retry so the bar does not
     * flicker between the error and "正在连接…"; cleared once the session is healthy or unpaired.
     */
    fun lastFailure(status: Session.Status, previous: String?): String? = when (status) {
        is Session.Status.Offline -> status.message
        Session.Status.Connecting -> previous
        else -> null
    }

    /**
     * How long to wait before showing the bar, or null for none. A plain first "Connecting" is
     * usually resolved by the snapshot within moments, so it waits; a failure shows at once.
     */
    fun bannerDelayMs(status: Session.Status, failure: String?): Long? = when (status) {
        Session.Status.Live, Session.Status.Unpaired -> null
        Session.Status.Connecting -> if (failure == null) 3000L else 0L
        is Session.Status.Offline, Session.Status.Unauthorized -> 0L
    }

    /** A retry already running, tapped or automatic, is joined rather than restarted. */
    fun retryEnabled(status: Session.Status, failure: String?, reconnecting: Boolean): Boolean =
        !reconnecting && !(status == Session.Status.Connecting && failure != null)

    /**
     * The route the client is on. After a failure the session has already rotated, so this is the
     * route being tried now, not necessarily the one that failed (the session exposes no more).
     */
    fun routeLabel(connection: Connection?, lang: UiLanguage): String? {
        connection ?: return null
        if (connection.e2e != null) {
            return lang.pick(en = "Encrypted, all routes at once", zh = "端到端加密，同时尝试所有线路")
        }
        return when (connection.activeEndpoint?.kind ?: return null) {
            CompanionEndpointKind.LAN, CompanionEndpointKind.BONJOUR ->
                lang.pick(en = "Local Wi-Fi, direct", zh = "本地 Wi‑Fi 直连")
            CompanionEndpointKind.TAILNET -> lang.pick(en = "Tailscale", zh = "Tailscale")
            CompanionEndpointKind.HOSTED -> lang.pick(en = "Remote server", zh = "远程服务器")
        }
    }
}
