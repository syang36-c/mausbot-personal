package com.openmausbot.companion.ui

import android.animation.ValueAnimator
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.ExternalAgent

/** The one set of marks: orange waits for the person, green runs, blue finished and has not been seen. */
internal enum class BotVisualStatus {
    WORKING,
    COMPLETED,
    NEEDS_ATTENTION,
    IDLE,
}

internal fun botVisualStatus(
    busy: Boolean,
    unread: Boolean,
    needsAttention: Boolean = false,
): BotVisualStatus = when {
    needsAttention -> BotVisualStatus.NEEDS_ATTENTION
    busy -> BotVisualStatus.WORKING
    unread -> BotVisualStatus.COMPLETED
    else -> BotVisualStatus.IDLE
}

internal fun visualStatus(agent: ExternalAgent): BotVisualStatus = botVisualStatus(
    busy = agent.attention == "working",
    unread = agent.unreadDone,
    needsAttention = agent.attention == "blocked" || agent.attention == "error",
)

@Composable
internal fun BotStatusBadge(
    status: BotVisualStatus,
    size: Dp = 12.dp,
    ringColor: Color? = null,
    modifier: Modifier = Modifier,
) {
    if (status == BotVisualStatus.IDLE) return

    val dotColor = when (status) {
        BotVisualStatus.WORKING -> AppColors.status.success
        BotVisualStatus.COMPLETED -> AppColors.status.info
        BotVisualStatus.NEEDS_ATTENTION -> AppColors.status.warning
        BotVisualStatus.IDLE -> Color.Transparent
    }

    val animationsEnabled = ValueAnimator.areAnimatorsEnabled()
    val scaleState: State<Float>?
    val alphaState: State<Float>?
    if (status == BotVisualStatus.WORKING && animationsEnabled) {
        val transition = rememberInfiniteTransition(label = "bot-status-pulse")
        scaleState = transition.animateFloat(
            initialValue = 0.85f,
            targetValue = 1.08f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 900),
                repeatMode = RepeatMode.Reverse,
            ),
            label = "scale",
        )
        alphaState = transition.animateFloat(
            initialValue = 0.72f,
            targetValue = 1.0f,
            animationSpec = infiniteRepeatable(
                animation = tween(durationMillis = 900),
                repeatMode = RepeatMode.Reverse,
            ),
            label = "alpha",
        )
    } else {
        scaleState = null
        alphaState = null
    }

    val ringModifier = if (ringColor != null) {
        modifier
            .size(size)
            .background(ringColor, CircleShape)
            .padding(2.dp)
    } else {
        modifier.size(size)
    }

    Box(
        modifier = ringModifier
            .graphicsLayer {
                val scale = scaleState?.value ?: 1f
                scaleX = scale
                scaleY = scale
                alpha = alphaState?.value ?: 1f
            }
            .background(dotColor, CircleShape),
    )
}
