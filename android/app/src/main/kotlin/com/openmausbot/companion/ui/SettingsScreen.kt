package com.openmausbot.companion.ui

import android.Manifest
import android.content.ClipData
import android.content.Intent
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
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
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.ActivityDetail
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.SseDiagnostics
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.storage.AppLanguage
import com.openmausbot.companion.storage.AppThemeMode
import com.openmausbot.companion.storage.ChatFontSize
import com.openmausbot.companion.storage.ConnectorToolKind
import com.openmausbot.companion.storage.DeviceConnectorPreferences
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * What little the phone gets to configure — the port of
 * `ios/App/SettingsView.swift`.
 *
 * Almost nothing, on purpose: Phone settings, API keys and pairing all live
 * on the computer, because losing the phone must not mean losing the ability to
 * lock it out (§13). This is a status page with an unpair button.
 *
 * It is also the screen the unpaired home reaches, which is why both actions are
 * optional. `SettingsView(onConnect:)` in `ios/App/SettingsView.swift` does the
 * same thing: someone who answered "Not now" can still get to notifications
 * without first entering the connection flow they just declined, and the parts
 * that need a pairing — routines, unpairing, the address — are simply not there
 * to be pressed.
 */
@Composable
fun SettingsScreen(
    onBack: () -> Unit,
    onOpenRoutines: (() -> Unit)? = null,
    onOpenConnectedApps: (() -> Unit)? = null,
    /** Offered instead of the computer's details when there is no pairing. */
    onConnect: (() -> Unit)? = null,
    /** False in the right pane of a wide layout, where the roster is the way back. */
    showBackButton: Boolean = true,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val connection by session.connection.collectAsState()
    val connections by session.connections.collectAsState()
    val status by session.status.collectAsState()
    val notifications by environment.notifications.access.collectAsState()
    val activityDetail by environment.chatPreferences.activityDetail.collectAsState()
    val language by environment.chatPreferences.language.collectAsState()
    val sendOnlyWithShiftEnter by environment.chatPreferences.sendOnlyWithShiftEnter.collectAsState()
    val strings = remember(language) { AppStrings.forLanguage(language) }
    val lang = language.ui
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboard.current
    val haptics = rememberHaptics()

    var searchQuery by remember { mutableStateOf("") }
    fun matches(vararg keywords: String): Boolean {
        val q = searchQuery.trim()
        if (q.isEmpty()) return true
        return keywords.any { it.contains(q, ignoreCase = true) }
    }

    var editingAddress by remember { mutableStateOf(false) }
    var addressText by remember { mutableStateOf("") }
    var addressError by remember { mutableStateOf<String?>(null) }
    var showingFullAddress by remember { mutableStateOf(false) }
    var addressCopied by remember { mutableStateOf(false) }
    var reconnecting by remember { mutableStateOf(false) }
    var confirmingUnpair by remember { mutableStateOf(false) }
    var pendingComputerRemoval by remember { mutableStateOf<Connection?>(null) }
    var choosingActivity by remember { mutableStateOf(false) }
    var editingQuickReplies by remember { mutableStateOf(false) }
    var streamDiagnostics by remember { mutableStateOf(SseDiagnostics.snapshot()) }
    // The diagnostics object is process-wide and has no flow of its own; while
    // this screen is started its count has to stay live, and the loop stops
    // when the app goes to the background, exactly like the roster's ticks.
    val lifecycleOwner = LocalLifecycleOwner.current
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                streamDiagnostics = SseDiagnostics.snapshot()
                delay(STREAM_DIAGNOSTICS_REFRESH_MILLIS)
            }
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 10.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showBackButton) HeaderBackButton(onBack)
            Text(strings.settings, style = MaterialTheme.typography.titleMedium)
        }
        OutlinedTextField(
            value = searchQuery,
            onValueChange = { searchQuery = it },
            placeholder = { Text(strings.searchSettings) },
            leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, modifier = Modifier.size(18.dp)) },
            singleLine = true,
            shape = RoundedCornerShape(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 6.dp),
        )
        HorizontalDivider()

        Column(
            modifier = Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            if (connection != null && matches(strings.atAGlance, strings.devices, strings.notifications, strings.language, "language", "日本語", "english", "简体中文", "中文", "chinese")) {
                SettingsSection(strings.atAGlance) {
                    SettingsRow(strings.devices, strings.pairedCount(connections.size))
                    SettingsRow(strings.notifications, localizedNotificationStatus(notifications, lang))
                    LanguageSelectorRow(
                        label = strings.language,
                        selected = language,
                        onSelect = { environment.chatPreferences.setLanguage(it) },
                    )
                }
            }

            if (matches(strings.thisComputer, strings.name, strings.connection, strings.address, "computer", "pair")) {
            SettingsSection(strings.thisComputer) {
                val bound = connection
                if (bound != null) {
                    val address = SettingsPolicy.addressText(bound)
                    SettingsRow(strings.name, bound.name)
                    AddressRow(
                        label = strings.address,
                        address = address,
                        expanded = showingFullAddress,
                        copied = addressCopied,
                        lang = lang,
                        onToggle = { showingFullAddress = !showingFullAddress },
                        onCopy = {
                            scope.launch {
                                clipboard.setClipEntry(
                                    ClipEntry(ClipData.newPlainText(ADDRESS_CLIP_LABEL, address)),
                                )
                                addressCopied = true
                                delay(COPIED_LABEL_MILLIS)
                                addressCopied = false
                            }
                        },
                    )
                    // The stored address can simply go stale. Editing it here
                    // keeps the pairing and its token (§7).
                    SettingsButton(strings.editAddress) {
                        addressText = address
                        addressError = null
                        editingAddress = true
                    }
                } else if (onConnect != null) {
                    SettingsButton(strings.connectComputer, onClick = onConnect)
                }
                SettingsRow(strings.connection, localizedConnectionStatus(status, lang))
                if (streamDiagnostics.totalFailures > 0) {
                    val lastFailure = streamDiagnostics.recent.lastOrNull()
                    val detail = lastFailure?.let {
                        "${it.kind ?: lang.pick(en = "unknown", ja = "不明", zh = "未知")} / ${it.errorType}"
                    }
                    SettingsRow(
                        lang.pick(en = "Stream diagnostics", ja = "ストリーム診断", zh = "数据流诊断"),
                        when (lang) {
                            UiLanguage.JA -> "${streamDiagnostics.totalFailures} 件" + (detail?.let { "（$it）" } ?: "")
                            UiLanguage.EN -> "${streamDiagnostics.totalFailures} failed" + (detail?.let { " ($it)" } ?: "")
                            UiLanguage.ZH -> "${streamDiagnostics.totalFailures} 次失败" + (detail?.let { "（${it}）" } ?: "")
                        },
                    )
                }
                if (bound != null) {
                    SettingsButton(strings.connectAnotherComputer) {
                        haptics.play(TactileAction.CONNECT_ANOTHER_COMPUTER)
                        session.beginPairing()
                    }
                }
            }
            }

            val otherComputers = connections.filter { it.id != connection?.id }
            if (otherComputers.isNotEmpty() && matches(strings.otherComputers, "switch", "remove")) {
                SettingsSection(strings.otherComputers) {
                    otherComputers.forEach { computer ->
                        SettingsButton(lang.pick(en = "Use ${computer.name}", ja = "${computer.name} に切り替え", zh = "切换到 ${computer.name}")) {
                            haptics.play(TactileAction.SWITCH_COMPUTER)
                            session.switchComputer(computer.id)
                        }
                        SettingsButton(
                            lang.pick(en = "Remove ${computer.name}", ja = "${computer.name} を削除", zh = "移除 ${computer.name}"),
                            destructive = true,
                        ) {
                            pendingComputerRemoval = computer
                        }
                    }
                }
            }

            if (connection != null && matches(strings.troubleshooting, strings.tryReconnecting, "reconnect")) {
                SettingsSection(strings.troubleshooting) {
                    Footnote(troubleshootingText(status, language))
                    SettingsButton(
                        text = strings.tryReconnecting,
                        enabled = !reconnecting,
                        trailing = {
                            if (reconnecting) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(16.dp),
                                    strokeWidth = 2.dp,
                                )
                            }
                        },
                    ) {
                        scope.launch {
                            reconnecting = true
                            // Waits until the stream leaves connecting (or 10s),
                            // so the spinner means what it appears to mean.
                            session.refresh()
                            reconnecting = false
                        }
                    }
                }
            }

            if (matches(strings.notifications, "notification")) {
                SettingsSection(strings.notifications) {
                    SettingsRow(
                        lang.pick(en = "Status", ja = "状態", zh = "状态"),
                        localizedNotificationStatus(notifications, lang),
                    )
                    if (NotificationPermissionController.buttonEnabled(notifications)) {
                        SettingsButton(
                            text = localizedNotificationButton(notifications, lang),
                            onClick = environment.notifications::act,
                        )
                    }
                }
            }

            if (matches(strings.backgroundConnection, strings.alwaysOn, "background")) {
                SettingsSection(strings.backgroundConnection) {
                    val alwaysOnEnabled by environment.alwaysOnEnabled.collectAsState()
                    SettingsRow(
                        lang.pick(en = "Status", ja = "状態", zh = "状态"),
                        if (alwaysOnEnabled) strings.alwaysOn else strings.onlyWhileOpen,
                    )
                    SettingsButton(
                        text = if (alwaysOnEnabled) strings.turnOff else strings.turnOn,
                        onClick = environment.onToggleAlwaysOn,
                    )
                }
            }

            if (matches(strings.chatAndDisplay, strings.activityDetail, strings.quickReplies, strings.showProviderIcons, strings.sendOnlyWithShiftEnter, "chat", "provider", "shift", "enter", "送信")) {
                val ctx = LocalContext.current
                LaunchedEffect(ctx) { UiPreferences.init(ctx) }
                val showProviderIcons by UiPreferences.showProviderIcons.collectAsState()
                val themeMode by environment.chatPreferences.themeMode.collectAsState()
                val chatFontSize by environment.chatPreferences.chatFontSize.collectAsState()
                SettingsSection(strings.chatAndDisplay) {
                    SegmentedSelectorRow(
                        label = lang.pick(en = "Theme", ja = "テーマ", zh = "主题"),
                        options = AppThemeMode.entries,
                        selected = themeMode,
                        labelOf = { mode ->
                            when (mode) {
                                AppThemeMode.SYSTEM -> lang.pick(en = "System", ja = "システム", zh = "跟随系统")
                                AppThemeMode.LIGHT -> lang.pick(en = "Light", ja = "ライト", zh = "浅色")
                                AppThemeMode.DARK -> lang.pick(en = "Dark", ja = "ダーク", zh = "深色")
                            }
                        },
                        onSelect = { environment.chatPreferences.setThemeMode(it) },
                    )
                    SegmentedSelectorRow(
                        label = lang.pick(en = "Text size", ja = "文字サイズ", zh = "字号"),
                        options = ChatFontSize.entries,
                        selected = chatFontSize,
                        labelOf = { size ->
                            when (size) {
                                ChatFontSize.SMALL -> lang.pick(en = "S", ja = "小", zh = "小")
                                ChatFontSize.MEDIUM -> lang.pick(en = "M", ja = "中", zh = "中")
                                ChatFontSize.LARGE -> lang.pick(en = "L", ja = "大", zh = "大")
                            }
                        },
                        onSelect = { environment.chatPreferences.setChatFontSize(it) },
                    )
                    SettingsRow(strings.activityDetail, localizedActivityLabel(activityDetail, lang))
                    SettingsButton(strings.changeActivityDetail) { choosingActivity = true }
                    SettingsButton(strings.quickReplies) { editingQuickReplies = true }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = strings.showProviderIcons,
                            style = MaterialTheme.typography.bodyLarge,
                            color = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.weight(1f),
                        )
                        Switch(
                            checked = showProviderIcons,
                            onCheckedChange = { UiPreferences.setShowProviderIcons(ctx, it) },
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 20.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(
                            modifier = Modifier.weight(1f),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = strings.sendOnlyWithShiftEnter,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                            Text(
                                text = strings.sendOnlyWithShiftEnterCaption,
                                style = MaterialTheme.typography.bodySmall,
                                color = secondaryTint,
                            )
                        }
                        Switch(
                            checked = sendOnlyWithShiftEnter,
                            onCheckedChange = { environment.chatPreferences.setSendOnlyWithShiftEnter(it) },
                        )
                    }
                }
            }

            // Routine schedules live on the computer this phone is bound to.
            // With no binding there is nothing to schedule against, so the row
            // is absent rather than present and dead.
            if ((onOpenRoutines != null || onOpenConnectedApps != null) &&
                matches(strings.workspace, strings.threadsAndRoutines, strings.connectedApps, "apps", "routines")
            ) {
                SettingsSection(strings.workspace) {
                    onOpenRoutines?.let { openRoutines ->
                        SettingsButton(
                            text = strings.threadsAndRoutines,
                            icon = R.drawable.ic_schedule,
                            onClick = openRoutines,
                        )
                    }
                    onOpenConnectedApps?.let { openConnectedApps ->
                        SettingsButton(
                            text = strings.connectedApps,
                            onClick = openConnectedApps,
                        )
                    }
                }
            }

            if (matches(
                    "Android",
                    "connector",
                    "コネクタ",
                    "calendar",
                    "カレンダー",
                    "contacts",
                    "連絡先",
                    "notifications",
                    "通知",
                    "phone",
                    "電話",
                    "dial",
                    "発信",
                    "日历",
                    "通讯录",
                    "通知",
                    "电话",
                    "拨号",
                )
            ) {
                val context = LocalContext.current
                val connectorPrefs = remember(context, environment.deviceConnectorPreferences) {
                    environment.deviceConnectorPreferences ?: DeviceConnectorPreferences(context)
                }
                AndroidConnectorSection(
                    lang = lang,
                    preferences = connectorPrefs,
                    permissions = environment.permissions,
                )
            }

            if (connection != null && matches(strings.unpairPhone, strings.removeComputer, "unpair")) {
                SettingsSection(null) {
                    SettingsButton(
                        text = if (connections.size > 1) strings.removeComputer else strings.unpairPhone,
                        destructive = true,
                    ) { confirmingUnpair = true }
                }
            }

            if (matches(strings.aboutApp, strings.language, "version", "not here", "language", "日本語", "english", "简体中文", "中文", "chinese")) {
                val context = LocalContext.current
                val versionName = remember(context) {
                    runCatching {
                        context.packageManager.getPackageInfo(context.packageName, 0).versionName
                    }.getOrNull() ?: "0.7.0"
                }
                SettingsSection(strings.aboutApp) {
                    if (connection == null) {
                        LanguageSelectorRow(
                            label = strings.language,
                            selected = language,
                            onSelect = { environment.chatPreferences.setLanguage(it) },
                        )
                    }
                    SettingsRow("OpenMausBot Android", "$versionName (${context.packageName})")
                    if (ShortcutManagerCompat.isRequestPinShortcutSupported(context)) {
                        val bots by environment.session.state.collectAsState()
                        val chiefName = bots.bots.firstOrNull { it.chiefOfStaff == true }?.name
                        SettingsButton(
                            text = lang.pick(
                                en = "Add Chief of Staff call shortcut",
                                ja = "ホーム画面に秘書への通話ショートカットを追加",
                                zh = "将总协调机器人的通话快捷方式添加到主屏幕",
                            ),
                        ) {
                            pinChiefCallShortcut(context, chiefName, lang)
                        }
                    }
                    Footnote(
                        lang.pick(
                            en = SettingsPolicy.NOT_HERE,
                            ja = "モデルや API キー、音声・通話設定、端末のペアリング解除（無効化）はコンピューター側の OpenMausBot で管理します。",
                            zh = "模型、API 密钥、语音和通话设置，以及设备的解除配对（停用），都在电脑上的 OpenMausBot 里管理。",
                        ),
                    )
                }
            }
        }
    }

    if (editingAddress) {
        AlertDialog(
            onDismissRequest = { editingAddress = false },
            title = { Text(strings.editAddress) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        lang.pick(
                            en = SettingsPolicy.EDIT_ADDRESS_MESSAGE,
                            ja = "ペアリング済みのコンピューターの新しいアドレスを入力してください。",
                            zh = "请输入已配对电脑的新地址。",
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    OutlinedTextField(
                        value = addressText,
                        onValueChange = {
                            addressText = it
                            addressError = null
                        },
                        placeholder = { Text("https://mac.example or 192.168.1.42:8810") },
                        singleLine = true,
                        isError = addressError != null,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                        modifier = Modifier.fillMaxWidth(),
                    )
                    addressError?.let {
                        Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        if (session.updateAddress(addressText)) {
                            editingAddress = false
                        } else {
                            addressError = lang.pick(
                                en = AddressEdit.INVALID,
                                ja = "有効なアドレスを入力してください。",
                                zh = "请输入有效的地址。",
                            )
                        }
                    },
                ) { Text(strings.save) }
            },
            dismissButton = {
                TextButton(onClick = { editingAddress = false }) { Text(strings.cancel) }
            },
        )
    }

    if (confirmingUnpair) {
        AlertDialog(
            onDismissRequest = { confirmingUnpair = false },
            title = {
                Text(
                    if (connections.size > 1) {
                        lang.pick(
                            en = "Remove ${connection?.name}?",
                            ja = "「${connection?.name}」を削除しますか？",
                            zh = "要移除“${connection?.name}”吗？",
                        )
                    } else {
                        lang.pick(
                            en = SettingsPolicy.UNPAIR_CONFIRM_TITLE,
                            ja = "この端末のペアリングを解除しますか？",
                            zh = "要解除这台手机的配对吗？",
                        )
                    },
                )
            },
            text = {
                Text(
                    if (connections.size > 1) {
                        lang.pick(
                            en = "This removes the saved connection from this phone only. Another saved computer will stay available.",
                            ja = "この端末に保存されている接続情報のみを削除します。他の保存済みコンピューターは引き続き利用できます。",
                            zh = "只会删除这台手机上保存的连接信息，其他已保存的电脑仍可使用。",
                        )
                    } else {
                        lang.pick(
                            en = SettingsPolicy.UNPAIR_CONFIRM_MESSAGE,
                            ja = "この端末から接続情報とトークンを削除します。再度利用するにはペアリングが必要です。",
                            zh = "重新连接时需要新的配对码。",
                        )
                    },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmingUnpair = false
                        session.signOut()
                    },
                ) {
                    Text(
                        text = if (connections.size > 1) {
                            lang.pick(en = "Remove", ja = "削除", zh = "移除")
                        } else {
                            lang.pick(en = "Unpair", ja = "解除", zh = "解除配对")
                        },
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmingUnpair = false }) { Text(strings.cancel) }
            },
        )
    }

    pendingComputerRemoval?.let { computer ->
        AlertDialog(
            onDismissRequest = { pendingComputerRemoval = null },
            title = { Text(lang.pick(en = "Remove ${computer.name}?", ja = "「${computer.name}」を削除しますか？", zh = "要移除“${computer.name}”吗？")) },
            text = {
                Text(
                    lang.pick(
                        en = "This removes the saved connection from this phone only.",
                        ja = "この端末に保存されている接続情報のみを削除します。",
                        zh = "只会删除这台手机上保存的连接信息。",
                    ),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingComputerRemoval = null
                        session.forgetConnection(computer.id)
                    },
                ) { Text(lang.pick(en = "Remove", ja = "削除", zh = "移除"), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingComputerRemoval = null }) { Text(strings.cancel) }
            },
        )
    }

    if (choosingActivity) {
        AlertDialog(
            onDismissRequest = { choosingActivity = false },
            title = { Text(strings.activityDetail) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    ActivityDetail.entries.forEach { detail ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = MIN_TOUCH_TARGET)
                                .selectable(
                                    selected = detail == activityDetail,
                                    role = Role.RadioButton,
                                    onClick = {
                                        environment.chatPreferences.setActivityDetail(detail)
                                        choosingActivity = false
                                    },
                                )
                                .padding(vertical = 6.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            RadioButton(selected = detail == activityDetail, onClick = null)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(localizedActivityLabel(detail, lang), textAlign = TextAlign.Start)
                                Text(localizedActivityCaption(detail, lang), style = MaterialTheme.typography.bodySmall, color = secondaryTint)
                            }
                        }
                    }
                }
            },
            confirmButton = {},
            dismissButton = { TextButton(onClick = { choosingActivity = false }) { Text(strings.cancel) } },
        )
    }

    if (editingQuickReplies) {
        QuickRepliesEditor(
            preferences = environment.chatPreferences,
            onDismiss = { editingQuickReplies = false },
        )
    }
}

@Composable
private fun SettingsSection(title: String?, content: @Composable () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        title?.let {
            Text(
                text = it,
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
        }
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerLow)
                .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(16.dp))
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            content()
        }
    }
}

@Composable
private fun <T> SegmentedSelectorRow(
    label: String,
    options: List<T>,
    selected: T,
    labelOf: (T) -> String,
    onSelect: (T) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            options.forEach { option ->
                val isSelected = option == selected
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            if (isSelected) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.surfaceContainerHighest,
                        )
                        .clickable { onSelect(option) }
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = labelOf(option),
                        style = MaterialTheme.typography.labelMedium,
                        color = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
    }
}

@Composable
private fun LanguageSelectorRow(
    label: String,
    selected: AppLanguage,
    onSelect: (AppLanguage) -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        Row(
            modifier = Modifier
                .clip(RoundedCornerShape(10.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHighest)
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            AppLanguage.entries.forEach { lang ->
                val isSelected = lang == selected
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            if (isSelected) MaterialTheme.colorScheme.primary
                            else MaterialTheme.colorScheme.surfaceContainerHighest,
                        )
                        .clickable { onSelect(lang) }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = lang.displayName,
                        style = MaterialTheme.typography.labelMedium,
                        color = if (isSelected) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingsRow(label: String, value: String) {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        Text(
            text = value,
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.End,
            modifier = Modifier
                .weight(1f)
                .padding(start = 12.dp),
        )
    }
}

/**
 * The address, short enough to read at a glance and long enough to copy — the
 * port of the connection details in `ios/App/SettingsView.swift:346-371`.
 */
@Composable
private fun AddressRow(
    label: String,
    address: String,
    expanded: Boolean,
    copied: Boolean,
    lang: UiLanguage,
    onToggle: () -> Unit,
    onCopy: () -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        if (expanded) {
            // Selectable, because the reason to show it in full is to take it away.
            SelectionContainer {
                Text(
                    text = address,
                    style = MaterialTheme.typography.bodyMedium,
                    fontFamily = FontFamily.Monospace,
                    color = secondaryTint,
                )
            }
        } else {
            Text(
                text = shortenedAddress(address),
                style = MaterialTheme.typography.bodyMedium,
                fontFamily = FontFamily.Monospace,
                color = secondaryTint,
                maxLines = 1,
                overflow = TextOverflow.MiddleEllipsis,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            TextButton(onClick = onToggle) {
                Text(
                    if (expanded) {
                        lang.pick(en = "Hide full address", ja = "アドレスを折りたたむ", zh = "收起完整地址")
                    } else {
                        lang.pick(en = "Show full address", ja = "全アドレスを表示", zh = "显示完整地址")
                    },
                )
            }
            TextButton(onClick = onCopy) {
                Text(
                    if (copied) {
                        lang.pick(en = "Copied", ja = "コピー済み", zh = "已复制")
                    } else {
                        lang.pick(en = "Copy", ja = "コピー", zh = "复制")
                    },
                )
            }
        }
    }
}

@Composable
private fun SettingsButton(
    text: String,
    enabled: Boolean = true,
    destructive: Boolean = false,
    icon: Int? = null,
    /** Drawn at the end of the row — a progress indicator while one is running. */
    trailing: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    val tint = if (destructive) {
        MaterialTheme.colorScheme.error
    } else {
        MaterialTheme.colorScheme.primary
    }
    TextButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = MIN_TOUCH_TARGET),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            icon?.let {
                Icon(
                    painter = painterResource(it),
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier.size(20.dp),
                )
            }
            Text(
                text = text,
                modifier = Modifier.weight(1f),
                textAlign = TextAlign.Start,
                color = tint,
            )
            trailing?.invoke()
        }
    }
}

@Composable
private fun Footnote(text: String) {
    Text(text = text, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
}

private const val ADDRESS_CLIP_LABEL = "OpenMausMobile computer address"

/** Long enough for "Copied" to be read, short enough not to linger (iOS `:363-367`). */
private const val COPIED_LABEL_MILLIS = 2_000L

/** How often an open Settings screen re-reads the process-wide stream diagnostics. */
private const val STREAM_DIAGNOSTICS_REFRESH_MILLIS = 1_000L
/**
 * What the Troubleshooting section says before offering to reconnect — the port
 * of `ConnectionSecurityView.troubleshootingText` (`ios/App/SettingsView.swift:445-458`).
 */
internal fun troubleshootingText(
    status: Session.Status,
    language: AppLanguage = AppLanguage.EN,
): String = when (language) {
    AppLanguage.JA -> when (status) {
        Session.Status.Live -> "このコンピューターは正常に接続されています。"
        Session.Status.Connecting -> "保存済みの接続先へ自動的に再接続しています。"
        Session.Status.Unauthorized -> "この端末はコンピューター側から解除されました。再度ペアリングしてください。"
        Session.Status.Unpaired -> "この端末はコンピューターとペアリングされていません。"
        is Session.Status.Offline -> status.message
    }
    AppLanguage.EN -> when (status) {
        Session.Status.Live -> "This computer is connected and responding normally."
        Session.Status.Connecting -> "OpenMausBot is trying the saved connection automatically."
        Session.Status.Unauthorized -> "This phone was removed from the computer. Pair it again to reconnect."
        Session.Status.Unpaired -> "This phone is not paired with a computer."
        is Session.Status.Offline -> status.message
    }
    AppLanguage.ZH -> when (status) {
        Session.Status.Live -> "这台电脑已连接，运行正常。"
        Session.Status.Connecting -> "OpenMausBot 正在自动尝试已保存的连接。"
        Session.Status.Unauthorized -> "这台手机已被电脑移除。请重新配对以恢复连接。"
        Session.Status.Unpaired -> "这台手机尚未与电脑配对。"
        is Session.Status.Offline -> status.message
    }
}

private fun localizedConnectionStatus(status: Session.Status, lang: UiLanguage): String = when (lang) {
    UiLanguage.EN -> SettingsPolicy.statusText(status)
    UiLanguage.JA -> when (status) {
        Session.Status.Live -> "接続済み"
        Session.Status.Connecting -> "接続中…"
        Session.Status.Unauthorized -> "ペアリング解除済み"
        Session.Status.Unpaired -> "未接続"
        is Session.Status.Offline -> "オフライン"
    }
    UiLanguage.ZH -> when (status) {
        Session.Status.Live -> "已连接"
        Session.Status.Connecting -> "正在连接…"
        Session.Status.Unauthorized -> "已在电脑上解除配对"
        Session.Status.Unpaired -> "未配对"
        is Session.Status.Offline -> "离线"
    }
}

private fun localizedNotificationStatus(access: NotificationAccess, lang: UiLanguage): String = when (lang) {
    UiLanguage.EN -> NotificationPermissionController.statusText(access)
    UiLanguage.JA -> when (access) {
        NotificationAccess.GRANTED -> "許可済み"
        NotificationAccess.ASKABLE -> "未許可"
        NotificationAccess.BLOCKED -> "システム設定でオフ"
    }
    UiLanguage.ZH -> when (access) {
        NotificationAccess.GRANTED -> "已允许"
        NotificationAccess.ASKABLE -> "未允许"
        NotificationAccess.BLOCKED -> "已在系统设置中关闭"
    }
}

private fun localizedNotificationButton(access: NotificationAccess, lang: UiLanguage): String = when (lang) {
    UiLanguage.EN -> NotificationPermissionController.buttonText(access)
    UiLanguage.JA -> when (access) {
        NotificationAccess.GRANTED -> "許可済み"
        NotificationAccess.ASKABLE -> "通知を許可"
        NotificationAccess.BLOCKED -> "システム設定を開く"
    }
    UiLanguage.ZH -> when (access) {
        NotificationAccess.GRANTED -> "通知已开启"
        NotificationAccess.ASKABLE -> "开启通知"
        NotificationAccess.BLOCKED -> "打开通知设置"
    }
}

private fun localizedActivityLabel(detail: ActivityDetail, lang: UiLanguage): String = when (lang) {
    UiLanguage.EN -> detail.label
    UiLanguage.JA -> when (detail) {
        ActivityDetail.FULL -> "詳細"
        ActivityDetail.REDUCED -> "シンプル"
        ActivityDetail.HIDDEN -> "オフ"
    }
    UiLanguage.ZH -> when (detail) {
        ActivityDetail.FULL -> "详细"
        ActivityDetail.REDUCED -> "简略"
        ActivityDetail.HIDDEN -> "关闭"
    }
}

private fun localizedActivityCaption(detail: ActivityDetail, lang: UiLanguage): String = when (lang) {
    UiLanguage.EN -> detail.caption
    UiLanguage.JA -> when (detail) {
        ActivityDetail.FULL -> "すべてのツール呼び出しと作業ステップを表示します。"
        ActivityDetail.REDUCED -> "要約された作業ステップのみ表示します。"
        ActivityDetail.HIDDEN -> "ボットの作業ステップを非表示にします。"
    }
    UiLanguage.ZH -> when (detail) {
        ActivityDetail.FULL -> "显示每一次工具调用和每一个工作步骤。"
        ActivityDetail.REDUCED -> "只显示精简后的工作步骤。"
        ActivityDetail.HIDDEN -> "隐藏机器人的工作步骤。"
    }
}

/**
 * The address with its middle taken out, so a long tailnet name still shows the
 * host and the port it ends in — `shortened` in `ios/App/SettingsView.swift:460-464`.
 */
internal fun shortenedAddress(address: String): String {
    if (address.length <= 14) return address
    val leading = minOf(20, maxOf(8, address.length - 8))
    return address.take(leading) + "…" + address.takeLast(6)
}

@Composable
private fun AndroidConnectorSection(
    lang: UiLanguage,
    preferences: DeviceConnectorPreferences,
    permissions: com.openmausbot.companion.permissions.CompanionPermissions,
) {
    val context = LocalContext.current
    val config by preferences.config.collectAsState()

    var calendarGranted by remember { mutableStateOf(permissions.calendarGranted()) }
    var contactsGranted by remember { mutableStateOf(permissions.contactsGranted()) }
    var notificationAccess by remember { mutableStateOf(permissions.notificationAccessEnabled(context)) }

    fun refreshPermissions() {
        calendarGranted = permissions.calendarGranted()
        contactsGranted = permissions.contactsGranted()
        notificationAccess = permissions.notificationAccessEnabled(context)
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        refreshPermissions()
    }

    val calendarLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        calendarGranted = granted || permissions.calendarGranted()
        (context.applicationContext as? com.openmausbot.companion.OpenMausApp)
            ?.phoneJobCoordinator?.refreshPermissions()
    }
    val contactsLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission(),
    ) { granted ->
        contactsGranted = granted || permissions.contactsGranted()
        (context.applicationContext as? com.openmausbot.companion.OpenMausApp)
            ?.phoneJobCoordinator?.refreshPermissions()
    }

    SettingsSection(lang.pick(en = "Android Connector (Preview)", ja = "Android コネクタ（試作）", zh = "Android 连接器（预览）")) {
        ConnectorToolRow(
            title = lang.pick(en = "Calendar read", ja = "カレンダー読み取り", zh = "读取日历"),
            subtitle = permissionSubtitle(lang, calendarGranted),
            checked = config.calendarEnabled,
            onCheckedChange = { preferences.setEnabled(ConnectorToolKind.CALENDAR, it) },
            actionLabel = if (!calendarGranted) {
                lang.pick(en = "Grant permission", ja = "権限を許可", zh = "授予权限")
            } else {
                null
            },
            onActionClick = { calendarLauncher.launch(Manifest.permission.READ_CALENDAR) },
        )

        ConnectorToolRow(
            title = lang.pick(en = "Contacts search", ja = "連絡先検索", zh = "搜索通讯录"),
            subtitle = permissionSubtitle(lang, contactsGranted),
            checked = config.contactsEnabled,
            onCheckedChange = { preferences.setEnabled(ConnectorToolKind.CONTACTS, it) },
            actionLabel = if (!contactsGranted) {
                lang.pick(en = "Grant permission", ja = "権限を許可", zh = "授予权限")
            } else {
                null
            },
            onActionClick = { contactsLauncher.launch(Manifest.permission.READ_CONTACTS) },
        )

        ConnectorToolRow(
            title = lang.pick(en = "Recent notifications", ja = "直近の通知一覧", zh = "最近的通知"),
            subtitle = when (lang) {
                UiLanguage.JA -> "通知アクセス: ${if (notificationAccess) "有効" else "無効"}（通知アクセス権限が必要です）"
                UiLanguage.EN -> "Notification access: ${if (notificationAccess) "Enabled" else "Disabled"} (notification access permission required)"
                UiLanguage.ZH -> "通知使用权：${if (notificationAccess) "已开启" else "未开启"}（需要通知使用权）"
            },
            checked = config.notificationsEnabled,
            onCheckedChange = { preferences.setEnabled(ConnectorToolKind.NOTIFICATIONS, it) },
            actionLabel = lang.pick(en = "Open settings", ja = "設定を開く", zh = "打开设置"),
            onActionClick = {
                val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                runCatching { context.startActivity(intent) }
            },
        )

        ConnectorToolRow(
            title = lang.pick(en = "Phone dialer", ja = "電話の発信画面", zh = "电话拨号盘"),
            subtitle = lang.pick(
                en = "Only opens the dialer screen (never auto-calls). Works only while the app is open.",
                ja = "発信画面を開くだけです（自動発信はしません）。アプリが開いているときのみ動作します。",
                zh = "只会打开拨号界面，不会自动拨出。仅在应用打开时可用。",
            ),
            checked = config.phoneDialEnabled,
            onCheckedChange = { preferences.setEnabled(ConnectorToolKind.PHONE_DIAL, it) },
        )
    }
}

private fun permissionSubtitle(lang: UiLanguage, granted: Boolean): String = when (lang) {
    UiLanguage.JA -> "権限: ${if (granted) "許可済み" else "未許可"}"
    UiLanguage.EN -> "Permission: ${if (granted) "Granted" else "Not granted"}"
    UiLanguage.ZH -> "权限：${if (granted) "已授予" else "未授予"}"
}

@Composable
private fun ConnectorToolRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    actionLabel: String? = null,
    onActionClick: (() -> Unit)? = null,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Switch(
                checked = checked,
                onCheckedChange = onCheckedChange,
            )
        }
        if (actionLabel != null && onActionClick != null) {
            TextButton(onClick = onActionClick) {
                Text(actionLabel)
            }
        }
    }
}
