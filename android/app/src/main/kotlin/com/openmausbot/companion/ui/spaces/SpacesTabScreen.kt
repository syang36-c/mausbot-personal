package com.openmausbot.companion.ui.spaces

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.zIndex
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.AgyProjectGroup
import com.openmausbot.companion.core.ExternalAgent
import com.openmausbot.companion.core.MachineSection
import com.openmausbot.companion.core.SpaceGroup
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.SpacesFilter
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.ConnectionStatusBanner
import com.openmausbot.companion.ui.Destination
import com.openmausbot.companion.ui.EmptyState
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.hairline
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SpacesTabScreen(
    showConnectionBanner: Boolean = true,
    query: String = "",
    onOpenSpace: (Destination.SpaceDetail) -> Unit,
    onOpenSession: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val connection by session.connection.collectAsStateWithLifecycle()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val scope = rememberCoroutineScope()

    val repo = environment.spacesRepository ?: remember(session) { SpacesRepository(scope, session) }
    val snapshot by repo.snapshot.collectAsStateWithLifecycle()

    LaunchedEffect(connection?.id) {
        if (environment.spacesRepository == null && connection != null && !snapshot.loaded) {
            repo.refresh()
        }
    }

    var filter by rememberSaveable { mutableStateOf(SpacesFilter.ALL) }
    var expandedSpaceIds by remember { mutableStateOf(emptySet<String>()) }
    var refreshing by remember { mutableStateOf(false) }
    var spawnTargetSpace by remember { mutableStateOf<Destination.SpaceDetail?>(null) }
    var showingBrowseSheet by remember { mutableStateOf(false) }
    var showingQuickSpawn by remember { mutableStateOf(false) }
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

    val filteredSections = remember(snapshot.sections, filter, query) {
        Spaces.filterSections(snapshot.sections, filter, query)
    }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                repo.refresh()
                refreshing = false
            }
        },
        modifier = modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        if (showConnectionBanner) ConnectionStatusBanner(Modifier.align(Alignment.TopCenter).zIndex(1f))
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 4.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item(key = "spaces-filter-chips", contentType = "chips") {
                SpacesFilterChipRow(
                    selected = filter,
                    onSelect = { filter = it },
                    onBrowseComputer = { showingBrowseSheet = true },
                    lang = lang,
                )
            }

            snapshot.error?.let { err ->
                item(key = "spaces-error", contentType = "error") {
                    Text(
                        text = err,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                    )
                }
            }

            if (!snapshot.loaded && snapshot.sections.isEmpty()) {
                item(key = "loading", contentType = "loading") {
                    Box(
                        modifier = Modifier.fillMaxWidth().padding(48.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        CircularProgressIndicator(modifier = Modifier.size(28.dp), strokeWidth = 3.dp)
                    }
                }
            } else if (filteredSections.all { it.spaces.isEmpty() && it.agyProjects.isEmpty() && it.unspacedAgents.isEmpty() }) {
                item(key = "empty-spaces", contentType = "empty") {
                    EmptyState(
                        title = lang.pick(en = "No matching spaces", zh = "暂无匹配空间"),
                        description = if (filter == SpacesFilter.ACTIVE) {
                            lang.pick(
                                en = "No active CLI or desktop sessions right now.",
                                zh = "当前没有活跃或待处理的会话。",
                            )
                        } else {
                            lang.pick(
                                en = "Workspace spaces and CLI sessions from your desktop appear here.",
                                zh = "电脑端打开的工作空间和 CLI 会话会显示在这里。",
                            )
                        },
                        modifier = Modifier.padding(top = 40.dp),
                    ) {
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            OutlinedButton(onClick = { showingBrowseSheet = true }) {
                                Text(lang.pick(en = "Browse PC", zh = "浏览电脑"))
                            }
                            if (snapshot.spaces.isNotEmpty() || snapshot.agyProjects.isNotEmpty()) {
                                FilledTonalButton(onClick = { showingQuickSpawn = true }) {
                                    Text(lang.pick(en = "Launch", zh = "启动代理"))
                                }
                            }
                        }
                    }
                }
            } else {
                filteredSections.forEach { section ->
                    if (section.spaces.isEmpty() && section.agyProjects.isEmpty() && section.unspacedAgents.isEmpty()) {
                        return@forEach
                    }
                    item(key = "machine-${section.key}", contentType = "machine-header") {
                        MachineHeaderRow(section = section, lang = lang)
                    }

                    items(section.spaces, key = { "space-${it.space.id}" }, contentType = { "space-card" }) { group ->
                        SpaceCard(
                            group = group,
                            expanded = group.space.id in expandedSpaceIds,
                            now = now,
                            lang = lang,
                            onToggleExpand = {
                                val id = group.space.id
                                expandedSpaceIds = if (id in expandedSpaceIds) expandedSpaceIds - id else expandedSpaceIds + id
                            },
                            onOpenSpace = {
                                onOpenSpace(
                                    Destination.SpaceDetail(
                                        spaceId = group.space.id,
                                        spaceName = group.space.name.ifBlank { group.space.id },
                                        machine = group.space.machine.ifBlank { section.key },
                                        cwd = group.space.cwd,
                                    ),
                                )
                            },
                            onLaunchClick = {
                                spawnTargetSpace = Destination.SpaceDetail(
                                    spaceId = group.space.id,
                                    spaceName = group.space.name.ifBlank { group.space.id },
                                    machine = group.space.machine.ifBlank { section.key },
                                    cwd = group.space.cwd,
                                )
                            },
                            onOpenSession = onOpenSession,
                        )
                    }

                    items(
                        section.agyProjects,
                        key = { "agy-${section.key}-${it.project.id}" },
                        contentType = { "agy-card" },
                    ) { proj ->
                        AgyProjectCard(
                            group = proj,
                            machine = section.key,
                            now = now,
                            lang = lang,
                            onOpenSpace = {
                                val projCwd = proj.project.cwd.orEmpty()
                                if (projCwd.isNotBlank()) {
                                    onOpenSpace(
                                        Destination.SpaceDetail(
                                            spaceId = proj.project.id,
                                            spaceName = proj.project.name.ifBlank { proj.project.id },
                                            machine = section.key,
                                            cwd = projCwd,
                                        ),
                                    )
                                }
                            },
                            onOpenSession = onOpenSession,
                        )
                    }

                    if (section.unspacedAgents.isNotEmpty()) {
                        item(key = "unspaced-hdr-${section.key}", contentType = "subheader") {
                            Text(
                                text = lang.pick(en = "Standalone sessions", zh = "独立会话"),
                                style = MaterialTheme.typography.labelLarge,
                                color = secondaryTint,
                                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
                            )
                        }
                        items(
                            section.unspacedAgents,
                            key = { "unspaced-${it.id}" },
                            contentType = { "session-row" },
                        ) { agent ->
                            Surface(
                                color = MaterialTheme.colorScheme.surfaceContainer,
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 16.dp)
                                    .border(0.5.dp, AppColors.hairline, RoundedCornerShape(12.dp)),
                            ) {
                                ExternalAgentRow(
                                    agent = agent,
                                    now = now,
                                    showSourceBadge = true,
                                    onClick = { onOpenSession(agent.id) },
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    spawnTargetSpace?.let { target ->
        SpawnAgentSheet(
            snapshot = snapshot,
            repository = repo,
            session = session,
            initialSpaceId = target.spaceId,
            initialCwd = target.cwd,
            initialMachine = target.machine,
            onSpawned = { agentId ->
                spawnTargetSpace = null
                onOpenSession(agentId)
            },
            onDismiss = { spawnTargetSpace = null },
        )
    }

    if (showingQuickSpawn) {
        SpawnAgentSheet(
            snapshot = snapshot,
            repository = repo,
            session = session,
            onSpawned = { agentId ->
                showingQuickSpawn = false
                onOpenSession(agentId)
            },
            onDismiss = { showingQuickSpawn = false },
        )
    }

    if (showingBrowseSheet) {
        BrowseComputerSheet(
            sections = snapshot.sections,
            lang = lang,
            onOpen = { dest ->
                showingBrowseSheet = false
                onOpenSpace(dest)
            },
            onDismiss = { showingBrowseSheet = false },
        )
    }
}

@Composable
private fun SpacesFilterChipRow(
    selected: SpacesFilter,
    onSelect: (SpacesFilter) -> Unit,
    onBrowseComputer: () -> Unit,
    lang: UiLanguage,
) {
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 4.dp),
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items(SpacesFilter.entries.toList(), key = { it.name }) { filter ->
            val active = filter == selected
            val label = when (filter) {
                SpacesFilter.ALL -> lang.pick(en = "All", zh = "全部")
                SpacesFilter.ACTIVE -> lang.pick(en = "Active", zh = "活跃")
                SpacesFilter.HIDE_EMPTY -> lang.pick(en = "With sessions", zh = "有会话")
            }
            Box(
                modifier = Modifier
                    .heightIn(min = 34.dp)
                    .background(
                        if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                        CircleShape,
                    )
                    .border(
                        width = 0.5.dp,
                        color = if (active) Color.Transparent else AppColors.hairline,
                        shape = CircleShape,
                    )
                    .clip(CircleShape)
                    .clickable(role = Role.Tab) { onSelect(filter) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = label,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (active) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
        item(key = "browse-pc") {
            Box(
                modifier = Modifier
                    .heightIn(min = 34.dp)
                    .background(MaterialTheme.colorScheme.surfaceContainer, CircleShape)
                    .border(0.5.dp, AppColors.hairline, CircleShape)
                    .clip(CircleShape)
                    .clickable(role = Role.Button, onClick = onBrowseComputer)
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = lang.pick(en = "Browse PC", zh = "浏览电脑"),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
        }
    }
}

@Composable
private fun MachineHeaderRow(section: MachineSection, lang: UiLanguage) {
    val name = when (section.key) {
        "win32" -> lang.pick(en = "This computer", zh = "这台电脑")
        "wsl" -> "WSL"
        else -> section.key
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            modifier = Modifier
                .size(8.dp)
                .clip(CircleShape)
                .background(if (section.connected) AppColors.status.success else MaterialTheme.colorScheme.outlineVariant),
        )
        Text(
            text = name,
            style = MaterialTheme.typography.labelLarge,
            color = secondaryTint,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun SpaceCard(
    group: SpaceGroup,
    expanded: Boolean,
    now: Long,
    lang: UiLanguage,
    onToggleExpand: () -> Unit,
    onOpenSpace: () -> Unit,
    onLaunchClick: () -> Unit,
    onOpenSession: (String) -> Unit,
) {
    val space = group.space
    val shown = if (expanded) group.sessions else Spaces.visible(group.sessions)
    val hiddenCount = group.sessions.size - shown.size

    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .border(0.5.dp, AppColors.hairline, RoundedCornerShape(12.dp)),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clickable(role = Role.Button, onClick = onOpenSpace)
                        .padding(start = 16.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val accent = workspaceAccentColor(space.color)
                    Box(
                        modifier = Modifier
                            .size(28.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(accent.copy(alpha = 0.14f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = space.name.trim().take(1).uppercase().ifEmpty { "·" },
                            color = accent,
                            fontWeight = FontWeight.SemiBold,
                            fontSize = 14.sp,
                        )
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = space.name.ifBlank { space.id },
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (space.cwd.isNotBlank()) {
                            Text(
                                text = Spaces.shortenHomePath(space.cwd),
                                style = MaterialTheme.typography.bodySmall,
                                fontFamily = FontFamily.Monospace,
                                color = secondaryTint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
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
                IconButton(
                    onClick = onLaunchClick,
                    modifier = Modifier.padding(end = 4.dp),
                ) {
                    Icon(
                        imageVector = Icons.Filled.Add,
                        contentDescription = lang.pick(en = "Launch agent", zh = "启动代理"),
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.size(20.dp),
                    )
                }
            }

            if (shown.isNotEmpty()) {
                Column(modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
                    shown.forEach { agent ->
                        ExternalAgentRow(
                            agent = agent,
                            now = now,
                            showSourceBadge = agent.source != "herdr",
                            onClick = { onOpenSession(agent.id) },
                        )
                    }
                    if (hiddenCount > 0) {
                        TextButton(
                            onClick = onToggleExpand,
                            modifier = Modifier.padding(start = 42.dp),
                        ) {
                            Text(lang.pick(en = "Show $hiddenCount more", zh = "再显示 $hiddenCount 项"))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AgyProjectCard(
    group: AgyProjectGroup,
    machine: String,
    now: Long,
    lang: UiLanguage,
    onOpenSpace: () -> Unit,
    onOpenSession: (String) -> Unit,
) {
    val proj = group.project
    val clickable = !proj.cwd.isNullOrBlank()
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainer,
        shape = RoundedCornerShape(12.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .border(0.5.dp, AppColors.hairline, RoundedCornerShape(12.dp)),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .then(if (clickable) Modifier.clickable(role = Role.Button, onClick = onOpenSpace) else Modifier)
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(modifier = Modifier.size(28.dp), contentAlignment = Alignment.Center) {
                    Icon(
                        painter = painterResource(R.drawable.ic_provider_antigravity),
                        contentDescription = null,
                        tint = Color.Unspecified,
                        modifier = Modifier.size(22.dp),
                    )
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = proj.name.ifBlank { proj.id },
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val sub = proj.cwd?.let(Spaces::shortenHomePath) ?: machine
                    Text(
                        text = sub,
                        style = MaterialTheme.typography.bodySmall,
                        fontFamily = if (proj.cwd != null) FontFamily.Monospace else FontFamily.Default,
                        color = secondaryTint,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                if (clickable) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        contentDescription = null,
                        tint = secondaryTint,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }
            if (group.sessions.isNotEmpty()) {
                Column(modifier = Modifier.fillMaxWidth().padding(bottom = 6.dp)) {
                    group.sessions.forEach { agent ->
                        ExternalAgentRow(
                            agent = agent,
                            now = now,
                            showSourceBadge = false,
                            onClick = { onOpenSession(agent.id) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun ExternalAgentRow(
    agent: ExternalAgent,
    now: Long,
    showSourceBadge: Boolean = false,
    onClick: () -> Unit,
) {
    val emphasised = agent.unreadDone || agent.attention == "blocked"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(modifier = Modifier.size(28.dp), contentAlignment = Alignment.Center) {
            ProviderBadge(agent.program, size = 18.dp)
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = Spaces.title(agent),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = if (emphasised) FontWeight.SemiBold else FontWeight.Normal,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false),
                )
                if (showSourceBadge && agent.source.isNotBlank()) {
                    Text(
                        text = Spaces.sourceLabel(agent.source),
                        style = MaterialTheme.typography.labelSmall,
                        color = secondaryTint,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(MaterialTheme.colorScheme.surfaceVariant)
                            .padding(horizontal = 5.dp, vertical = 1.dp),
                    )
                }
            }
            Spaces.subtitle(agent)?.let { msg ->
                Text(
                    text = msg,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (agent.attention == "blocked") AppColors.status.warning else secondaryTint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        ExternalAgentStatusDot(agent, now)
        val age = Spaces.relativeAge(agent.updatedAt, now)
        if (age.isNotEmpty()) {
            Text(
                text = age,
                style = MaterialTheme.typography.labelSmall.copy(fontFeatureSettings = "tnum"),
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
internal fun ExternalAgentStatusDot(agent: ExternalAgent, nowMs: Long = System.currentTimeMillis()) {
    when {
        agent.attention == "working" -> {
            if (Spaces.isStaleWorking(agent, nowMs)) {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .border(1.5.dp, AppColors.status.success.copy(alpha = 0.55f), CircleShape),
                )
            } else {
                Box(
                    modifier = Modifier
                        .size(8.dp)
                        .clip(CircleShape)
                        .background(AppColors.status.success),
                )
            }
        }
        agent.attention == "blocked" -> Box(
            modifier = Modifier.size(10.dp).clip(CircleShape).background(AppColors.status.warning),
        )
        agent.attention == "error" -> Box(
            modifier = Modifier.size(10.dp).clip(CircleShape).background(MaterialTheme.colorScheme.error),
        )
        agent.unreadDone || agent.attention == "done" -> Box(
            modifier = Modifier.size(8.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primary),
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BrowseComputerSheet(
    sections: List<MachineSection>,
    lang: UiLanguage,
    onOpen: (Destination.SpaceDetail) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val machineOptions = remember(sections) {
        (listOf("win32", "wsl") + sections.map { it.key }).distinct()
    }
    var selectedMachine by rememberSaveable { mutableStateOf(machineOptions.firstOrNull() ?: "win32") }
    var pathText by rememberSaveable { mutableStateOf("~") }

    val quickJumps = remember(selectedMachine, lang) {
        buildList {
            add("~" to lang.pick(en = "Home (~)", zh = "主目录 (~)"))
            add("~/Desktop" to lang.pick(en = "Desktop", zh = "桌面"))
            add("~/Downloads" to lang.pick(en = "Downloads", zh = "下载"))
            if (selectedMachine == "wsl") {
                add("~/project" to lang.pick(en = "Projects", zh = "项目"))
            }
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = lang.pick(en = "Browse computer files", zh = "浏览电脑文件"),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                machineOptions.forEach { m ->
                    val label = when (m) {
                        "win32" -> lang.pick(en = "This computer", zh = "这台电脑")
                        "wsl" -> "WSL"
                        else -> m
                    }
                    FilterChip(
                        selected = selectedMachine == m,
                        onClick = { selectedMachine = m },
                        label = { Text(label) },
                    )
                }
            }
            Text(
                text = lang.pick(en = "Quick locations", zh = "常用目录"),
                style = MaterialTheme.typography.labelLarge,
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                quickJumps.forEach { (jumpPath, label) ->
                    FilledTonalButton(
                        onClick = {
                            onOpen(
                                Destination.SpaceDetail(
                                    spaceId = "browse:$selectedMachine:$jumpPath",
                                    spaceName = Spaces.leafName(jumpPath),
                                    machine = selectedMachine,
                                    cwd = jumpPath,
                                    initialTab = 2,
                                ),
                            )
                        },
                    ) {
                        Text(label)
                    }
                }
            }
            OutlinedTextField(
                value = pathText,
                onValueChange = { pathText = it },
                singleLine = true,
                label = { Text(lang.pick(en = "Custom path", zh = "自定义路径")) },
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
            ) {
                TextButton(onClick = onDismiss) {
                    Text(lang.pick(en = "Cancel", zh = "取消"))
                }
                val cleanPath = pathText.trim()
                Button(
                    enabled = cleanPath.isNotEmpty(),
                    onClick = {
                        onOpen(
                            Destination.SpaceDetail(
                                spaceId = "browse:$selectedMachine:$cleanPath",
                                spaceName = Spaces.leafName(cleanPath),
                                machine = selectedMachine,
                                cwd = cleanPath,
                                initialTab = 2,
                            ),
                        )
                    },
                ) {
                    Text(lang.pick(en = "Open folder", zh = "打开目录"))
                }
            }
        }
    }
}
