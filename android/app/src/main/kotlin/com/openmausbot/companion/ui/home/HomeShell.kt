package com.openmausbot.companion.ui.home

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.displayCutoutPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.InboxView
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.ui.RosterBar
import com.openmausbot.companion.ui.AccountButton
import com.openmausbot.companion.ui.AppColors
import com.openmausbot.companion.ui.CompanionNavigator
import com.openmausbot.companion.ui.ConnectionStatusBanner
import com.openmausbot.companion.ui.Destination
import com.openmausbot.companion.ui.HomeTab
import com.openmausbot.companion.ui.InboxTrayIcon
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.NewGroupSheet
import com.openmausbot.companion.ui.NewSectionSheet
import com.openmausbot.companion.ui.PAGE_MARGIN
import com.openmausbot.companion.ui.RosterScreen
import com.openmausbot.companion.ui.SpacesScreen
import com.openmausbot.companion.ui.TouchTarget
import com.openmausbot.companion.ui.chromeCapsule
import com.openmausbot.companion.ui.hairline
import com.openmausbot.companion.ui.spaces.SpacesSnapshot
import com.openmausbot.companion.ui.spaces.SpacesTabScreen
import com.openmausbot.companion.ui.spaces.SpawnAgentSheet
import com.openmausbot.companion.ui.updates
import kotlinx.coroutines.launch

/**
 * Primary 3-tab mobile shell: Inbox, Chats, and Spaces, plus a thumb-zone
 * unified create FAB and a minimal 2-control top bar (Search pill + Settings).
 */
@Composable
internal fun HomeShell(
    navigator: CompanionNavigator,
    activeTab: HomeTab,
    onSelectTab: (HomeTab) -> Unit,
    twoPane: Boolean = false,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val state by session.state.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val lang = environment.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    val strings = LocalAppStrings.current
    val scope = rememberCoroutineScope()

    var barsByTab by rememberSaveable(stateSaver = HomeBarsSaver) { mutableStateOf(emptyMap<HomeTab, RosterBar>()) }
    val bar = barsByTab[activeTab] ?: RosterBar()
    var showingCreateSheet by remember { mutableStateOf(false) }
    var showingSpawnSheet by remember { mutableStateOf(false) }
    var showingNewGroup by remember { mutableStateOf(false) }
    var showingNewSection by remember { mutableStateOf(false) }
    var inboxView by remember { mutableStateOf<InboxView?>(null) }
    var markedReadConvIds by remember { mutableStateOf(emptySet<String>()) }

    BackHandler(enabled = bar.searchOpen || bar.query.isNotEmpty()) {
        barsByTab = barsByTab + (activeTab to bar.cancelSearch())
    }

    val spacesSnapshotFlow = environment.spacesRepository?.snapshot
    val spacesSnapshot = if (spacesSnapshotFlow != null) {
        spacesSnapshotFlow.collectAsStateWithLifecycle().value
    } else {
        SpacesSnapshot()
    }

    val isLive = status is Session.Status.Live
    LaunchedEffect(connection?.id) {
        markedReadConvIds = emptySet()
        if (connection == null) inboxView = null
    }
    LaunchedEffect(connection?.id, isLive, activeTab == HomeTab.INBOX) {
        if (connection != null && (isLive || activeTab == HomeTab.INBOX)) {
            session.fetchInbox()?.let { inboxView = it }
        }
    }

    val approvals = remember(state.transcriptInputs) { state.pendingApprovals }
    val updates = remember(state, approvals, lang) { state.updates(approvals, lang) }
    val inboxBadgeCount = remember(updates, inboxView, spacesSnapshot.agents, markedReadConvIds, state.bots, state.rooms) {
        countInboxNeedsYou(
            updates = updates,
            inboxView = inboxView,
            externalAgents = spacesSnapshot.agents,
            markedReadIds = markedReadConvIds,
            state = state,
        )
    }
    val hasUnreadChats = remember(state.bots, state.rooms) {
        state.bots.any { it.hidden != true && (it.unread || it.tasks.orEmpty().any { t -> t.unread == true }) } ||
            state.rooms.any { it.unread }
    }
    val spacesBlockedCount = spacesSnapshot.blockedOrErrorAgents.size
    val hasSpaceActivity = spacesSnapshot.activeOrUnreadCount > 0

    val saveableHolder = rememberSaveableStateHolder()

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.background)
                    .statusBarsPadding()
                    .displayCutoutPadding()
                    .padding(horizontal = PAGE_MARGIN, vertical = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HomeSearchPill(
                    bar = bar,
                    placeholder = when (activeTab) {
                        HomeTab.INBOX -> lang.pick(en = "Search inbox", zh = "搜索收件箱")
                        HomeTab.CHATS -> strings.search
                        HomeTab.SPACES -> lang.pick(en = "Search spaces & sessions", zh = "搜索空间与会话")
                    },
                    onBar = { next -> barsByTab = barsByTab + (activeTab to next) },
                    modifier = Modifier.weight(1f),
                )
                AccountButton(
                    name = connection?.name,
                    onClick = { navigator.push(Destination.Settings) },
                )
            }
        },
        bottomBar = {
            Column {
                HorizontalDivider(thickness = 0.5.dp, color = AppColors.hairline)
                NavigationBar(
                    containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
                    tonalElevation = 0.dp,
                ) {
                NavigationBarItem(
                    selected = activeTab == HomeTab.INBOX,
                    onClick = { onSelectTab(HomeTab.INBOX) },
                    icon = {
                        BadgedBox(
                            badge = {
                                if (inboxBadgeCount > 0) {
                                    Badge(containerColor = AppColors.status.warning) {
                                        Text(if (inboxBadgeCount > 99) "99+" else inboxBadgeCount.toString())
                                    }
                                }
                            },
                        ) {
                            InboxTrayIcon(
                                tint = if (activeTab == HomeTab.INBOX) {
                                    MaterialTheme.colorScheme.onSecondaryContainer
                                } else {
                                    MaterialTheme.colorScheme.onSurfaceVariant
                                },
                                size = 22.dp,
                            )
                        }
                    },
                    label = {
                        Text(
                            text = strings.inbox,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                )
                NavigationBarItem(
                    selected = activeTab == HomeTab.CHATS,
                    onClick = { onSelectTab(HomeTab.CHATS) },
                    icon = {
                        BadgedBox(
                            badge = {
                                if (activeTab != HomeTab.CHATS && hasUnreadChats) {
                                    Badge(containerColor = MaterialTheme.colorScheme.primary)
                                }
                            },
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_chat_bubbles),
                                contentDescription = null,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                    },
                    label = {
                        Text(
                            text = lang.pick(en = "Chats", zh = "对话"),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                )
                NavigationBarItem(
                    selected = activeTab == HomeTab.SPACES,
                    onClick = { onSelectTab(HomeTab.SPACES) },
                    icon = {
                        BadgedBox(
                            badge = {
                                when {
                                    spacesBlockedCount > 0 -> Badge(containerColor = AppColors.status.warning) {
                                        Text(if (spacesBlockedCount > 99) "99+" else spacesBlockedCount.toString())
                                    }
                                    activeTab != HomeTab.SPACES && hasSpaceActivity -> Badge(containerColor = MaterialTheme.colorScheme.primary)
                                }
                            },
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_display),
                                contentDescription = null,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                    },
                    label = {
                        Text(
                            text = lang.pick(en = "Spaces", zh = "空间"),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    },
                )
            }
            }
        },
        floatingActionButton = {
            if (activeTab == HomeTab.CHATS) {
                FloatingActionButton(
                    shape = CircleShape,
                    onClick = { showingCreateSheet = true },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary,
                ) {
                    Icon(
                        imageVector = Icons.Filled.Add,
                        contentDescription = lang.pick(en = "New session", zh = "新建会话"),
                    )
                }
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            ConnectionStatusBanner()
            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            saveableHolder.SaveableStateProvider(activeTab) {
                when (activeTab) {
                    HomeTab.INBOX -> InboxTabScreen(
                        externalAgents = spacesSnapshot.agents,
                        query = bar.query,
                        inboxView = inboxView,
                        markedReadIds = markedReadConvIds,
                        onMarkedRead = { markedReadConvIds = markedReadConvIds + it },
                        onClearMarkedRead = { markedReadConvIds = emptySet() },
                        onInboxViewUpdated = { inboxView = it },
                        onOpenChat = navigator::open,
                        onOpenExternalSession = { navigator.push(Destination.ExternalSession(it)) },
                        onRefreshExternal = { environment.spacesRepository?.refresh() },
                    )
                    HomeTab.CHATS -> RosterScreen(
                        navigator = navigator,
                        embeddedInHome = true,
                        externalQuery = bar.query,
                        externalSearchOpen = bar.searchOpen,
                    )
                    HomeTab.SPACES -> SpacesTabScreen(
                        showConnectionBanner = false,
                        query = bar.query,
                        onOpenSpace = navigator::push,
                        onOpenSession = { navigator.push(Destination.ExternalSession(it)) },
                    )
                }
            }
            }
        }
    }

    if (showingCreateSheet) {
        CreateSessionSheet(
            onOpenChat = { chat ->
                navigator.open(chat)
            },
            onOpenNewGroup = { showingNewGroup = true },
            onOpenNewSection = { showingNewSection = true },
            onLaunchCliAgent = {
                showingSpawnSheet = true
            },
            onDismiss = { showingCreateSheet = false },
        )
    }

    if (showingSpawnSheet) {
        SpawnAgentSheet(
            snapshot = spacesSnapshot,
            repository = environment.spacesRepository,
            session = session,
            onSpawned = { agentId ->
                showingSpawnSheet = false
                navigator.push(Destination.ExternalSession(agentId))
            },
            onDismiss = { showingSpawnSheet = false },
        )
    }

    if (showingNewSection) {
        NewSectionSheet(onDismiss = { showingNewSection = false })
    }

    if (showingNewGroup) {
        NewGroupSheet(
            onCreated = { room ->
                showingNewGroup = false
                navigator.open(Chat.RoomChat(room))
            },
            onDismiss = { showingNewGroup = false },
        )
    }
}

@Composable
private fun HomeSearchPill(
    bar: RosterBar,
    placeholder: String,
    onBar: (RosterBar) -> Unit,
    modifier: Modifier = Modifier,
) {
    val lang = LocalAppStrings.current.lang
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    var wasOpen by remember { mutableStateOf(false) }

    LaunchedEffect(bar.searchOpen) {
        if (wasOpen && !bar.searchOpen) focusManager.clearFocus()
        wasOpen = bar.searchOpen
    }

    Row(
        modifier = modifier
            .heightIn(min = 44.dp)
            .chromeCapsule()
            .padding(start = 12.dp, end = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Search,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(20.dp),
        )
        Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            BasicTextField(
                value = bar.query,
                onValueChange = { next ->
                    val opened = if (bar.searchOpen) bar else bar.openSearch()
                    onBar(opened.typed(next))
                },
                singleLine = true,
                textStyle = MaterialTheme.typography.bodyLarge.copy(
                    color = MaterialTheme.colorScheme.onSurface,
                ),
                cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                decorationBox = { innerTextField ->
                    Box(contentAlignment = Alignment.CenterStart) {
                        if (bar.query.isEmpty()) {
                            Text(
                                text = placeholder,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        innerTextField()
                    }
                },
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { contentDescription = placeholder }
                    .focusRequester(focus)
                    .onFocusChanged { state ->
                        if (state.isFocused && !bar.searchOpen) {
                            onBar(bar.openSearch())
                        }
                    },
            )
        }
        if (bar.searchOpen || bar.query.isNotEmpty()) {
            TouchTarget(
                onClick = {
                    onBar(bar.cancelSearch())
                    focusManager.clearFocus()
                },
                size = 36.dp,
                contentDescription = lang.pick(en = "Close search", zh = "关闭搜索"),
            ) {
                Icon(
                    imageVector = Icons.Filled.Close,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

private val HomeBarsSaver = listSaver<Map<HomeTab, RosterBar>, Any>(
    save = { map ->
        map.entries.flatMap { (tab, bar) -> listOf(tab.name, bar.searchOpen, bar.query) }
    },
    restore = { list ->
        buildMap {
            var i = 0
            while (i + 2 < list.size) {
                val tab = runCatching { HomeTab.valueOf(list[i] as String) }.getOrNull()
                val open = list[i + 1] as? Boolean ?: false
                val q = list[i + 2] as? String ?: ""
                if (tab != null) put(tab, RosterBar(searchOpen = open, query = q))
                i += 3
            }
        }
    },
)
