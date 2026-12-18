package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.storage.AppLanguage

/**
 * The three first-run surfaces — the behavioural port of
 * `ios/App/OnboardingViews.swift`.
 *
 * What is ported is the **timing and the routing**: the app says what it is
 * before it asks for anything, offers a way to defer that leads somewhere
 * useful, and explains notifications only once a pairing has made approvals and
 * finished work real. The gradient, the hero avatar, the glass inset and the
 * `DisclosureGroup` are not ported — Material is the right idiom here, and the
 * standing policy is that behaviour mirrors iOS while painting goes native.
 */

/** The sentences these screens are made of, named so a test can look them up. */
object OnboardingCopy {
    const val WELCOME_TITLE = "Take your bots with you"
    const val WELCOME_SUBTITLE =
        "Open chats, approve actions, and send new work from your phone."
    const val WELCOME_CONNECT = "Connect my computer"
    const val NOT_NOW = "Not now"

    const val UNPAIRED_HOME_TITLE = "Connect when you're ready"
    const val UNPAIRED_HOME_BODY =
        "Pair this phone with OpenMausBot to see your chats and respond to your bots."
    const val UNPAIRED_HOME_HINT =
        "On your computer, open OpenMausBot → Settings → Phone."
    const val UNPAIRED_HOME_CONNECT = "Connect computer"

    const val NOTIFICATIONS_TITLE = "Stay in the loop"

    /**
     * The limit is stated here rather than softened, and it is the same sentence
     * Settings shows, from [SettingsPolicy.NOTIFICATIONS_FOOTER]: someone
     * deciding whether to grant this should be told what it can and cannot do
     * before the system sheet appears, not after.
     */
    const val NOTIFICATIONS_BODY = SettingsPolicy.NOTIFICATIONS_FOOTER
    const val NOTIFICATIONS_APPROVALS = "Approvals that are waiting for you"
    const val NOTIFICATIONS_FINISHED = "Finished work and important updates"
    const val NOTIFICATIONS_ENABLE = "Enable notifications"
}

/**
 * First launch. Says what the app is, then offers exactly two answers — and the
 * second one is real: "Not now" leads to [UnpairedHomeScreen], not back here.
 *
 * Nothing on this screen asks the system for anything. That is the whole point
 * of it existing.
 */
@Composable
private fun OnboardingLanguagePicker(
    selected: AppLanguage,
    onSelect: (AppLanguage) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .clip(CircleShape)
            .background(MaterialTheme.colorScheme.surfaceVariant)
            .padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AppLanguage.entries.forEach { lang ->
            val active = lang == selected
            Box(
                modifier = Modifier
                    .clip(CircleShape)
                    .background(if (active) MaterialTheme.colorScheme.surfaceContainerHigh else Color.Transparent)
                    .clickable { onSelect(lang) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
            ) {
                Text(
                    text = lang.displayName,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (active) MaterialTheme.colorScheme.onSurface else secondaryTint,
                )
            }
        }
    }
}

@Composable
fun WelcomeScreen(onConnect: () -> Unit, onSkip: () -> Unit) {
    val prefs = LocalCompanion.current.chatPreferences
    val language by prefs.language.collectAsState()
    val lang = language.ui
    OnboardingLayout(
        actions = {
            Button(onClick = onConnect, modifier = Modifier.fillMaxWidth()) {
                Text(lang.pick(en = OnboardingCopy.WELCOME_CONNECT, ja = "コンピューターに接続", zh = "连接我的电脑"))
            }
            TextButton(onClick = onSkip, modifier = Modifier.fillMaxWidth()) {
                Text(lang.pick(en = OnboardingCopy.NOT_NOW, ja = "あとで", zh = "以后再说"))
            }
        },
    ) {
        OnboardingLanguagePicker(
            selected = language,
            onSelect = { prefs.setLanguage(it) },
        )
        Spacer(Modifier.height(4.dp))
        OnboardingHero(Icons.AutoMirrored.Filled.Send)
        Text(
            text = lang.pick(en = OnboardingCopy.WELCOME_TITLE, ja = "ボットをいつでも手元に", zh = "随身携带你的机器人"),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Text(
            text = lang.pick(
                en = OnboardingCopy.WELCOME_SUBTITLE,
                ja = "スマートフォンからチャットを開き、承認や新しい依頼をすぐに送れます。",
                zh = "在手机上打开对话、批准操作，随时发送新任务。",
            ),
            style = MaterialTheme.typography.bodyLarge,
            color = secondaryTint,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(6.dp))
        Benefit(
            icon = Icons.AutoMirrored.Filled.Send,
            title = lang.pick(en = "Your chats, in your pocket", ja = "PCの会話をそのままポケットに", zh = "你的对话，随身携带"),
            detail = lang.pick(en = "Pick up the same conversations from your computer.", ja = "コンピューターで進めていた会話をそのまま続けられます。", zh = "在手机上接着电脑里的对话。"),
        )
        Benefit(
            icon = Icons.Filled.CheckCircle,
            title = lang.pick(en = "Respond when a bot needs you", ja = "確認が必要なときにすぐ応答", zh = "机器人需要你时，立即回应"),
            detail = lang.pick(en = "Review approvals without going back to your desk.", ja = "デスクに戻らなくても承認リクエストを確認できます。", zh = "不用回到电脑前，也能处理批准请求。"),
        )
        Benefit(
            icon = Icons.Filled.Lock,
            title = lang.pick(en = "Private by design", ja = "プライバシー重視の設計", zh = "隐私优先的设计"),
            detail = lang.pick(en = "You choose which trusted computer this phone connects to.", ja = "信頼できる自分のコンピューターだけを選んで接続します。", zh = "由你决定这部手机连接哪台受信任的电脑。"),
        )
    }
}

/**
 * Where "Not now" leads. A home that is useful without a pairing: it says how to
 * get one, offers the way in, and — the part iOS puts in a toolbar and this puts
 * in a header — reaches Settings, so notifications can be recovered later
 * without first entering a pairing flow the person just declined.
 */
@Composable
fun UnpairedHomeScreen(onConnect: () -> Unit, onOpenSettings: () -> Unit) {
    val prefs = LocalCompanion.current.chatPreferences
    val language by prefs.language.collectAsState()
    val lang = language.ui
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "OpenMausBot",
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.weight(1f).padding(start = 10.dp),
            )
            OnboardingLanguagePicker(
                selected = language,
                onSelect = { prefs.setLanguage(it) },
                modifier = Modifier.padding(end = 6.dp),
            )
            ChromeButton(
                icon = Icons.Filled.Settings,
                contentDescription = lang.pick(en = "Settings", ja = "設定", zh = "设置"),
                onClick = onOpenSettings,
            )
        }
        HorizontalDivider()
        OnboardingLayout(
            actions = {
                Button(onClick = onConnect, modifier = Modifier.fillMaxWidth()) {
                    Text(lang.pick(en = OnboardingCopy.UNPAIRED_HOME_CONNECT, ja = "コンピューターに接続", zh = "连接电脑"))
                }
            },
        ) {
            OnboardingHero(Icons.Filled.Phone)
            Text(
                text = lang.pick(en = OnboardingCopy.UNPAIRED_HOME_TITLE, ja = "準備ができたら接続しましょう", zh = "准备好了再连接"),
                style = MaterialTheme.typography.headlineSmall,
                fontWeight = FontWeight.SemiBold,
                textAlign = TextAlign.Center,
            )
            Text(
                text = lang.pick(
                    en = OnboardingCopy.UNPAIRED_HOME_BODY,
                    ja = "このスマートフォンを OpenMausBot とペアリングすると、チャットやボットへの応答ができます。",
                    zh = "将这部手机与 OpenMausBot 配对后，就能查看对话并回应你的机器人。",
                ),
                style = MaterialTheme.typography.bodyLarge,
                color = secondaryTint,
                textAlign = TextAlign.Center,
            )
            Text(
                text = lang.pick(
                    en = OnboardingCopy.UNPAIRED_HOME_HINT,
                    ja = "PC側で「OpenMausBot → 設定 → デバイス」を開いてください。",
                    zh = "在电脑上打开 OpenMausBot → 设置 → 手机。",
                ),
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
                textAlign = TextAlign.Center,
            )
        }
    }
}

/**
 * The only screen in this app that asks for the notification permission, and it
 * is reached only after a first pairing has committed.
 *
 * Both buttons end the step: [onEnable] fires the system prompt through the one
 * object allowed to fire it, and "Not now" declines without one. Either way the
 * step is answered once — see the marker's lifecycle in
 * [com.openmausbot.companion.core.NotificationOnboardingPolicy].
 */
@Composable
fun NotificationOnboardingScreen(
    enabling: Boolean,
    onEnable: () -> Unit,
    onSkip: () -> Unit,
) {
    val language by LocalCompanion.current.chatPreferences.language.collectAsState()
    val lang = language.ui
    OnboardingLayout(
        actions = {
            Button(
                onClick = onEnable,
                enabled = !enabling,
                modifier = Modifier.fillMaxWidth(),
            ) {
                if (enabling) {
                    CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                } else {
                    Text(lang.pick(en = OnboardingCopy.NOTIFICATIONS_ENABLE, ja = "通知を有効にする", zh = "开启通知"))
                }
            }
            TextButton(
                onClick = onSkip,
                enabled = !enabling,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(lang.pick(en = OnboardingCopy.NOT_NOW, ja = "あとで", zh = "以后再说"))
            }
        },
    ) {
        OnboardingHero(Icons.Filled.Notifications)
        Text(
            text = lang.pick(en = OnboardingCopy.NOTIFICATIONS_TITLE, ja = "大事な更新を見逃さない", zh = "不错过重要动态"),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
        )
        Text(
            text = lang.pick(
                en = OnboardingCopy.NOTIFICATIONS_BODY,
                ja = "アプリが接続中またはバックグラウンド維持中に、ボットの完了や承認待ちをお知らせします。",
                zh = "MausBot 保持连接期间，批准请求和完成的工作会显示出来，包括短暂切到后台后补发的消息。应用关闭后的推送需要单独的推送中继版本，目前尚未提供。",
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(6.dp))
        Benefit(
            icon = Icons.Filled.CheckCircle,
            title = lang.pick(en = OnboardingCopy.NOTIFICATIONS_APPROVALS, ja = "あなたの承認を待っている操作", zh = "等待你批准的操作"),
            detail = null,
        )
        Benefit(
            icon = Icons.AutoMirrored.Filled.Send,
            title = lang.pick(en = OnboardingCopy.NOTIFICATIONS_FINISHED, ja = "完了した作業と重要な更新", zh = "已完成的工作和重要更新"),
            detail = null,
        )
    }
}

/** Scrolling body, actions pinned to the bottom — the same frame for all three. */
@Composable
private fun OnboardingLayout(
    actions: @Composable () -> Unit,
    content: @Composable () -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 28.dp, vertical = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterVertically),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            content()
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            actions()
        }
    }
}

/**
 * A tinted disc behind one glyph. iOS draws a hero mascot here; Android draws
 * the shape Material draws, which is this.
 */
@Composable
private fun OnboardingHero(icon: ImageVector) {
    Surface(
        color = MaterialTheme.colorScheme.secondaryContainer,
        shape = CircleShape,
        modifier = Modifier.size(104.dp),
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSecondaryContainer,
                modifier = Modifier.size(44.dp),
            )
        }
    }
}

@Composable
private fun Benefit(icon: ImageVector, title: String, detail: String?) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(24.dp),
        )
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )
            detail?.let {
                Text(text = it, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
            }
        }
    }
}
