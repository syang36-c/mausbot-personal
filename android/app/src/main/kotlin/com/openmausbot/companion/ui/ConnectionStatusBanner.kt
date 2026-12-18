package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Session
import kotlinx.coroutines.launch

/**
 * The one connection bar the roster and the chat both show.
 *
 * Healthy (or never paired) draws nothing. Everything else — connecting, an
 * offline route, a revoked pairing — is a compact line with the honest reason
 * and, where a retry can help, one tap that runs the same [Session.refresh] a
 * pull-to-refresh does, spinning while it waits. A revoked pairing has nothing
 * to retry, so it only explains.
 */
@Composable
fun ConnectionStatusBanner(modifier: Modifier = Modifier) {
    val session = LocalCompanion.current.session
    val status by session.status.collectAsState()
    val lang = LocalAppStrings.current.lang

    val text: String? = when (val current = status) {
        Session.Status.Live, Session.Status.Unpaired -> null
        Session.Status.Connecting -> lang.pick(en = "Connecting…", ja = "接続中…", zh = "正在连接…")
        is Session.Status.Offline -> current.message
        Session.Status.Unauthorized -> lang.pick(
            en = "This phone was unpaired on the computer.",
            ja = "このスマートフォンのペアリングがコンピューター側で解除されました。",
            zh = "这部手机已在电脑端取消配对。",
        )
    }
    if (text == null) return

    val tint = when (status) {
        is Session.Status.Offline -> AppColors.status.warning
        Session.Status.Unauthorized -> MaterialTheme.colorScheme.error
        else -> secondaryTint
    }
    val canRetry = status !is Session.Status.Unauthorized
    var reconnecting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val label = lang.pick(en = "Reconnect", ja = "再接続", zh = "重新连接")

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(tint.copy(alpha = 0.10f))
            .padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall,
            color = tint,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (canRetry) {
            TouchTarget(
                onClick = {
                    if (!reconnecting) {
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
                size = 36.dp,
                enabled = !reconnecting,
                contentDescription = label,
            ) {
                if (reconnecting) {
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
                    )
                }
            }
        }
    }
}
