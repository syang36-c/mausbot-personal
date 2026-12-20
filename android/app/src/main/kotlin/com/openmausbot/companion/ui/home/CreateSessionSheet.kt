package com.openmausbot.companion.ui.home

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.ui.BotAvatar
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCallController
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.MausState
import com.openmausbot.companion.ui.SectionRules
import com.openmausbot.companion.ui.TactileAction
import com.openmausbot.companion.ui.play
import com.openmausbot.companion.ui.rememberHaptics
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.launch

private enum class QuickAsk { Ready, Sending, Failed }

/**
 * The bot a Quick Ask goes to, on the thread it had when typing began: the
 * desktop switching that bot to another thread mid-draft must not redirect the
 * message. Null when that thread has since gone.
 */
internal fun quickAskTarget(chief: Bot?, draftThreadId: String?): Bot? =
    if (chief == null || draftThreadId == null) chief else chief.forTask(draftThreadId)

/**
 * Unified creation & quick capture sheet opened by the home FAB.
 * Supports:
 * 1) Quick capture text or voice call to Chief of Staff
 * 2) Start a new thread with a chosen Bot
 * 3) Launch a CLI agent (Claude/Codex/AGY/Terminal) in an existing Space
 * 4) New group chat
 * 5) New bot
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CreateSessionSheet(
    onOpenChat: (Chat) -> Unit,
    onOpenNewGroup: () -> Unit,
    onOpenNewSection: () -> Unit,
    onLaunchCliAgent: () -> Unit,
    onDismiss: () -> Unit,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsStateWithLifecycle()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val strings = LocalAppStrings.current
    val callController = LocalCallController.current
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()

    var quickAsk by remember { mutableStateOf(QuickAsk.Ready) }
    val sending = quickAsk == QuickAsk.Sending
    val dismissGate = remember {
        { value: SheetValue -> value != SheetValue.Hidden || quickAsk != QuickAsk.Sending }
    }
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = dismissGate)
    val visibleBots = remember(state.bots, state.pinnedBots) {
        val visible = state.bots.filter { it.hidden != true }
        val chief = visible.filter { it.chiefOfStaff == true }
        val pinned = state.pinnedBots.filter { it.hidden != true && it.chiefOfStaff != true }
        val rest = visible.filter { it.chiefOfStaff != true && pinned.none { p -> p.id == it.id } }
        chief + pinned + rest
    }
    val chiefBot = remember(visibleBots) {
        visibleBots.firstOrNull { it.chiefOfStaff == true } ?: visibleBots.firstOrNull()
    }

    var quickMessage by rememberSaveable { mutableStateOf("") }
    var draftThreadId by remember { mutableStateOf<String?>(null) }
    var pickingBotForThread by remember { mutableStateOf(false) }
    var botFilter by remember { mutableStateOf("") }
    var busyBotId by remember { mutableStateOf<String?>(null) }
    var creatingBot by remember { mutableStateOf(false) }

    fun sendQuick() {
        val trimmed = quickMessage.trim()
        if (trimmed.isEmpty() || quickAsk == QuickAsk.Sending || creatingBot) return
        val target = quickAskTarget(chiefBot, draftThreadId)
        if (target == null) {
            quickAsk = QuickAsk.Failed
            return
        }
        quickAsk = QuickAsk.Sending
        val chat = Chat.BotChat(target)
        scope.launch {
            if (session.send(trimmed, chat)) {
                quickMessage = ""
                onDismiss()
                onOpenChat(chat)
            } else {
                quickAsk = QuickAsk.Failed
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = { if (quickAsk != QuickAsk.Sending) onDismiss() },
        sheetState = sheetState,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = if (pickingBotForThread) {
                    lang.pick(en = "Choose a bot for new thread", zh = "选择开启新对话的机器人")
                } else {
                    lang.pick(en = "New session", zh = "新建会话")
                },
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )

            if (pickingBotForThread) {
                OutlinedTextField(
                    value = botFilter,
                    onValueChange = { botFilter = it },
                    singleLine = true,
                    leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
                    placeholder = { Text(lang.pick(en = "Filter bots…", zh = "筛选机器人…")) },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                )
                val q = botFilter.trim().lowercase()
                val filteredBots = remember(visibleBots, q) {
                    if (q.isEmpty()) visibleBots
                    else visibleBots.filter {
                        it.name.lowercase().contains(q) || it.title.lowercase().contains(q)
                    }
                }
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 360.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(filteredBots, key = { it.id }) { bot ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .clickable(enabled = busyBotId == null) {
                                    busyBotId = bot.id
                                    scope.launch {
                                        val updated = session.createTask(bot, null)
                                        busyBotId = null
                                        if (updated != null) {
                                            onDismiss()
                                            onOpenChat(Chat.BotChat(updated))
                                        }
                                    }
                                }
                                .padding(horizontal = 10.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            BotAvatar(bot = bot, size = 40.dp, state = MausState.IDLE, animated = false)
                            Column(modifier = Modifier.weight(1f)) {
                                Text(bot.name, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                                val sub = bot.title.ifBlank { bot.description }
                                if (sub.isNotBlank()) {
                                    Text(
                                        text = sub,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = secondaryTint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            if (busyBotId == bot.id) {
                                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                            } else {
                                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
                            }
                        }
                    }
                }
            } else {
                // Quick capture & voice call to Chief of Staff
                if (chiefBot != null) {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceContainerHigh,
                        shape = RoundedCornerShape(16.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(
                            modifier = Modifier.padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                BotAvatar(bot = chiefBot, size = 32.dp, state = MausState.IDLE, animated = false)
                                Text(
                                    text = lang.pick(
                                        en = "Quick ask ${chiefBot.name}",
                                        zh = "快速问 ${chiefBot.name}",
                                    ),
                                    style = MaterialTheme.typography.labelLarge,
                                    modifier = Modifier.weight(1f),
                                )
                                if (callController != null) {
                                    IconButton(
                                        enabled = !sending,
                                        onClick = {
                                            onDismiss()
                                            callController.start(chiefBot)
                                        },
                                        modifier = Modifier.size(36.dp),
                                    ) {
                                        Icon(
                                            imageVector = Icons.Filled.Call,
                                            contentDescription = lang.pick(en = "Voice call", zh = "语音通话"),
                                            tint = MaterialTheme.colorScheme.primary,
                                            modifier = Modifier.size(18.dp),
                                        )
                                    }
                                }
                            }
                            OutlinedTextField(
                                value = quickMessage,
                                enabled = !sending,
                                onValueChange = {
                                    if (quickAsk != QuickAsk.Sending) {
                                        quickMessage = it
                                        quickAsk = QuickAsk.Ready
                                        draftThreadId = if (it.isBlank()) null else draftThreadId ?: chiefBot.threadId
                                    }
                                },
                                isError = quickAsk == QuickAsk.Failed,
                                singleLine = true,
                                placeholder = {
                                    Text(
                                        lang.pick(
                                            en = "Capture a thought or ask directly…",
                                            zh = "快速记录想法或直接提问…",
                                        ),
                                    )
                                },
                                trailingIcon = {
                                    IconButton(
                                        enabled = !sending && !creatingBot && quickMessage.isNotBlank(),
                                        onClick = ::sendQuick,
                                    ) {
                                        Icon(
                                            imageVector = Icons.AutoMirrored.Filled.Send,
                                            contentDescription = lang.pick(en = "Send", zh = "发送"),
                                        )
                                    }
                                },
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                                keyboardActions = KeyboardActions(onSend = { sendQuick() }),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth(),
                            )
                            if (quickAsk == QuickAsk.Failed) {
                                Text(
                                    lang.pick(en = "Couldn't send this message. Try again.", zh = "无法发送这条消息，请重试。"),
                                    color = MaterialTheme.colorScheme.error,
                                    style = MaterialTheme.typography.bodySmall,
                                )
                            }
                        }
                    }
                }

                CreateOptionRow(
                    icon = Icons.Filled.Add,
                    title = lang.pick(en = "New thread with bot", zh = "与机器人开启新对话"),
                    subtitle = lang.pick(
                        en = "Start a fresh topic while keeping old history",
                        zh = "选择机器人开启独立新对话",
                    ),
                    enabled = !sending && visibleBots.isNotEmpty(),
                    onClick = { pickingBotForThread = true },
                )

                CreateOptionPainterRow(
                    painter = painterResource(R.drawable.ic_display),
                    enabled = !sending,
                    title = lang.pick(en = "Launch CLI agent in Space", zh = "在空间启动 CLI 代理"),
                    subtitle = lang.pick(
                        en = "Claude Code, Codex, Antigravity, or Terminal",
                        zh = "Claude Code、Codex、Antigravity 或终端",
                    ),
                    onClick = {
                        onDismiss()
                        onLaunchCliAgent()
                    },
                )

                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))

                CreateOptionRow(
                    icon = Icons.Filled.Person,
                    title = strings.newGroup,
                    enabled = !sending,
                    subtitle = lang.pick(en = "Multi-bot room for collaboration", zh = "创建多机器人协作群聊"),
                    onClick = {
                        haptics.play(TactileAction.START_NEW_GROUP)
                        onDismiss()
                        onOpenNewGroup()
                    },
                )

                CreateOptionRow(
                    icon = Icons.AutoMirrored.Filled.List,
                    title = strings.newSection,
                    enabled = !sending && SectionRules.selectable(state).isNotEmpty(),
                    subtitle = lang.pick(en = "Group existing bots under a heading", zh = "把现有机器人归到一个部门"),
                    onClick = {
                        haptics.play(TactileAction.START_NEW_SECTION)
                        onDismiss()
                        onOpenNewSection()
                    },
                )

                CreateOptionRow(
                    icon = Icons.Filled.Create,
                    title = strings.newBot,
                    subtitle = lang.pick(en = "Create a brand-new assistant", zh = "创建一个新的专属机器人"),
                    enabled = !sending && !creatingBot,
                    trailingLoading = creatingBot,
                    onClick = {
                        if (!creatingBot) {
                            creatingBot = true
                            scope.launch {
                                try {
                                    session.createBot()?.let { created ->
                                        haptics.play(TactileAction.CREATE_BOT_SUCCESS)
                                        onDismiss()
                                        onOpenChat(Chat.BotChat(created))
                                    }
                                } finally {
                                    creatingBot = false
                                }
                            }
                        }
                    },
                )
            }
        }
    }
}

@Composable
private fun CreateOptionRow(
    icon: ImageVector,
    title: String,
    subtitle: String,
    enabled: Boolean = true,
    trailingLoading: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onPrimaryContainer,
                modifier = Modifier.size(20.dp),
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            Text(text = subtitle, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
        }
        if (trailingLoading) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
        } else {
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
        }
    }
}

@Composable
private fun CreateOptionPainterRow(
    painter: Painter,
    enabled: Boolean,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(40.dp)
                .clip(CircleShape)
                .background(MaterialTheme.colorScheme.secondaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painter,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSecondaryContainer,
                modifier = Modifier.size(20.dp),
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            Text(text = subtitle, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
        }
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, contentDescription = null, tint = secondaryTint)
    }
}
