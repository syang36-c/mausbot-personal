package com.openmausbot.companion.ui

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.ClaudeUpdateResult
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val UPDATE_COMMAND = "claude update"
private const val UPDATE_CLIP_LABEL = "Claude Code update command"

/** Where the card is. Port of `Phase` in `src/components/ClaudeUpdatePrompt.tsx`. */
sealed interface ClaudeUpdatePhase {
    data object Ask : ClaudeUpdatePhase
    data object Updating : ClaudeUpdatePhase
    data class Updated(val version: String) : ClaudeUpdatePhase
    data object Manual : ClaudeUpdatePhase
    data class Failed(val error: String) : ClaudeUpdatePhase
}

/**
 * Offered under a failed turn whose Claude Code is too old for the model.
 * The computer runs Claude Code's own updater for [instanceId] (the harness
 * refuses while another Claude turn is running, in words meant for a
 * person), or the person takes the command and runs it themselves. Either
 * way the failed message is not resent, so every ending says to send it again.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ClaudeUpdateCard(messageId: String, instanceId: String) {
    val lang = LocalAppStrings.current.lang
    val session = LocalCompanion.current.session
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboard.current
    var phase by remember(messageId) { mutableStateOf<ClaudeUpdatePhase>(ClaudeUpdatePhase.Ask) }
    var copied by remember(messageId) { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) {
            delay(1_200)
            copied = false
        }
    }

    fun update() {
        if (phase == ClaudeUpdatePhase.Updating) return
        phase = ClaudeUpdatePhase.Updating
        scope.launch {
            phase = when (val result = session.updateClaude(instanceId)) {
                is ClaudeUpdateResult.Updated -> ClaudeUpdatePhase.Updated(result.version)
                is ClaudeUpdateResult.Failed -> ClaudeUpdatePhase.Failed(result.message)
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(secondaryTint.copy(alpha = 0.13f), RoundedCornerShape(22.dp))
            .padding(16.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        when (val current = phase) {
            ClaudeUpdatePhase.Ask -> {
                Text(
                    "This model needs a newer Claude Code. I can update Claude for you.",
                    style = MaterialTheme.typography.bodyMedium,
                )
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Button(onClick = ::update) { Text(lang.pick(en = "Update Claude for me", ja = "Claude を自動更新", zh = "帮我更新 Claude")) }
                    TextButton(onClick = { phase = ClaudeUpdatePhase.Manual }) {
                        Text(lang.pick(en = "I'll do it myself", ja = "自分で更新する", zh = "我自己来更新"))
                    }
                }
            }
            ClaudeUpdatePhase.Updating -> Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CircularProgressIndicator(
                    strokeWidth = 1.5.dp,
                    modifier = Modifier.size(14.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    "Updating Claude Code… this can take a minute.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                )
            }
            is ClaudeUpdatePhase.Updated -> Row(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                val green = Color(MausPalette.argb("green"))
                Icon(Icons.Filled.Check, contentDescription = null, tint = green, modifier = Modifier.size(16.dp))
                Text(
                    "Claude updated — ${current.version}. Send your message again.",
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            ClaudeUpdatePhase.Manual, is ClaudeUpdatePhase.Failed -> {
                if (current is ClaudeUpdatePhase.Failed) {
                    SelectionContainer {
                        Text(current.error, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                    }
                }
                Text(
                    "Run this in Terminal on your computer, then send your message again:",
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(secondaryTint.copy(alpha = 0.08f), RoundedCornerShape(10.dp))
                        .padding(start = 12.dp, end = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    SelectionContainer(modifier = Modifier.weight(1f)) {
                        Text(UPDATE_COMMAND, style = MaterialTheme.typography.bodyMedium, fontFamily = FontFamily.Monospace)
                    }
                    TextButton(
                        onClick = {
                            scope.launch {
                                // "Copied" once the clipboard has it: `setClipEntry` suspends.
                                clipboard.setClipEntry(
                                    ClipEntry(ClipData.newPlainText(UPDATE_CLIP_LABEL, UPDATE_COMMAND)),
                                )
                                copied = true
                            }
                        },
                    ) { Text(if (copied) "Copied" else "Copy", fontWeight = FontWeight.Medium) }
                }
                if (current is ClaudeUpdatePhase.Failed) {
                    Button(onClick = ::update) { Text(lang.pick(en = "Try updating again", ja = "もう一度更新を試す", zh = "重新尝试更新")) }
                }
            }
        }
    }
}
