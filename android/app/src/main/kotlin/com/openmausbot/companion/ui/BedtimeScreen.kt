package com.openmausbot.companion.ui

import android.graphics.Color as SystemColor
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.UiLanguage

/** All there is of the app in [com.openmausbot.companion.lifecycle.SleepHours]. Dark in either theme, for tired eyes. */
@Composable
internal fun BedtimeScreen(lang: UiLanguage) {
    val activity = LocalContext.current as? ComponentActivity
    LaunchedEffect(activity) {
        val bars = SystemBarStyle.dark(SystemColor.TRANSPARENT)
        activity?.enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    }
    CompanionTheme(darkTheme = true) {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(
                modifier = Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
            ) {
                MausAvatar(color = "blue", size = 144.dp, state = MausState.DROWSY)
                Text(
                    text = lang.pick(en = "Time to sleep", zh = "该睡觉了"),
                    style = MaterialTheme.typography.headlineLarge,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center,
                )
                Text(
                    text = lang.pick(
                        en = "Put the phone down. MausBot opens again at 8:00 in the morning, Beijing time.",
                        zh = "放下手机，早点休息。\nMausBot 早上 8:00（北京时间）再打开。",
                    ),
                    style = MaterialTheme.typography.bodyLarge,
                    color = secondaryTint,
                    textAlign = TextAlign.Center,
                )
                Text(
                    text = lang.pick(
                        en = "Your bots keep working, and the reminders you set still ring.",
                        zh = "机器人会继续干活，你自己定的提醒照常响。",
                    ),
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}
