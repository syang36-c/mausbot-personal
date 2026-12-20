package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Session
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The one connection bar the roster and the chat both show.
 *
 * Healthy (or never paired) draws nothing. Everything else — connecting, an
 * offline route, a revoked pairing — is a compact line and, where a retry can
 * help, one tap that runs the same [Session.refresh] a pull-to-refresh does,
 * spinning while it waits. The line is short; the route and the raw error sit
 * behind a tap. Once a failure is shown it stays through every retry's
 * "Connecting" (with a spinner) until the session is live. A revoked pairing
 * has nothing to retry, so it only explains.
 */
@Composable
fun ConnectionStatusBanner(modifier: Modifier = Modifier) {
    val session = LocalCompanion.current.session
    val status by session.status.collectAsState()
    val connection by session.connection.collectAsState()
    val lang = LocalAppStrings.current.lang

    var failure by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(status) { failure = ConnectionBannerRules.lastFailure(status, failure) }
    var showDetails by remember { mutableStateOf(false) }
    var shown by remember { mutableStateOf(false) }
    LaunchedEffect(status, failure) {
        val delayMs = ConnectionBannerRules.bannerDelayMs(status, failure)
        shown = false
        if (delayMs != null) {
            delay(delayMs)
            shown = true
        }
    }

    val failed = status is Session.Status.Offline || (status == Session.Status.Connecting && failure != null)
    val text: String? = when (status) {
        Session.Status.Live, Session.Status.Unpaired -> null
        Session.Status.Connecting, is Session.Status.Offline ->
            if (failed) {
                lang.pick(en = "Can't reach your computer, retrying", zh = "连不上电脑，正在重试")
            } else {
                lang.pick(en = "Connecting…", zh = "正在连接…")
            }
        Session.Status.Unauthorized -> lang.pick(
            en = "This phone was unpaired on the computer.",
            zh = "这部手机已在电脑端取消配对。",
        )
    }
    if (text == null || !shown) return

    val tint = when {
        failed -> AppColors.status.warning
        status == Session.Status.Unauthorized -> MaterialTheme.colorScheme.error
        else -> secondaryTint
    }
    val canRetry = status !is Session.Status.Unauthorized
    var reconnecting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val label = lang.pick(en = "Reconnect", zh = "重新连接")
    val busy = reconnecting || (failed && status == Session.Status.Connecting)
    val retryEnabled = ConnectionBannerRules.retryEnabled(status, failure, reconnecting)

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(tint.copy(alpha = 0.10f))
            .padding(start = 12.dp, end = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall,
            color = tint,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier
                .weight(1f)
                .heightIn(min = 48.dp)
                .then(if (failed) Modifier.clickable { showDetails = true } else Modifier)
                .wrapContentHeight(Alignment.CenterVertically),
        )
        if (canRetry) {
            Box(
                modifier = Modifier
                    .heightIn(min = 48.dp)
                    .widthIn(min = 48.dp)
                    .pressable(
                        onClick = {
                            if (retryEnabled) {
                                scope.launch {
                                    reconnecting = true
                                    try {
                                        session.refresh()
                                    } finally {
                                        reconnecting = false
                                    }
                                }
                            }
                        },
                        enabled = retryEnabled,
                        role = Role.Button,
                    )
                    .semantics { contentDescription = label }
                    .padding(horizontal = 12.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 1.5.dp,
                        color = tint,
                    )
                } else {
                    Text(
                        text = label,
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        softWrap = false,
                    )
                }
            }
        }
    }

    if (showDetails) {
        val route = ConnectionBannerRules.routeLabel(connection, lang)
        AlertDialog(
            onDismissRequest = { showDetails = false },
            title = { Text(lang.pick(en = "Connection details", zh = "连接详情")) },
            text = {
                Text(
                    listOfNotNull(
                        route?.let { lang.pick(en = "Route: $it", zh = "线路：$it") },
                        failure,
                    ).joinToString("\n\n"),
                )
            },
            confirmButton = {
                TextButton(onClick = { showDetails = false }) { Text(lang.pick(en = "OK", zh = "知道了")) }
            },
        )
    }
}
