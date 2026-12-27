package com.openmausbot.companion.ui.spaces

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.FsEntry
import com.openmausbot.companion.core.GitChange
import com.openmausbot.companion.core.GitChangesResponse
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.AttachmentImportRules
import com.openmausbot.companion.ui.ConnectionStatusBanner
import com.openmausbot.companion.ui.EmptyState
import com.openmausbot.companion.ui.FilePreviewItem
import com.openmausbot.companion.ui.FilePreviewSheet
import com.openmausbot.companion.ui.FilePreviews
import com.openmausbot.companion.ui.HeaderBackButton
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.BotStatusBadge
import com.openmausbot.companion.ui.RelativeStamp
import com.openmausbot.companion.ui.secondaryTint
import com.openmausbot.companion.ui.visualStatus
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Full Space / workspace detail hub with 3 tabs: Sessions, Git Changes, and Workspace Files.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SpaceDetailScreen(
    spaceId: String,
    spaceName: String,
    machine: String,
    cwd: String,
    initialTab: Int = 0,
    onBack: () -> Unit,
    onOpenSession: (String) -> Unit,
    showBackButton: Boolean = true,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val status by session.status.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val liveId = if (status is Session.Status.Live) connection?.id else null
    val strings = LocalAppStrings.current
    val lang = strings.lang
    val context = LocalContext.current
    val filePreviews = remember(context) { FilePreviews(context) }
    val scope = rememberCoroutineScope()

    val repo = environment.spacesRepository ?: remember(session) { SpacesRepository(scope, session) }
    val snapshot by repo.snapshot.collectAsStateWithLifecycle()

    var selectedTab by rememberSaveable(spaceId) { mutableIntStateOf(initialTab.coerceIn(0, 2)) }
    var sessionsRefreshing by remember { mutableStateOf(false) }
    var showingSpawn by remember { mutableStateOf(false) }
    var renamingAgent by remember { mutableStateOf<ExternalAgent?>(null) }
    var closingAgent by remember { mutableStateOf<ExternalAgent?>(null) }
    var previewItem by remember { mutableStateOf<FilePreviewItem?>(null) }
    var previewLoading by remember { mutableStateOf(false) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val lifecycleOwner = LocalLifecycleOwner.current

    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                delay(30_000)
                now = System.currentTimeMillis()
            }
        }
    }

    // Changes tab state
    var gitChanges by remember(connection?.id, spaceId, cwd) { mutableStateOf<GitChangesResponse?>(null) }
    var gitLoading by remember(liveId, spaceId, cwd) { mutableStateOf(false) }
    var gitError by remember(spaceId, cwd) { mutableStateOf<String?>(null) }
    var gitRefreshNonce by remember { mutableIntStateOf(0) }
    var gitFilter by remember(spaceId, cwd) { mutableStateOf("") }

    // Files tab state
    var relPath by rememberSaveable(spaceId) { mutableStateOf("") }
    var showHidden by rememberSaveable(spaceId) { mutableStateOf(false) }
    var entries by remember(connection?.id, spaceId, cwd, relPath) { mutableStateOf<List<FsEntry>>(emptyList()) }
    var treeTruncated by remember { mutableStateOf(false) }
    var treeLoading by remember(liveId, spaceId, cwd) { mutableStateOf(false) }
    var treeError by remember { mutableStateOf<String?>(null) }
    var treeRefreshNonce by remember { mutableIntStateOf(0) }
    var fileFilter by remember(spaceId, cwd, relPath) { mutableStateOf("") }

    BackHandler(enabled = selectedTab == 2 && relPath.isNotEmpty()) {
        relPath = relPath.substringBeforeLast('/', "")
    }

    val matchingSessions = remember(snapshot.sections, snapshot.agents, spaceId, cwd) {
        val sectionSpace = snapshot.sections
            .flatMap { it.spaces }
            .firstOrNull { it.space.id == spaceId }
        val agyProj = snapshot.sections
            .flatMap { it.agyProjects }
            .firstOrNull { it.project.id == spaceId }
        when {
            sectionSpace != null -> sectionSpace.sessions
            agyProj != null -> agyProj.sessions
            cwd.isNotBlank() -> snapshot.agents
                .filter {
                    it.attention != "finished" &&
                        (it.cwd ?: it.workspace).orEmpty().trimEnd('/', '\\').equals(cwd.trimEnd('/', '\\'), ignoreCase = true)
                }
                .sortedWith(Spaces.order)
            else -> emptyList()
        }
    }

    val effectiveMachine = machine.ifBlank { "" }.takeIf { it.isNotEmpty() }

    LaunchedEffect(selectedTab, cwd, effectiveMachine, liveId, gitRefreshNonce) {
        if (liveId == null || selectedTab != 1 || cwd.isBlank()) return@LaunchedEffect
        gitLoading = true
        gitError = null
        session.withExternalAgents { gitChanges(cwd = cwd, machine = effectiveMachine) }
            .onSuccess { gitChanges = it }
            .onFailure { gitError = it.message ?: lang.pick(en = "Failed to load git changes", zh = "读取 Git 变更失败") }
        gitLoading = false
    }

    LaunchedEffect(selectedTab, cwd, relPath, showHidden, effectiveMachine, liveId, treeRefreshNonce) {
        if (liveId == null || selectedTab != 2 || cwd.isBlank()) return@LaunchedEffect
        treeLoading = true
        treeError = null
        session.withExternalAgents {
            fsTree(
                cwd = cwd,
                path = relPath.takeIf { it.isNotBlank() },
                machine = effectiveMachine,
                includeHidden = showHidden,
            )
        }
            .onSuccess { res ->
                entries = res.entries.sortedWith(compareByDescending<FsEntry> { it.isDir }.thenBy { it.name.lowercase() })
                treeTruncated = res.truncated
            }
            .onFailure { treeError = it.message ?: lang.pick(en = "Failed to load workspace files", zh = "读取工作区文件失败") }
        treeLoading = false
    }

    fun openWorkspaceFile(path: String) {
        if (previewLoading) return
        previewLoading = true
        actionError = null
        scope.launch {
            try {
                loadWorkspaceFilePreview(
                    session = session,
                    path = path,
                    cwd = cwd.takeIf { it.isNotBlank() },
                    machine = effectiveMachine,
                ).onSuccess { item ->
                    previewItem = item
                }.onFailure { err ->
                    actionError = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件")
                }
            } finally {
                previewLoading = false
            }
        }
    }

    fun openGitChangeDiff(change: GitChange) {
        if (previewLoading || cwd.isBlank()) return
        previewLoading = true
        actionError = null
        scope.launch {
            try {
                session.withExternalAgents {
                    gitDiff(
                        cwd = cwd,
                        path = change.path,
                        group = change.group,
                        machine = effectiveMachine,
                    )
                }.onSuccess { diffRes ->
                    if (diffRes.binary) {
                        loadWorkspaceFilePreview(
                            session = session,
                            path = change.path,
                            cwd = cwd.takeIf { it.isNotBlank() },
                            machine = effectiveMachine,
                        ).onSuccess { item ->
                            previewItem = item
                        }.onFailure { err ->
                            actionError = err.message ?: lang.pick(en = "Couldn't open file", zh = "无法打开文件")
                        }
                    } else {
                        previewItem = FilePreviewItem.gitDiff(change, diffRes)
                    }
                }.onFailure { err ->
                    actionError = err.message ?: lang.pick(en = "Couldn't load diff", zh = "读取 Diff 失败")
                }
            } finally {
                previewLoading = false
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (showBackButton) {
                HeaderBackButton(onBack = onBack)
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .padding(start = if (showBackButton) 0.dp else 12.dp),
            ) {
                Text(
                    text = spaceName.ifBlank { spaceId },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val subtitle = cwd.takeIf { it.isNotBlank() }?.let(Spaces::shortenHomePath) ?: machine
                if (subtitle.isNotEmpty()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = if (cwd.isNotBlank()) FontFamily.Monospace else FontFamily.Default,
                        color = secondaryTint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (previewLoading) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
            }
            IconButton(onClick = { showingSpawn = true }) {
                Icon(
                    imageVector = Icons.Filled.Add,
                    contentDescription = lang.pick(en = "New terminal", zh = "新开终端"),
                    tint = MaterialTheme.colorScheme.primary,
                )
            }
        }

        ConnectionStatusBanner()
        PrimaryTabRow(selectedTabIndex = selectedTab) {
            Tab(
                selected = selectedTab == 0,
                onClick = { selectedTab = 0 },
                text = { Text(lang.pick(en = "Sessions (${matchingSessions.size})", zh = "会话 (${matchingSessions.size})"), maxLines = 1) },
            )
            Tab(
                selected = selectedTab == 1,
                onClick = { selectedTab = 1 },
                text = {
                    val count = gitChanges?.changes?.size
                    Text(
                        if (count != null) lang.pick(en = "Changes ($count)", zh = "变更 ($count)")
                        else lang.pick(en = "Changes", zh = "变更"),
                        maxLines = 1,
                    )
                },
            )
            Tab(
                selected = selectedTab == 2,
                onClick = { selectedTab = 2 },
                text = { Text(lang.pick(en = "Files", zh = "文件"), maxLines = 1) },
            )
        }

        actionError?.let { err ->
            Surface(
                color = MaterialTheme.colorScheme.errorContainer,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        text = err,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { actionError = null }, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Filled.Close, contentDescription = strings.closeLabel, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }

        when (selectedTab) {
            0 -> {
                PullToRefreshBox(
                    isRefreshing = sessionsRefreshing,
                    onRefresh = {
                        scope.launch {
                            sessionsRefreshing = true
                            repo.refresh()
                            sessionsRefreshing = false
                        }
                    },
                    modifier = Modifier.fillMaxSize(),
                ) {
                    Column(modifier = Modifier.fillMaxSize()) {
                        snapshot.error?.let { err ->
                            Text(
                                text = err,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                            )
                        }
                        if (matchingSessions.isEmpty()) {
                            EmptyState(
                                title = lang.pick(en = "No active sessions", zh = "暂无活跃会话"),
                                description = lang.pick(
                                    en = "Start Claude Code, Codex, Antigravity, or a plain terminal here.",
                                    zh = "可以在这里开 Claude Code、Codex、Antigravity 或普通终端。",
                                ),
                            ) {
                                FilledTonalButton(onClick = { showingSpawn = true }) {
                                    Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Text(
                                        text = lang.pick(en = "New terminal", zh = "新开终端"),
                                        modifier = Modifier.padding(start = 6.dp),
                                    )
                                }
                            }
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxSize(),
                                contentPadding = PaddingValues(vertical = 8.dp),
                            ) {
                                items(matchingSessions, key = { it.id }, contentType = { "space-session" }) { agent ->
                                    SpaceSessionManageRow(
                                        agent = agent,
                                        now = now,
                                        lang = lang,
                                        onOpen = { onOpenSession(agent.id) },
                                        onRename = if (agent.source == "herdr") {
                                            {
                                                renamingAgent = agent
                                            }
                                        } else null,
                                        onClose = if (agent.source == "herdr") {
                                            { closingAgent = agent }
                                        } else null,
                                        onAdopt = if (agent.adoptedBotId == null) {
                                            {
                                                scope.launch {
                                                    repo.adoptAgent(agent.id).onFailure { err ->
                                                        actionError = err.message
                                                    }
                                                }
                                            }
                                        } else null,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            1 -> {
                if (cwd.isBlank()) {
                    EmptyState(
                        title = lang.pick(en = "No working directory", zh = "缺少工作目录路径"),
                        description = lang.pick(en = "Git status requires a directory path.", zh = "查看 Git 变更需要目录路径。"),
                    )
                } else {
                    PullToRefreshBox(
                        isRefreshing = gitLoading,
                        onRefresh = { gitRefreshNonce++ },
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        val currentGit = gitChanges
                        if (gitError != null && currentGit == null) {
                            EmptyState(
                                title = lang.pick(en = "Couldn't inspect Git", zh = "无法读取 Git 状态"),
                                description = gitError.orEmpty(),
                            )
                        } else if (currentGit != null && !currentGit.isRepo) {
                            EmptyState(
                                title = lang.pick(en = "Not a Git repository", zh = "当前目录不是 Git 仓库"),
                                description = cwd,
                            )
                        } else if (currentGit != null && currentGit.changes.isEmpty()) {
                            EmptyState(
                                title = lang.pick(en = "Working tree clean", zh = "工作区无未提交更改"),
                                description = currentGit.branch?.let {
                                    lang.pick(en = "Branch: $it", zh = "当前分支：$it")
                                } ?: cwd,
                            )
                        } else if (currentGit != null) {
                            val gq = gitFilter.trim().lowercase()
                            val filteredChanges = if (gq.isEmpty()) {
                                currentGit.changes
                            } else {
                                currentGit.changes.filter { it.path.lowercase().contains(gq) }
                            }
                            val mergeChanges = filteredChanges.filter { it.group == "merge" }
                            val stagedChanges = filteredChanges.filter { it.group == "index" }
                            val unstagedChanges = filteredChanges.filter { it.group != "merge" && it.group != "index" }
                            Column(modifier = Modifier.fillMaxSize()) {
                                gitError?.let { err ->
                                    Text(
                                        text = err,
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.error,
                                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                    )
                                }
                                OutlinedTextField(
                                    value = gitFilter,
                                    onValueChange = { gitFilter = it },
                                    singleLine = true,
                                    placeholder = { Text(lang.pick(en = "Filter changed files", zh = "筛选变更文件")) },
                                    trailingIcon = if (gitFilter.isNotEmpty()) {
                                        {
                                            IconButton(onClick = { gitFilter = "" }) {
                                                Icon(Icons.Filled.Close, contentDescription = strings.closeLabel, modifier = Modifier.size(16.dp))
                                            }
                                        }
                                    } else null,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 16.dp, vertical = 6.dp),
                                )
                                LazyColumn(
                                    modifier = Modifier.weight(1f).fillMaxWidth(),
                                    contentPadding = PaddingValues(vertical = 8.dp),
                                ) {
                                currentGit.branch?.let { branch ->
                                    item(key = "branch-header") {
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(horizontal = 16.dp, vertical = 6.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        ) {
                                            Text(
                                                text = branch,
                                                style = MaterialTheme.typography.labelLarge,
                                                fontFamily = FontFamily.Monospace,
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .background(MaterialTheme.colorScheme.secondaryContainer)
                                                    .padding(horizontal = 8.dp, vertical = 4.dp),
                                            )
                                            val sync = listOfNotNull(
                                                currentGit.ahead?.takeIf { it > 0 }?.let { lang.pick(en = "$it commits not pushed", zh = "$it 次提交未上传") },
                                                currentGit.behind?.takeIf { it > 0 }?.let { lang.pick(en = "$it commits to pull", zh = "$it 次提交未下载") },
                                            ).joinToString(" · ")
                                            if (sync.isNotEmpty()) {
                                                Text(
                                                    text = sync,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = secondaryTint,
                                                )
                                            }
                                        }
                                    }
                                }
                                if (mergeChanges.isNotEmpty()) {
                                    item(key = "hdr-merge") {
                                        GitGroupHeader(lang.pick(en = "Merge conflicts (${mergeChanges.size})", zh = "合并冲突 (${mergeChanges.size})"))
                                    }
                                    items(mergeChanges, key = { "m-${it.path}" }) { change ->
                                        GitChangeRow(change = change, onClick = { openGitChangeDiff(change) })
                                    }
                                }
                                if (stagedChanges.isNotEmpty()) {
                                    item(key = "hdr-staged") {
                                        GitGroupHeader(lang.pick(en = "Ready to commit (${stagedChanges.size})", zh = "准备提交的 (${stagedChanges.size})"))
                                    }
                                    items(stagedChanges, key = { "s-${it.path}" }) { change ->
                                        GitChangeRow(change = change, onClick = { openGitChangeDiff(change) })
                                    }
                                }
                                if (unstagedChanges.isNotEmpty()) {
                                    item(key = "hdr-unstaged") {
                                        GitGroupHeader(lang.pick(en = "Changed files (${unstagedChanges.size})", zh = "改动的文件 (${unstagedChanges.size})"))
                                    }
                                    items(unstagedChanges, key = { "w-${it.path}" }) { change ->
                                        GitChangeRow(change = change, onClick = { openGitChangeDiff(change) })
                                    }
                                }
                            }
                        }
                        }
                    }
                }
            }

            else -> {
                if (cwd.isBlank()) {
                    EmptyState(
                        title = lang.pick(en = "No working directory", zh = "缺少工作目录路径"),
                        description = lang.pick(en = "Browsing files requires a directory path.", zh = "浏览文件需要目录路径。"),
                    )
                } else {
                    Column(modifier = Modifier.fillMaxSize()) {
                        // Breadcrumb & hidden-files toggle bar
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .horizontalScroll(rememberScrollState()),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                BreadcrumbSegment(
                                    label = spaceName.ifBlank { lang.pick(en = "Root", zh = "根目录") },
                                    active = relPath.isEmpty(),
                                    onClick = { relPath = "" },
                                )
                                val segments = relPath.split('/').filter { it.isNotEmpty() }
                                var accumulated = ""
                                segments.forEachIndexed { idx, seg ->
                                    accumulated = if (accumulated.isEmpty()) seg else "$accumulated/$seg"
                                    val targetPath = accumulated
                                    Icon(
                                        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                                        contentDescription = null,
                                        tint = secondaryTint,
                                        modifier = Modifier.size(16.dp),
                                    )
                                    BreadcrumbSegment(
                                        label = seg,
                                        active = idx == segments.lastIndex,
                                        onClick = { relPath = targetPath },
                                    )
                                }
                            }
                            TextButton(onClick = { showHidden = !showHidden }) {
                                Text(
                                    text = if (showHidden) {
                                        lang.pick(en = "Hide hidden files", zh = "不显示隐藏文件")
                                    } else {
                                        lang.pick(en = "Show hidden files", zh = "显示隐藏文件")
                                    },
                                    style = MaterialTheme.typography.labelMedium,
                                )
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
                        OutlinedTextField(
                            value = fileFilter,
                            onValueChange = { fileFilter = it },
                            singleLine = true,
                            placeholder = { Text(lang.pick(en = "Filter files in folder", zh = "筛选当前目录文件")) },
                            trailingIcon = if (fileFilter.isNotEmpty()) {
                                {
                                    IconButton(onClick = { fileFilter = "" }) {
                                        Icon(Icons.Filled.Close, contentDescription = strings.closeLabel, modifier = Modifier.size(16.dp))
                                    }
                                }
                            } else null,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 6.dp),
                        )

                        PullToRefreshBox(
                            isRefreshing = treeLoading,
                            onRefresh = { treeRefreshNonce++ },
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            val fq = fileFilter.trim().lowercase()
                            val visibleEntries = if (fq.isEmpty()) entries else entries.filter { it.name.lowercase().contains(fq) }
                            if (treeError != null && entries.isEmpty()) {
                                EmptyState(
                                    title = lang.pick(en = "Couldn't read directory", zh = "无法读取目录"),
                                    description = treeError.orEmpty(),
                                )
                            } else if (treeLoading && entries.isEmpty()) {
                                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    CircularProgressIndicator(modifier = Modifier.size(28.dp), strokeWidth = 3.dp)
                                }
                            } else if (liveId != null && !treeLoading && visibleEntries.isEmpty()) {
                                EmptyState(
                                    title = lang.pick(en = "Empty directory", zh = "空目录"),
                                    description = relPath.ifBlank { cwd },
                                )
                            } else {
                                Column(modifier = Modifier.fillMaxSize()) {
                                    treeError?.let { err ->
                                        Text(
                                            text = err,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.error,
                                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                                        )
                                    }
                                    LazyColumn(
                                        modifier = Modifier.weight(1f).fillMaxWidth(),
                                        contentPadding = PaddingValues(vertical = 4.dp),
                                    ) {
                                        if (relPath.isNotEmpty()) {
                                            item(key = "up-dir") {
                                                Row(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .heightIn(min = 46.dp)
                                                        .clickable(role = Role.Button) {
                                                            relPath = relPath.substringBeforeLast('/', "")
                                                        }
                                                        .padding(horizontal = 16.dp, vertical = 10.dp),
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                                ) {
                                                    Text("..", fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodyMedium)
                                                    Text(
                                                        text = lang.pick(en = "Parent directory", zh = "返回上一级"),
                                                        style = MaterialTheme.typography.bodySmall,
                                                        color = secondaryTint,
                                                    )
                                                }
                                            }
                                        }
                                        items(visibleEntries, key = { it.path }, contentType = { "fs-entry" }) { entry ->
                                            FsEntryRow(
                                                entry = entry,
                                                onClick = {
                                                    if (entry.isDir) {
                                                        relPath = entry.path
                                                    } else {
                                                        openWorkspaceFile(entry.path)
                                                    }
                                                },
                                            )
                                        }
                                        if (treeTruncated) {
                                            item(key = "truncated") {
                                                Text(
                                                    text = lang.pick(en = "Directory listing truncated.", zh = "目录项过多，已截断显示。"),
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = secondaryTint,
                                                    modifier = Modifier.padding(16.dp),
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showingSpawn) {
        SpawnAgentSheet(
            snapshot = snapshot,
            repository = repo,
            session = session,
            initialSpaceId = spaceId,
            initialCwd = cwd,
            initialMachine = machine,
            onSpawned = { agentId ->
                showingSpawn = false
                onOpenSession(agentId)
            },
            onDismiss = { showingSpawn = false },
        )
    }

    renamingAgent?.let { agent ->
        RenameTerminalDialog(
            title = Spaces.nameToEdit(agent, lang),
            onDismiss = { renamingAgent = null },
            onRename = { title ->
                scope.launch {
                    repo.renameAgent(agent.id, title).onFailure { err ->
                        actionError = err.message
                    }
                }
            },
        )
    }

    closingAgent?.let { agent ->
        AlertDialog(
            onDismissRequest = { closingAgent = null },
            title = { Text(lang.pick(en = "Close terminal session", zh = "关闭终端会话")) },
            text = {
                Text(
                    lang.pick(
                        en = "Close \"${Spaces.title(agent, lang)}\"?",
                        zh = "确定关闭会话“${Spaces.title(agent, lang)}”？",
                    ),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        closingAgent = null
                        scope.launch {
                            repo.closeAgent(agent.id).onFailure { err ->
                                actionError = err.message
                            }
                        }
                    },
                ) {
                    Text(lang.pick(en = "Close", zh = "关闭"), color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { closingAgent = null }) { Text(strings.cancel) }
            },
        )
    }

    previewItem?.let { item ->
        FilePreviewSheet(
            item = item,
            onDismiss = {
                previewItem = null
                scope.launch(Dispatchers.IO) { filePreviews.dismiss(item) }
            },
            filePreviews = filePreviews,
            onLoadFullBytes = session::loadFullFile,
            onOpenComputerLink = { path ->
                previewItem = loadWorkspaceFilePreview(session, path, cwd, effectiveMachine).getOrThrow()
            },
        )
    }
}

@Composable
private fun SpaceSessionManageRow(
    agent: ExternalAgent,
    now: Long,
    lang: UiLanguage,
    onOpen: () -> Unit,
    onRename: (() -> Unit)?,
    onClose: (() -> Unit)?,
    onAdopt: (() -> Unit)?,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val hasMenu = onRename != null || onClose != null || onAdopt != null

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onOpen)
            .padding(start = 16.dp, end = 6.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        ProviderBadge(agent.program, size = 20.dp)
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = Spaces.title(agent, lang),
                style = MaterialTheme.typography.bodyLarge,
                fontWeight = if (agent.unreadDone || agent.attention == "blocked") FontWeight.SemiBold else FontWeight.Normal,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            AgentStateLines(agent, lang, withProject = false, MaterialTheme.typography.bodySmall)
        }
        val time = RelativeStamp.list(Spaces.updatedMs(agent).toDouble(), now, lang = lang)
        if (time.isNotEmpty()) {
            Text(time, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
        BotStatusBadge(status = visualStatus(agent), size = 10.dp)
        if (hasMenu) {
            Box {
                IconButton(onClick = { menuOpen = true }) {
                    Icon(
                        imageVector = Icons.Filled.MoreVert,
                        contentDescription = lang.pick(en = "Session actions", zh = "会话操作"),
                        tint = secondaryTint,
                    )
                }
                DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                    onAdopt?.let {
                        DropdownMenuItem(
                            text = { Text(lang.pick(en = "Adopt into bot", zh = "纳管为机器人对话")) },
                            onClick = {
                                menuOpen = false
                                it()
                            },
                        )
                    }
                    onRename?.let {
                        DropdownMenuItem(
                            text = { Text(lang.pick(en = "Rename", zh = "重命名")) },
                            onClick = {
                                menuOpen = false
                                it()
                            },
                        )
                    }
                    onClose?.let {
                        DropdownMenuItem(
                            text = {
                                Text(
                                    text = lang.pick(en = "Close session", zh = "关闭会话"),
                                    color = MaterialTheme.colorScheme.error,
                                )
                            },
                            onClick = {
                                menuOpen = false
                                it()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GitGroupHeader(title: String) {
    Text(
        text = title,
        style = MaterialTheme.typography.labelLarge,
        color = secondaryTint,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
    )
}

@Composable
private fun GitChangeRow(change: GitChange, onClick: () -> Unit) {
    val lang = LocalAppStrings.current.lang
    val badgeColor = when (change.status.uppercase()) {
        "A", "U" -> AppColors.status.success
        "D", "R" -> MaterialTheme.colorScheme.error
        else -> AppColors.status.warning
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 46.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Text(
            text = when (change.status.uppercase()) {
                "A", "U" -> lang.pick(en = "New", zh = "新")
                "!" -> lang.pick(en = "Conflict", zh = "冲突")
                "D" -> lang.pick(en = "Deleted", zh = "删")
                "R" -> lang.pick(en = "Renamed", zh = "改名")
                else -> lang.pick(en = "Edited", zh = "改")
            },
            style = MaterialTheme.typography.labelMedium,
            color = badgeColor,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .clip(RoundedCornerShape(6.dp))
                .background(badgeColor.copy(alpha = 0.14f))
                .padding(horizontal = 6.dp, vertical = 2.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            val normalizedPath = change.path.replace('\\', '/')
            Text(
                text = Spaces.leafName(change.path),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val dir = normalizedPath.substringBeforeLast('/', "")
            if (dir.isNotEmpty()) {
                Text(
                    text = dir,
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                    maxLines = 1,
                    overflow = TextOverflow.StartEllipsis,
                )
            }
        }
        Icon(
            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
    }
}

@Composable
private fun BreadcrumbSegment(label: String, active: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
        color = if (active) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.primary,
        maxLines = 1,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 4.dp),
    )
}

@Composable
internal fun FsEntryRow(entry: FsEntry, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 46.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .alpha(if (entry.ignored) 0.52f else 1f)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (entry.isDir) {
            Box(
                modifier = Modifier
                    .size(20.dp)
                    .clip(RoundedCornerShape(5.dp))
                    .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = "/",
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }
        } else {
            Icon(
                painter = painterResource(R.drawable.ic_attach_file),
                contentDescription = null,
                tint = secondaryTint,
                modifier = Modifier.size(18.dp),
            )
        }
        Text(
            text = entry.name,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = if (entry.isDir) FontWeight.Medium else FontWeight.Normal,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        entry.size?.takeIf { !entry.isDir }?.let { size ->
            Text(
                text = AttachmentImportRules.formatBytes(size, LocalAppStrings.current.lang),
                style = MaterialTheme.typography.labelSmall,
                color = secondaryTint,
            )
        }
        entry.gitStatus?.takeIf { it.isNotBlank() }?.let { status ->
            Text(
                text = status,
                style = MaterialTheme.typography.labelSmall,
                fontFamily = FontFamily.Monospace,
                color = AppColors.status.warning,
                fontWeight = FontWeight.SemiBold,
            )
        }
        if (entry.isDir) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = secondaryTint,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** The name the person gives a terminal wins over the one its program gave it. */
@Composable
internal fun RenameTerminalDialog(title: String, onDismiss: () -> Unit, onRename: (String) -> Unit) {
    val strings = LocalAppStrings.current
    var text by remember { mutableStateOf(title) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(strings.rename) },
        text = {
            OutlinedTextField(value = text, onValueChange = { text = it }, singleLine = true, modifier = Modifier.fillMaxWidth())
        },
        confirmButton = {
            TextButton(
                onClick = {
                    onDismiss()
                    onRename(text.trim())
                },
                enabled = text.isNotBlank(),
            ) { Text(strings.save) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text(strings.cancel) }
        },
    )
}
