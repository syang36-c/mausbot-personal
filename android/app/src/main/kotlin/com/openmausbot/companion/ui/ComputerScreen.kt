package com.openmausbot.companion.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * A bot's computer, live — the port of `ios/App/ComputerView.swift`.
 *
 * Watch-only: no clicking, no typing, no zoom. The frame is fit to the bounds and
 * lands as a letterbox, because the desktop is wider than the phone.
 *
 * Frames are expensive — hundreds of kilobytes of base64 each — so `Session` only
 * asks for them while this screen is on. [ScreenWatch] holds exactly one watcher
 * for the composable's lifetime.
 */
@Composable
fun ComputerScreen(
    botId: String,
    onBack: () -> Unit,
    showBackButton: Boolean = true,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val scope = rememberCoroutineScope()
    val state by session.state.collectAsStateWithLifecycle()

    val bot = remember(state, botId) { state.bot(botId) }
    if (bot == null) {
        LaunchedEffect(botId) { onBack() }
        return
    }

    // Enter asks the stream for screens, leave asks it to stop and drops the
    // frame. Backgrounding does not pass through here: the stream is torn down
    // whole and resumes with screens still on, which is what iOS does.
    val watch = remember(botId, session) {
        ScreenWatch(
            start = session::watchScreen,
            stop = session::stopWatchingScreen,
        )
    }
    DisposableEffect(watch, botId) {
        watch.watch(botId)
        onDispose { watch.release() }
    }

    var confirming by remember { mutableStateOf(false) }
    var opening by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }

    val frame = state.screens[botId]
    var image by remember(botId) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(frame) {
        val bytes = frame?.data
        image = if (bytes == null) {
            null
        } else {
            withContext(Dispatchers.Default) {
                runCatching { BitmapFactory.decodeByteArray(bytes, 0, bytes.size) }.getOrNull()?.asImageBitmap()
            }
        }
    }
    var frameTimedOut by remember(botId) { mutableStateOf(false) }
    var retryToken by remember(botId) { mutableIntStateOf(0) }
    LaunchedEffect(botId, bot.busy, image == null, retryToken) {
        frameTimedOut = false
        if (bot.busy == true && image == null) {
            delay(ComputerPolicy.FRAME_WAIT_TIMEOUT_MS)
            frameTimedOut = true
        }
    }
    val lang = LocalAppStrings.current.lang

    Box(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        val currentImage = image
        if (currentImage != null) {
            Image(
                bitmap = currentImage,
                contentDescription = lang.pick(en = "${bot.name}'s computer", zh = "${bot.name}的电脑"),
                contentScale = ContentScale.Fit,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            val waitingState = ComputerPolicy.waitingState(bot, frameTimedOut)
            Waiting(
                state = waitingState,
                headline = when (waitingState) {
                    ComputerPolicy.WaitingState.TIMED_OUT ->
                        lang.pick(en = "No screen frame received yet", zh = "尚未收到屏幕画面")
                    ComputerPolicy.WaitingState.LOADING -> ComputerPolicy.waitingHeadline(bot, lang)
                    ComputerPolicy.WaitingState.IDLE -> lang.pick(en = ComputerPolicy.waitingHeadline(bot, lang), zh = "待机中")
                },
                explanation = when (waitingState) {
                    ComputerPolicy.WaitingState.TIMED_OUT ->
                        lang.pick(en = "This bot may not have an active screen output right now.", zh = "这个机器人当前可能没有正在输出的屏幕画面。")
                    ComputerPolicy.WaitingState.IDLE ->
                        ComputerPolicy.idleExplanation(lang)
                    ComputerPolicy.WaitingState.LOADING -> null
                },
                retryLabel = lang.pick(en = "Retry", zh = "重试"),
                onRetry = {
                    watch.release()
                    watch.watch(botId)
                    retryToken++
                },
            )
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (showBackButton) {
                Box(
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                        .clickable(onClick = onBack),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = LocalAppStrings.current.backLabel,
                        tint = Color.White,
                        modifier = Modifier
                            .size(32.dp)
                            .background(Color.White.copy(alpha = 0.18f), CircleShape)
                            .padding(6.dp),
                    )
                }
            }
            Text(
                text = bot.name,
                color = Color.White,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = ComputerPolicy.statusLabel(bot, lang),
                style = MaterialTheme.typography.labelLarge,
                color = if (bot.busy == true) {
                    Color(MausPalette.argb("green"))
                } else {
                    Color.White.copy(alpha = 0.6f)
                },
            )
        }

        if (ComputerPolicy.showsCloudDesktop(bot)) {
            Column(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .background(Color.Black.copy(alpha = 0.55f))
                    .padding(horizontal = 18.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                failure?.let {
                    Text(
                        text = it,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                        textAlign = TextAlign.Center,
                    )
                }
                Button(
                    onClick = { confirming = true },
                    enabled = !opening,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (opening) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                        )
                    } else {
                        Text(ComputerPolicy.openDesktop(lang))
                    }
                }
                Text(
                    text = ComputerPolicy.vncNote(lang),
                    style = MaterialTheme.typography.bodySmall,
                    color = Color.White.copy(alpha = 0.6f),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }

    if (confirming) {
        AlertDialog(
            onDismissRequest = { confirming = false },
            title = { Text(ComputerPolicy.confirmTitle(lang)) },
            text = { Text(ComputerPolicy.confirmMessage(lang)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirming = false
                        opening = true
                        failure = null
                        scope.launch {
                            try {
                                // Minted per join, handed straight to the browser
                                // and kept nowhere: no field, no saved state, no
                                // log. The next join asks the harness again.
                                failure = environment.openCloudDesktop(session.cloudDesktop(bot))
                            } catch (error: Throwable) {
                                if (error is kotlinx.coroutines.CancellationException) throw error
                                failure = error.message ?: lang.pick(en = "Could not open the cloud desktop.", zh = "无法打开云桌面。")
                            } finally {
                                opening = false
                            }
                        }
                    },
                ) { Text(lang.pick(en = "Open desktop", zh = "打开桌面")) }
            },
            dismissButton = {
                TextButton(onClick = { confirming = false }) { Text(LocalAppStrings.current.cancel) }
            },
        )
    }
}

@Composable
private fun Waiting(
    state: ComputerPolicy.WaitingState,
    headline: String,
    explanation: String?,
    retryLabel: String,
    onRetry: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize(),
        verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (state == ComputerPolicy.WaitingState.LOADING) {
            CircularProgressIndicator(
                modifier = Modifier.size(24.dp),
                strokeWidth = 2.dp,
                color = Color.White,
            )
        } else {
            Icon(
                painter = painterResource(R.drawable.ic_display),
                contentDescription = null,
                tint = Color.White.copy(alpha = 0.55f),
                modifier = Modifier.size(32.dp),
            )
        }
        Text(
            text = headline,
            style = MaterialTheme.typography.bodyMedium,
            color = Color.White.copy(alpha = 0.7f),
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(horizontal = 32.dp),
        )
        explanation?.let {
            Text(
                text = it,
                style = MaterialTheme.typography.bodyMedium,
                color = Color.White.copy(alpha = 0.45f),
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 32.dp),
            )
        }
        if (state == ComputerPolicy.WaitingState.TIMED_OUT) {
            OutlinedButton(
                onClick = onRetry,
                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.35f)),
            ) {
                Text(
                    text = retryLabel,
                    color = Color.White,
                )
            }
        }
    }
}
