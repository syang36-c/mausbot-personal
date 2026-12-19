package com.openmausbot.companion.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.openmausbot.companion.R
import com.openmausbot.companion.avatar.AvatarImagePicker
import com.openmausbot.companion.avatar.AvatarImageRules
import com.openmausbot.companion.avatar.PreparedAvatar
import com.openmausbot.companion.core.AvatarCrop
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.BotProfilePatch
import com.openmausbot.companion.core.ConfigStatus
import com.openmausbot.companion.core.Instance
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.Voice
import com.openmausbot.companion.core.VoiceProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The paired-safe subset of bot settings — the port of
 * `ios/App/AgentProfileView.swift`.
 *
 * The model, identity, avatar, notifications and the renderer-neutral voice
 * choice. Shared provider keys stay on the computer: this sheet sees the model
 * catalog and configured / not configured, and offers no field that could
 * carry a key.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AgentProfileSheet(
    bot: Bot,
    onDismiss: () -> Unit,
    onOpenOverview: (String) -> Unit = {},
    onOpenComputer: (String) -> Unit = {},
    onOpenConnectedApps: () -> Unit = {},
    onOpenRoutines: () -> Unit = {},
    onShare: () -> Unit = {},
    onSelectThread: ((Bot) -> Unit)? = null,
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsState()
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val player = environment.voicePreview
    val lang = environment.chatPreferences.language.collectAsState().value.ui

    // The record the sheet was opened on, so the form has an origin even after
    // the fleet drops the agent; `current` is what every action is applied to.
    val opened = remember { bot }
    val current = state.bot(opened.id) ?: opened
    val currentTask = current.forTask(opened.threadId)
    // The model/busy an opened thread actually uses live on its task
    // projection, not on the canonical record: `current` always carries the
    // main thread's threadId and modelSelection. Every model read and send
    // below goes through this projection (falling back to the canonical bot
    // when the thread is not in the captured task list).
    val openedTask = currentTask ?: current

    var form by rememberSaveable(stateSaver = ProfileFormSaver) {
        mutableStateOf(ProfileForm.of(opened))
    }
    var baseline by rememberSaveable(stateSaver = ProfileFormSaver) {
        mutableStateOf(ProfileForm.of(opened))
    }
    var prompt by rememberSaveable { mutableStateOf("") }
    var voices by remember { mutableStateOf<List<Voice>>(emptyList()) }
    var config by remember { mutableStateOf<ConfigStatus?>(null) }
    var busy by remember { mutableStateOf(false) }
    var switchingEngine by remember { mutableStateOf(false) }

    // The Model section. The draft survives rotation; the catalog is reloaded.
    var instances by remember { mutableStateOf<List<Instance>>(emptyList()) }
    var modelsLoaded by remember { mutableStateOf(false) }
    var savedModel by remember { mutableStateOf(openedTask.modelSelection) }
    var selectedInstanceId by rememberSaveable { mutableStateOf(openedTask.modelSelection.instanceId) }
    var selectedModelId by rememberSaveable { mutableStateOf(openedTask.modelSelection.model) }
    // "" is the engine default; the picker has no null row.
    var selectedEffort by rememberSaveable { mutableStateOf(openedTask.modelSelection.effort.orEmpty()) }
    val selectedInstance = instances.firstOrNull { it.instanceId == selectedInstanceId }
    val modelDraft = ModelSelection(selectedInstanceId, selectedModelId, selectedEffort.ifEmpty { null })

    fun liveBot(): Bot = session.state.value.bot(opened.id) ?: opened

    fun showModel(selection: ModelSelection) {
        selectedInstanceId = selection.instanceId
        selectedModelId = selection.model
        selectedEffort = selection.effort.orEmpty()
    }

    LaunchedEffect(Unit) {
        val loaded = coroutineScope {
            val status = async { session.configStatus() }
            val options = async { session.voiceOptions() }
            val catalog = async { session.modelInstances() }
            Triple(status.await(), options.await(), catalog.await())
        }
        config = loaded.first
        voices = loaded.second
        instances = loaded.third
        modelsLoaded = true
        // A stored "speak replies" that nothing can speak is turned off before
        // the toggle is ever drawn.
        form = ProfileRules.applyLoadedConfig(form, loaded.first)
    }

    // One preview at a time, and none that outlives this sheet.
    DisposableEffect(lifecycleOwner) {
        player.bind(lifecycleOwner)
        onDispose { player.unbind(lifecycleOwner) }
    }
    LaunchedEffect(Unit) {
        player.playbackErrors.collect { session.actionError = lang.pick(en = it, zh = "无法播放生成的音频。") }
    }

    val pickImage = rememberLauncherForActivityResult(
        remember { AvatarImagePicker.contract() },
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            busy = true
            try {
                when (val prepared = AvatarImagePicker.read(context.contentResolver, uri)) {
                    is PreparedAvatar.Rejected -> session.actionError = when (prepared.message) {
                        AvatarImageRules.SIZE_ERROR -> lang.pick(en = prepared.message, zh = "这张图片超过了 10 MB。")
                        else -> lang.pick(en = prepared.message, zh = "请选择 PNG、JPEG、GIF 或 WebP 图片。")
                    }
                    is PreparedAvatar.Ready -> {
                        val intended = AvatarImageRules.intendedUploadCrop(form.crop)
                        val updated = session.uploadAvatar(
                            data = prepared.data,
                            mime = prepared.mime,
                            forBot = liveBot(),
                            crop = intended,
                        )
                        if (updated != null) {
                            val crop = updated.avatarCrop ?: intended
                            form = form.copy(crop = crop)
                            baseline = baseline.copy(crop = crop)
                        }
                    }
                }
            } finally {
                busy = false
            }
        }
    }

    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        val strings = LocalAppStrings.current
        var profileTab by rememberSaveable { mutableStateOf(0) }
        var subPage by remember { mutableStateOf<ProfileSubPage?>(null) }
        var confirmingStartFresh by remember { mutableStateOf(false) }
        BackHandler(enabled = subPage != null) { subPage = null }
        var showAllThreads by rememberSaveable { mutableStateOf(false) }
        var pickingModel by remember { mutableStateOf(false) }
        var pickingEffort by remember { mutableStateOf(false) }
        var editingProfileDialog by remember { mutableStateOf(false) }
        var skillsCount by remember(current.id) { mutableStateOf<Int?>(null) }
        var routinesCount by remember(current.id) { mutableStateOf<Int?>(null) }
        LaunchedEffect(current.id) {
            skillsCount = session.fetchBotSkills(current.id)?.skills?.size
            routinesCount = session.loadRoutines()?.routines?.count { it.botId == current.id }
        }

        val activeSubPage = subPage
        if (activeSubPage != null) {
            Column(modifier = Modifier.verticalScroll(rememberScrollState())) {
                ProfileSubPageView(
                    page = activeSubPage,
                    bot = openedTask,
                    session = session,
                    strings = strings,
                    lang = lang,
                    onBack = { subPage = null },
                    onOpenSpace = onOpenSpace?.let { open ->
                        { dest ->
                            onDismiss()
                            open(dest)
                        }
                    },
                )
            }
        } else {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp)
                    .padding(bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ChromeButton(
                        icon = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                        contentDescription = strings.backLabel,
                        onClick = onDismiss,
                        size = 40.dp,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        ChromeButton(
                            icon = Icons.Filled.Share,
                            contentDescription = strings.shareLabel,
                            onClick = onShare,
                            size = 40.dp,
                        )
                        ChromeButton(
                            icon = Icons.Filled.MoreVert,
                            contentDescription = strings.editProfileLabel,
                            onClick = { editingProfileDialog = true },
                            size = 40.dp,
                        )
                    }
                }

                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    BotAvatar(
                        bot = current,
                        size = 76.dp,
                        state = MausState.IDLE,
                        contentDescription = current.name,
                    )
                    Text(
                        text = current.name,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    if (current.title.isNotBlank()) {
                        Text(
                            text = current.title,
                            style = MaterialTheme.typography.bodyMedium,
                            color = secondaryTint,
                        )
                    }

                    // PC-style 3-tab segmented pill: Details | Library | Computer
                    Row(
                        modifier = Modifier
                            .padding(top = 8.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                            .padding(3.dp),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        val tabs = listOf(strings.detailsTab, strings.libraryTab, strings.computerTab)
                        tabs.forEachIndexed { idx, label ->
                            val selected = profileTab == idx
                            Box(
                                modifier = Modifier
                                    .clip(CircleShape)
                                    .background(if (selected) MaterialTheme.colorScheme.surfaceContainerHighest else Color.Transparent)
                                    .clickable { profileTab = idx }
                                    .padding(horizontal = 16.dp, vertical = 7.dp),
                            ) {
                                Text(
                                    text = label,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                                    color = if (selected) MaterialTheme.colorScheme.onSurface else secondaryTint,
                                )
                            }
                        }
                    }
                }

                when (profileTab) {
                    0 -> {
                        // 詳細 tab — matches PC bot inspector panel
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            val effortLabel = openedTask.modelSelection.effort?.takeIf { it.isNotEmpty() }
                                ?.let { ModelRules.effortLabel(it) } ?: "Medium"
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { pickingModel = true }
                                    .padding(horizontal = 6.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = strings.modelLabel,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.weight(1f),
                                )
                                ProviderBadge(
                                    provider = "${openedTask.modelSelection.instanceId} ${openedTask.modelSelection.model}",
                                    size = 16.dp,
                                )
                                Text(
                                    text = "${openedTask.modelSelection.model.take(18)} · $effortLabel",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = secondaryTint,
                                    maxLines = 1,
                                )
                                Icon(
                                    imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                                    contentDescription = null,
                                    tint = secondaryTint,
                                    modifier = Modifier.size(18.dp),
                                )
                            }

                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { pickingEffort = true }
                                    .padding(horizontal = 6.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = strings.reasoningLabel,
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.weight(1f),
                                )
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(MaterialTheme.colorScheme.surfaceVariant)
                                        .padding(horizontal = 14.dp, vertical = 7.dp),
                                ) {
                                    Text(
                                        text = effortLabel,
                                        style = MaterialTheme.typography.bodyMedium,
                                        color = MaterialTheme.colorScheme.onSurface,
                                    )
                                }
                            }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 6.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = lang.pick(en = "Backup AIs", zh = "备用 AI"),
                                    style = MaterialTheme.typography.bodyLarge,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    modifier = Modifier.weight(1f),
                                )
                                Text(
                                    text = lang.pick(en = "Set on desktop", zh = "在电脑上设置"),
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = secondaryTint,
                                )
                            }

                            val skillCount = skillsCount ?: 0
                            val routineCount = routinesCount ?: 0
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_sparkles),
                                title = strings.memoryLabel,
                                trailing = null,
                                onClick = { subPage = ProfileSubPage.MEMORY },
                            )
                            ProfileNavRow(
                                icon = Icons.Filled.Build,
                                title = strings.skillsLabel,
                                trailing = if (skillCount > 0) (lang.pick(en = "$skillCount", zh = "${skillCount} 个")) else strings.noneLabel,
                                onClick = { subPage = ProfileSubPage.SKILLS },
                            )
                            ProfileNavRow(
                                icon = Icons.Filled.Lock,
                                title = strings.workFolderLabel,
                                trailing = current.cwd?.takeIf { it.isNotBlank() } ?: strings.privateLabel,
                                onClick = { subPage = ProfileSubPage.FOLDER },
                            )
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_schedule),
                                title = strings.routinesLabel,
                                trailing = if (routineCount > 0) (lang.pick(en = "$routineCount", zh = "${routineCount} 个")) else lang.pick(en = "See all in Automations", zh = "在“自动化”中查看全部"),
                                onClick = {
                                    onDismiss()
                                    onOpenRoutines()
                                },
                            )
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_connect_apps),
                                title = lang.pick(en = "Apps it can use", zh = "可使用的应用"),
                                trailing = current.alwaysAllow?.takeIf { it.isNotEmpty() }?.let {
                                    lang.pick(en = "${it.size}", zh = "${it.size} 个")
                                },
                                onClick = {
                                    onDismiss()
                                    onOpenConnectedApps()
                                },
                            )
                        }

                        HorizontalDivider(color = AppColors.hairline)

                        // 会話 section
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = strings.conversationsLabel,
                                style = MaterialTheme.typography.labelLarge,
                                color = secondaryTint,
                                modifier = Modifier.padding(horizontal = 6.dp),
                            )
                            ProfileNavRow(
                                icon = Icons.Filled.AddCircle,
                                title = strings.newConversation,
                                trailing = null,
                                onClick = {
                                    scope.launch {
                                        session.createTask(current, null)?.let { created ->
                                            onSelectThread?.invoke(created) ?: onDismiss()
                                        }
                                    }
                                },
                            )
                            val threads = remember(current) {
                                val all = current.tasks.orEmpty().filter { it.archivedAt == null }
                                val main = all.firstOrNull { it.threadId == current.threadId }
                                val rest = all.filter { it.threadId != current.threadId }.sortedByDescending { it.createdAt }
                                listOfNotNull(main) + rest
                            }
                            val visibleList = if (showAllThreads) threads else threads.take(3)
                            visibleList.forEach { task ->
                                val isMain = task.threadId == current.threadId
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(if (isMain) MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f) else Color.Transparent)
                                        .clickable {
                                            val target = current.forTask(task.threadId) ?: current
                                            onSelectThread?.invoke(target) ?: onDismiss()
                                        }
                                        .padding(horizontal = 12.dp, vertical = 10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        text = task.title.takeIf { it.isNotBlank() } ?: strings.untitledLabel,
                                        style = MaterialTheme.typography.bodyMedium,
                                        fontWeight = if (isMain) FontWeight.SemiBold else FontWeight.Normal,
                                        color = MaterialTheme.colorScheme.onSurface,
                                        maxLines = 1,
                                        modifier = Modifier.weight(1f),
                                    )
                                    if (isMain) {
                                        Text(
                                            text = strings.mainThreadBadge,
                                            style = MaterialTheme.typography.labelSmall,
                                            color = secondaryTint,
                                        )
                                    }
                                }
                            }
                            if (threads.size > 3 && !showAllThreads) {
                                TextButton(onClick = { showAllThreads = true }) {
                                    Text(lang.pick(en = "Show ${threads.size - 3} more", zh = "再显示 ${threads.size - 3} 个"))
                                }
                            }
                        }

                        HorizontalDivider(color = AppColors.hairline)

                        // This conversation section
                        Column(
                            modifier = Modifier.fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                        ) {
                            Text(
                                text = strings.thisConversation,
                                style = MaterialTheme.typography.labelLarge,
                                color = secondaryTint,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 4.dp),
                            )
                            ProfileNavRow(
                                icon = Icons.Filled.AddCircle,
                                title = strings.startFresh,
                                trailing = null,
                                onClick = { confirmingStartFresh = true },
                            )
                            if (openedTask.threadId != current.threadId) {
                                ProfileNavRow(
                                    icon = Icons.Filled.Check,
                                    title = strings.makeMainThread,
                                    trailing = null,
                                    onClick = {
                                        scope.launch {
                                            session.patchBot(
                                                current.id,
                                                kotlinx.serialization.json.buildJsonObject {
                                                    put("mainThreadChoice", kotlinx.serialization.json.JsonPrimitive(openedTask.threadId))
                                                },
                                            )
                                        }
                                    },
                                )
                            }
                            ProfileNavRow(
                                icon = Icons.Filled.Info,
                                title = strings.usageLabel,
                                trailing = null,
                                onClick = { subPage = ProfileSubPage.USAGE },
                            )
                            ProfileNavRow(
                                icon = Icons.AutoMirrored.Filled.List,
                                title = strings.activityLabel,
                                trailing = null,
                                onClick = { subPage = ProfileSubPage.ACTIVITY },
                            )
                            ProfileNavRow(
                                icon = Icons.Filled.Search,
                                title = strings.inspectorLabel,
                                trailing = null,
                                onClick = { subPage = ProfileSubPage.INSPECTOR },
                            )
                        }
                    }
                    1 -> {
                        // Library tab
                        ProfileLibraryTab(
                            bot = current,
                            session = session,
                            strings = strings,
                            lang = lang,
                        )
                    }
                    else -> {
                        // Computer tab
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(MaterialTheme.colorScheme.surfaceContainerLow)
                                .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(16.dp)),
                        ) {
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_display),
                                title = strings.computerTab,
                                trailing = if (current.busy == true) strings.workingLabel else strings.idleLabel,
                                onClick = {
                                    onDismiss()
                                    onOpenComputer(current.id)
                                },
                            )
                            HorizontalDivider(color = AppColors.hairline)
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_cloud),
                                title = strings.whereWorksLabel,
                                trailing = when (current.computer) {
                                    "maus" -> lang.pick(en = "This computer", zh = "这台电脑")
                                    "cloud" -> lang.pick(en = "Cloud", zh = "云端")
                                    "browser" -> lang.pick(en = "Browser", zh = "浏览器")
                                    else -> lang.pick(en = "Let it choose", zh = "让它自己选")
                                },
                                onClick = { subPage = ProfileSubPage.WHERE_WORKS },
                            )
                            HorizontalDivider(color = AppColors.hairline)
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_hub),
                                title = strings.signedInSitesLabel,
                                trailing = null,
                                onClick = { subPage = ProfileSubPage.SIGNED_IN_SITES },
                            )
                            HorizontalDivider(color = AppColors.hairline)
                            ProfileNavRow(
                                iconPainter = painterResource(R.drawable.ic_connect_apps),
                                title = strings.connectedApps,
                                trailing = null,
                                onClick = {
                                    onDismiss()
                                    onOpenConnectedApps()
                                },
                            )
                        }
                    }
                }

                if (pickingModel) {
                    ModelPickerModalSheet(
                        botBusy = openedTask.busy,
                        savedSelection = savedModel,
                        instances = instances,
                        modelsLoaded = modelsLoaded,
                        lang = lang,
                        strings = strings,
                        onSelect = { nextSelection, closeSheet ->
                            if (closeSheet) pickingModel = false
                            scope.launch {
                                val updated = session.updateModel(
                                    nextSelection,
                                    forBot = openedTask,
                                )
                                if (updated != null) {
                                    savedModel = updated.modelSelection
                                    showModel(updated.modelSelection)
                                }
                            }
                        },
                        onDismiss = { pickingModel = false },
                    )
                }

                if (pickingEffort) {
                    val savedSelection = openedTask.modelSelection
                    val currentInstance = instances.firstOrNull { it.instanceId == savedSelection.instanceId }
                    val effortNote = if (modelsLoaded) ModelRules.note(openedTask.busy, currentInstance, lang) else null
                    val options = mutableListOf<Pair<String?, String>>().apply {
                        ModelRules.effortLevels(currentInstance).forEach { level ->
                            val label = when (lang) {
                                UiLanguage.EN -> ModelRules.effortLabel(level)
                                UiLanguage.ZH -> when (level) {
                                    "low" -> "低"
                                    "medium" -> "中"
                                    "high" -> "高"
                                    else -> ModelRules.effortLabel(level)
                                }
                            }
                            add(level to label)
                        }
                        add(null to lang.pick(en = ModelRules.DEFAULT_EFFORT_LABEL, zh = "默认"))
                    }
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { pickingEffort = false },
                        title = { Text(strings.reasoningLabel) },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                if (!modelsLoaded) {
                                    CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                                } else {
                                    effortNote?.let {
                                        Text(
                                            text = it,
                                            style = MaterialTheme.typography.bodyMedium,
                                            color = secondaryTint,
                                        )
                                    }
                                    options.forEach { (value, label) ->
                                        val isSelected = savedSelection.effort?.takeIf { it.isNotEmpty() } == value
                                        val nextSelection = savedSelection.copy(effort = value)
                                        val canSend = ModelRules.canApply(
                                            loaded = modelsLoaded,
                                            botBusy = openedTask.busy,
                                            instance = currentInstance,
                                            draft = nextSelection,
                                            saved = savedSelection,
                                        )
                                        val rowEnabled = canSend || isSelected
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .alpha(if (rowEnabled) 1f else 0.45f)
                                                .clip(RoundedCornerShape(8.dp))
                                                .background(if (isSelected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
                                                .clickable(enabled = rowEnabled) {
                                                    pickingEffort = false
                                                    if (!canSend) return@clickable
                                                    scope.launch {
                                                        val updated = session.updateModel(
                                                            nextSelection,
                                                            forBot = openedTask,
                                                        )
                                                        if (updated != null) {
                                                            savedModel = updated.modelSelection
                                                            showModel(updated.modelSelection)
                                                        }
                                                    }
                                                }
                                                .padding(horizontal = 12.dp, vertical = 10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            Text(label, modifier = Modifier.weight(1f))
                                            if (isSelected) {
                                                Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    }
                                }
                            }
                        },
                        confirmButton = {},
                        dismissButton = {
                            TextButton(onClick = { pickingEffort = false }) { Text(strings.cancel) }
                        },
                    )
                }

                if (editingProfileDialog) {
                    var nameDraft by remember(current.id) { mutableStateOf(current.name) }
                    var titleDraft by remember(current.id) { mutableStateOf(current.title) }
                    var notifDraft by remember(current.id) { mutableStateOf(current.notifications) }
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { editingProfileDialog = false },
                        title = { Text(lang.pick(en = "Edit bot", zh = "编辑机器人")) },
                        text = {
                            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                OutlinedTextField(
                                    value = nameDraft,
                                    onValueChange = { nameDraft = it },
                                    label = { Text(strings.name) },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                OutlinedTextField(
                                    value = titleDraft,
                                    onValueChange = { titleDraft = it },
                                    label = { Text(lang.pick(en = "Role", zh = "角色")) },
                                    singleLine = true,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(strings.notifications)
                                    Switch(checked = notifDraft, onCheckedChange = { notifDraft = it })
                                }
                            }
                        },
                        confirmButton = {
                            TextButton(
                                onClick = {
                                    editingProfileDialog = false
                                    scope.launch {
                                        session.updateProfile(
                                            BotProfilePatch(
                                                name = nameDraft.trim().takeIf { it.isNotEmpty() && it != current.name },
                                                title = titleDraft.trim().takeIf { it != current.title },
                                                notifications = notifDraft.takeIf { it != current.notifications },
                                            ),
                                            forBot = current,
                                        )
                                    }
                                },
                            ) { Text(strings.save) }
                        },
                        dismissButton = {
                            TextButton(onClick = { editingProfileDialog = false }) { Text(strings.cancel) }
                        },
                    )
                }

                if (confirmingStartFresh) {
                    androidx.compose.material3.AlertDialog(
                        onDismissRequest = { confirmingStartFresh = false },
                        title = { Text(lang.pick(en = "Start fresh?", zh = "确定重新开始当前对话？")) },
                        text = {
                            Text(
                                lang.pick(
                                    en = "This clears the context of this conversation thread and starts fresh.",
                                    zh = "这会清空当前对话线程的上下文并重新开始。",
                                ),
                            )
                        },
                        confirmButton = {
                            TextButton(
                                onClick = {
                                    confirmingStartFresh = false
                                    scope.launch {
                                        if (session.startFresh(current.id, openedTask.threadId)) {
                                            onDismiss()
                                        }
                                    }
                                },
                            ) { Text(strings.startFresh, color = MaterialTheme.colorScheme.error) }
                        },
                        dismissButton = {
                            TextButton(onClick = { confirmingStartFresh = false }) { Text(strings.cancel) }
                        },
                    )
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
/** A SwiftUI `Picker` as Material draws one: a read-only field that opens a menu. */
@Composable
internal fun ChoicePicker(
    label: String,
    choices: List<VoiceChoice>,
    selected: String,
    onSelect: (String) -> Unit,
    enabled: Boolean = true,
) {
    var expanded by remember { mutableStateOf(false) }
    val selectedLabel = choices.firstOrNull { it.id == selected }?.label.orEmpty()
    ExposedDropdownMenuBox(
        expanded = expanded && enabled,
        onExpandedChange = { if (enabled) expanded = it },
        modifier = Modifier.fillMaxWidth(),
    ) {
        OutlinedTextField(
            value = selectedLabel,
            onValueChange = {},
            readOnly = true,
            enabled = enabled,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
            modifier = Modifier
                .menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable)
                .fillMaxWidth(),
        )
        ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { choice ->
                DropdownMenuItem(
                    text = {
                        Column {
                            Text(choice.label)
                            choice.detail?.let {
                                Text(it, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
                            }
                        }
                    },
                    enabled = choice.enabled,
                    onClick = {
                        expanded = false
                        onSelect(choice.id)
                    },
                )
            }
        }
    }
}

/**
 * The Voice section: its words, and which of them stand in for the picker.
 *
 * Both come from one [ProfileRules.voiceCopy] call, so the branch and the
 * sentence explaining it cannot disagree. This exists as its own composable
 * because the defect it guards lives in the composition rather than in any
 * value a rule returns — the screen once drew a correct sentence in the wrong
 * slot with the whole suite green — and, like `DataTableCard`, the assertion
 * has to be over what is mounted. `VoiceSectionWiringTest` mounts exactly this.
 *
 * The engine picker rides above the branch: like the desktop's Voice engine
 * group it is drawn in every state, because switching away is how you repair
 * an engine whose credential is missing.
 */
@Composable
internal fun VoiceSection(
    config: ConfigStatus?,
    lang: UiLanguage,
    switching: Boolean = false,
    onSwitchEngine: (VoiceProvider) -> Unit = {},
    canSpeak: @Composable () -> Unit,
) {
    val copy = ProfileRules.voiceCopy(config, lang)
    FormSection(header = lang.pick(en = "Voice", zh = "语音"), footer = copy.footer) {
        ChoicePicker(
            label = lang.pick(en = "Voice engine", zh = "语音引擎"),
            choices = ProfileRules.providerChoices(lang),
            selected = (config?.voiceProvider ?: VoiceProvider.ELEVENLABS).wire,
            onSelect = { next -> onSwitchEngine(VoiceProvider.fromWire(next)) },
            enabled = !switching,
        )
        if (copy.unconfiguredNotice != null) {
            IconNote(text = copy.unconfiguredNotice, painter = R.drawable.ic_volume_off)
        } else {
            canSpeak()
        }
    }
}

/**
 * A SwiftUI `Form` section, as Material draws one: a quiet heading, a rule, the
 * rows, and the explanatory line underneath.
 */
@Composable
internal fun FormSection(
    header: String?,
    footer: String? = null,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = Modifier.padding(horizontal = 20.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        header?.let {
            Text(
                text = it.uppercase(),
                style = MaterialTheme.typography.labelMedium,
                color = secondaryTint,
            )
        }
        HorizontalDivider()
        content()
        footer?.let { Text(text = it, style = MaterialTheme.typography.bodyMedium, color = secondaryTint) }
    }
}

/** A `Button` row of a Form: full width, left aligned, hit at 48 dp. */
@Composable
internal fun ActionRow(
    text: String,
    enabled: Boolean = true,
    destructive: Boolean = false,
    icon: ImageVector? = null,
    painter: Int? = null,
    onClick: () -> Unit,
) {
    val tint = when {
        !enabled -> secondaryTint.copy(alpha = 0.5f)
        destructive -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.primary
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MIN_TOUCH_TARGET)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        when {
            icon != null -> Icon(
                imageVector = icon,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(20.dp),
            )
            painter != null -> Icon(
                painter = painterResource(painter),
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(20.dp),
            )
        }
        Text(text = text, style = MaterialTheme.typography.bodyMedium, color = tint)
    }
}

/** A `Toggle` row: the whole line switches, and it is 48 dp tall. */
@Composable
internal fun SwitchRow(
    label: String,
    checked: Boolean,
    enabled: Boolean = true,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = MIN_TOUCH_TARGET)
            .toggleable(
                value = checked,
                enabled = enabled,
                role = Role.Switch,
                onValueChange = onCheckedChange,
            ),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = if (enabled) Color.Unspecified else secondaryTint.copy(alpha = 0.5f),
            modifier = Modifier.weight(1f),
        )
        Switch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

/** SwiftUI's `Label(_, systemImage:)` in its quiet, informational form. */
@Composable
internal fun IconNote(
    text: String,
    icon: ImageVector? = null,
    painter: Int? = null,
    tint: Color = Color.Unspecified,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val resolved = if (tint == Color.Unspecified) secondaryTint else tint
        when {
            icon != null -> Icon(
                imageVector = icon,
                contentDescription = null,
                tint = resolved,
                modifier = Modifier.size(18.dp),
            )
            painter != null -> Icon(
                painter = painterResource(painter),
                contentDescription = null,
                tint = resolved,
                modifier = Modifier.size(18.dp),
            )
        }
        Text(text = text, style = MaterialTheme.typography.bodyMedium, color = resolved)
    }
}

/** Rotation must not throw away a half-typed profile. */
private val ProfileFormSaver = listSaver<ProfileForm, Any>(
    save = {
        listOf(
            it.name,
            it.title,
            it.description,
            it.notifications,
            it.crop.name,
            it.voice,
            it.speakReplies,
        )
    },
    restore = {
        ProfileForm(
            name = it[0] as String,
            title = it[1] as String,
            description = it[2] as String,
            notifications = it[3] as Boolean,
            crop = AvatarCrop.valueOf(it[4] as String),
            voice = it[5] as String,
            speakReplies = it[6] as Boolean,
        )
    },
)

@Composable
private fun ProfileNavRow(
    title: String,
    trailing: String?,
    onClick: () -> Unit,
    icon: ImageVector? = null,
    iconPainter: androidx.compose.ui.graphics.painter.Painter? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (icon != null) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(20.dp),
            )
        } else if (iconPainter != null) {
            Icon(
                painter = iconPainter,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(20.dp),
            )
        }
        Text(
            text = title,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        if (trailing != null) {
            Text(
                text = trailing,
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
            )
        }
        Icon(
            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
    }
}
