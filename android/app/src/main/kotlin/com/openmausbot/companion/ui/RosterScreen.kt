package com.openmausbot.companion.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Create
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.zIndex
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.openmausbot.companion.R
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatSummary
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.PausedState
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.SearchHit
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.chatSummaries
import com.openmausbot.companion.core.compactThreads
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.localizedTitle
import com.openmausbot.companion.core.sidebarMainThreadId
import java.util.Locale
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The roster — the port of `ios/App/ChatListView.swift`.
 *
 * Messages-shaped: a header with you on the left and settings on the right, your
 * groups across the top, every bot below with the unread dot in the bot's own
 * colour at the left edge, and a bar floating at the bottom. The bar's pill is
 * Updates — only the bots that need you, are working, or have something you have
 * not read — beside round search and new-bot buttons. Everything scrolls under
 * the bar, which is why the list leaves [BAR_CLEARANCE] below its last row.
 *
 * Ordering is not decided here. `chatSummaries` (`:core`) folds pinned → unread →
 * last activity and hides hidden bots; [RosterLayout] decides which of those are
 * rows and which are tiles; the screen renders what it is handed.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalFoundationApi::class)
@Composable
fun RosterScreen(
    navigator: CompanionNavigator,
    embeddedInHome: Boolean = false,
    externalQuery: String? = null,
    externalSearchOpen: Boolean = false,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val context = LocalContext.current
    LaunchedEffect(context) { UiPreferences.init(context) }
    val showProviderIcons by UiPreferences.showProviderIcons.collectAsStateWithLifecycle()
    val state by session.state.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    // The same preference the transcript folds by, from the same store: a reader
    // who turned activity off must not still read tool names here.
    val activityDetail by environment.chatPreferences.activityDetail.collectAsStateWithLifecycle()
    val language by environment.chatPreferences.language.collectAsStateWithLifecycle()
    val strings = remember(language) { AppStrings.forLanguage(language) }

    var bar by rememberSaveable(stateSaver = RosterBarSaver) { mutableStateOf(RosterBar()) }
    var hits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var showingNewGroup by remember { mutableStateOf(false) }
    // One createBot at a time: a second tap while the first is in flight
    // would race two bots into existence.
    var creatingBot by remember { mutableStateOf(false) }
    var creatingEveryone by remember { mutableStateOf(false) }
    var managingThreads by remember { mutableStateOf<Chat?>(null) }
    var expandedThreadBots by rememberSaveable(stateSaver = StringSetSaver) { mutableStateOf(emptySet<String>()) }
    var contextMenuBot by remember { mutableStateOf<Bot?>(null) }
    var deletingBot by remember { mutableStateOf<Bot?>(null) }
    var deletingRoom by remember { mutableStateOf<Room?>(null) }
    var inspectingBot by remember { mutableStateOf<Bot?>(null) }
    var categoryFilter by rememberSaveable { mutableStateOf(RosterCategoryFilter.ALL) }
    var paused by remember { mutableStateOf<PausedState?>(null) }
    var confirmingPauseAll by remember { mutableStateOf(false) }
    var changingPause by remember { mutableStateOf(false) }
    val setEveryBotPaused: (Boolean) -> Unit = { pause ->
        if (!changingPause) {
            changingPause = true
            scope.launch {
                try {
                    session.setEveryBotPaused(pause)?.let { paused = it }
                } finally {
                    changingPause = false
                }
            }
        }
    }

    val query = externalQuery ?: bar.query
    val effectiveSearchOpen = if (embeddedInHome) externalSearchOpen || query.isNotEmpty() else bar.searchOpen

    // Local filtering is always on; the computer is only asked past two
    // characters and after a quiet moment (§10).
    LaunchedEffect(query) {
        when (val decision = SearchPolicy.decide(query)) {
            SearchPolicy.Decision.Clear -> {
                hits = emptyList()
                searching = false
            }
            is SearchPolicy.Decision.Remote -> {
                // Hits for the previous text must not stay tappable under the new one.
                hits = emptyList()
                searching = true
                delay(SearchPolicy.DEBOUNCE_MILLIS)
                hits = session.search(decision.query)
                searching = false
            }
        }
    }

    // Folding the fleet walks every thread's transcript, so it is keyed on the
    // transcript inputs and the activity level alone: typing filters the fold instead of
    // repeating it.
    val lang = language.ui
    val fleet = state.transcriptInputs
    val summaries = remember(fleet, activityDetail, lang) { state.chatSummaries(activityDetail, lang) }
    // Only a search has rows to filter; the unsearched roster is assembled
    // section by section below.
    val rows = remember(summaries, query, state.queuedThreadIds) {
        rosterThreadRows(summaries, query, state.queuedThreadIds)
    }
    val approvals = remember(fleet) { state.pendingApprovals }
    val waiting = remember(fleet, approvals) { RosterLayout.waitingChats(state, approvals) }
    // One pass over the fleet rather than one per row: resolving a face walks the
    // chat's visible transcript.
    val faces = remember(fleet, summaries) {
        summaries.associate { it.id to MausState.forChat(it.chat, state) }
    }
    val summariesById = remember(summaries) { summaries.associateBy { it.id } }
    // Hoisted out of the list: read inside a lazy item, `state` would make that
    // item's recompose scope the whole fleet.
    val rooms = state.rooms
    val tiles = remember(rooms, state.bots) {
        rooms.associate { it.id to RosterLayout.memberBots(state, it) }
    }
    var searchFilter by rememberSaveable { mutableStateOf(SearchFilter.ALL) }
    var plusMenuOpen by remember { mutableStateOf(false) }

    BackHandler(
        enabled = (!embeddedInHome && bar.searchOpen) || showingNewGroup || managingThreads != null || plusMenuOpen,
    ) {
        when {
            plusMenuOpen -> plusMenuOpen = false
            showingNewGroup -> showingNewGroup = false
            managingThreads != null -> managingThreads = null
            !embeddedInHome && bar.searchOpen -> bar = RosterBar()
        }
    }
    var collapsedSections by rememberSaveable(stateSaver = StringSetSaver) {
        mutableStateOf(emptySet<String>())
    }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    val lifecycleOwner = LocalLifecycleOwner.current
    val isLive = status is Session.Status.Live
    // A config frame says only that something changed, so the pause is read again each time one lands and each time the roster is shown.
    val configChanges by session.configChanges.collectAsStateWithLifecycle()
    LaunchedEffect(lifecycleOwner, connection?.id, isLive, configChanges) {
        if (!isLive) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            session.fetchPaused()?.let { paused = it }
        }
    }
    LaunchedEffect(lifecycleOwner) {
        lifecycleOwner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            now = System.currentTimeMillis()
            while (true) {
                delay(RELATIVE_TIME_TICK_MILLIS)
                now = System.currentTimeMillis()
            }
        }
    }
    val selectedRoomId = when (val destination = navigator.current) {
        is Destination.Chat -> (destination.target as? ChatTarget.Room)?.roomId
        else -> null
    }
    // The department accents have a dark and a light pair; read the theme the
    // screen is actually drawn in rather than the system default, because the
    // person can pin light mode over a dark system.
    val isDark = MaterialTheme.colorScheme.background.luminance() < 0.5f

    // Pinned tiles at the top of the sidebar (PC layout): Chief of Staff ALWAYS first + pinned bots.
    val pinnedTiles: List<Bot> = remember(state.bots) {
        buildList {
            state.bots.filter { it.hidden != true && it.chiefOfStaff == true }.forEach { add(it) }
            state.pinnedBots.forEach { bot ->
                if (none { it.id == bot.id }) add(bot)
            }
        }
    }
    val pinnedIds = remember(pinnedTiles) { pinnedTiles.map { it.id }.toSet() }

    val openChat: (Chat) -> Unit = { chat ->
        navigator.open(
            if (chat is Chat.BotChat) environment.chatPreferences.restoringThread(chat, connection?.id) else chat,
        )
    }

    val row: @Composable (ChatSummary, Boolean) -> Unit = { summary, compact ->
        val botChat = summary.chat as? Chat.BotChat
        val bot = botChat?.bot
        val room = (summary.chat as? Chat.RoomChat)?.room
        val threadMatches = if (bot == null) emptyList() else matchingThreads(bot, query, state.queuedThreadIds)
        val isExpanded = !compact && bot != null && (bot.id in expandedThreadBots || threadMatches.isNotEmpty())
        Column(modifier = Modifier.fillMaxWidth()) {
            HomeRow(
                chat = summary.chat,
                preview = summary.preview,
                time = if (summary.lastActivity > 0) {
                    RelativeStamp.list(summary.lastActivity, now, locale = Locale.getDefault(), lang = lang)
                } else {
                    ""
                },
                face = faces[summary.id] ?: MausState.IDLE,
                waiting = summary.id in waiting,
                onClick = { openChat(summary.chat) },
                onLongClick = when {
                    bot != null -> { { contextMenuBot = bot } }
                    room != null && !room.isEveryoneRoom() -> { { deletingRoom = room } }
                    else -> null
                },
                showProviderIcon = showProviderIcons,
                roomMembers = room?.let { tiles[it.id] }.orEmpty(),
                threadsExpanded = isExpanded,
                compact = compact,
                onNewThread = if (compact && bot != null) {
                    {
                        scope.launch {
                            session.createTask(bot, null)?.let { updated ->
                                navigator.open(Chat.BotChat(updated))
                            }
                        }
                    }
                } else {
                    null
                },
                onToggleThreads = if (!compact) {
                    bot?.let { b ->
                        {
                            haptics.play(HapticCue.SELECT)
                            expandedThreadBots = if (b.id in expandedThreadBots) {
                                expandedThreadBots - b.id
                            } else {
                                expandedThreadBots + b.id
                            }
                        }
                    }
                } else {
                    null
                },
            )
            if (bot != null && isExpanded) {
                val now = System.currentTimeMillis()
                val shownThreads = threadMatches.ifEmpty { bot.compactThreads(now, state.queuedThreadIds) }
                val mainId = bot.sidebarMainThreadId()
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 66.dp, end = 16.dp, bottom = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    shownThreads.forEach { task ->
                        val isMain = task.threadId == mainId
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .clickable {
                                    val targetBot = bot.forTask(task.threadId) ?: bot
                                    navigator.open(Chat.BotChat(targetBot))
                                }
                                .padding(horizontal = 10.dp, vertical = 7.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = if (task.title.isBlank()) strings.untitledLabel else task.localizedTitle(strings.lang),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            if (isMain) {
                                Text(
                                    text = strings.mainThreadBadge,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Box(modifier = Modifier.fillMaxSize()) {
            val searchingNow = query.isNotEmpty()
            val nothingToList = if (!searchingNow) {
                !RosterLayout.listsAnyBot(summaries) && state.rooms.isEmpty() && hits.isEmpty()
            } else {
                SearchPolicy.nothingToShow(searchFilter, rows, hits, searching)
            }
            // No cursor yet means the first hydrate hasn't landed: "no bots" would be a lie while connecting.
            if (nothingToList && (searchingNow || state.cursor != null)) {
                EmptyState(
                    title = if (!searchingNow) strings.noBotsYet else strings.nothingMatches,
                    description = if (!searchingNow) {
                        strings.noBotsDescription
                    } else {
                        "“$query”"
                    },
                )
            }

            // Embedded in Home the status is the first row, so it never covers the chips beneath it.
            if (!embeddedInHome) {
                ConnectionStatusBanner(
                    Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = TOP_CLEARANCE + if (bar.searchOpen) SEARCH_CHIPS_CLEARANCE else 0.dp)
                        .zIndex(1f),
                )
            }
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    top = if (embeddedInHome) 4.dp else TOP_CLEARANCE + if (bar.searchOpen) SEARCH_CHIPS_CLEARANCE else 0.dp,
                    bottom = if (embeddedInHome) 96.dp else BAR_CLEARANCE,
                ),
            ) {
                if (embeddedInHome) {
                    item(key = "connection-status", contentType = "status") { ConnectionStatusBanner() }
                }
                if (paused?.all == true) {
                    item(key = "paused-all", contentType = "status") {
                        EveryBotPausedBanner(lang = lang, enabled = !changingPause, onResume = { setEveryBotPaused(false) })
                    }
                }
                if (embeddedInHome && !searchingNow) {
                    item(key = "category-chips", contentType = "chips") {
                        RosterCategoryChips(
                            selected = categoryFilter,
                            onSelect = { categoryFilter = it },
                            lang = lang,
                            onPauseAll = if (paused?.all != true) {
                                { confirmingPauseAll = true }
                            } else {
                                null
                            },
                        )
                    }
                }
                if (embeddedInHome && effectiveSearchOpen) {
                    item(key = "search-filter-chips", contentType = "chips") {
                        SearchChips(
                            selected = searchFilter,
                            onSelect = { searchFilter = it },
                            modifier = Modifier.padding(bottom = 6.dp),
                        )
                    }
                }

                if (!searchingNow) {
                    val showBots = categoryFilter == RosterCategoryFilter.ALL || categoryFilter == RosterCategoryFilter.BOTS
                    val showGroups = categoryFilter == RosterCategoryFilter.ALL || categoryFilter == RosterCategoryFilter.GROUPS
                    val showDepartments = categoryFilter == RosterCategoryFilter.ALL || categoryFilter == RosterCategoryFilter.DEPARTMENTS
                    // What this view lists, counted as it is added, so an empty filter says so.
                    var listed = 0

                    if (showBots && pinnedTiles.isNotEmpty()) {
                        listed += pinnedTiles.size
                        items(
                            pinnedTiles.chunked(3),
                            key = { rowBots -> "pinned-row-${rowBots.joinToString("-") { it.id }}" },
                            contentType = { "pinned-tiles" },
                        ) { rowBots ->
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 10.dp, vertical = 6.dp),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                rowBots.forEach { bot ->
                                    PinnedBotTile(
                                        bot = bot,
                                        face = faces[bot.id] ?: MausState.IDLE,
                                        chief = bot.chiefOfStaff == true,
                                        onClick = { openChat(Chat.BotChat(bot)) },
                                        onLongClick = { contextMenuBot = bot },
                                        modifier = Modifier.weight(1f),
                                    )
                                }
                                repeat(3 - rowBots.size) {
                                    Spacer(Modifier.weight(1f))
                                }
                            }
                        }
                    }

                    val homeRooms = RosterLayout.homeRooms(state.rooms)
                    // A Groups view lists every room, including those filed under a department.
                    val departmentRooms = if (categoryFilter == RosterCategoryFilter.GROUPS) {
                        state.sidebarSections.flatMap { it.channels }.filter { it.isDepartmentGroupChat() }
                    } else {
                        emptyList()
                    }
                    val generalChannels = (homeRooms.channels + departmentRooms).mapNotNull { summariesById[it.id] }
                    val botChatRooms = homeRooms.botChats.mapNotNull { summariesById[it.id] }
                    val hasEveryone = state.rooms.any { it.isEveryoneRoom() }
                    val visibleBotIds = state.bots.filter { it.hidden != true }.map { it.id }
                    if (showGroups && !hasEveryone && visibleBotIds.size >= 2) {
                        listed += 1
                        item(key = "virtual-everyone", contentType = "chat-row") {
                            val virtualRoom = remember(visibleBotIds, strings.lang) {
                                Chat.RoomChat(
                                    Room(
                                        id = "default-group:team",
                                        threadId = "",
                                        name = strings.lang.pick(en = "Everyone", zh = "所有人"),
                                        memberIds = visibleBotIds,
                                        defaultResponder = com.openmausbot.companion.core.GroupResponder(kind = "auto"),
                                        bulletin = "",
                                        unread = false,
                                        createdAt = 0.0,
                                        defaultKind = "team",
                                    ),
                                )
                            }
                            HomeRow(
                                chat = virtualRoom,
                                preview = strings.noMessagesYet,
                                time = "",
                                face = MausState.IDLE,
                                waiting = false,
                                onClick = {
                                    if (!creatingEveryone) {
                                        creatingEveryone = true
                                        scope.launch {
                                            try {
                                                session.ensureTeamRoom()?.let { created ->
                                                    navigator.open(Chat.RoomChat(created))
                                                }
                                            } finally {
                                                creatingEveryone = false
                                            }
                                        }
                                    }
                                },
                            )
                        }
                    }
                    if (showGroups) {
                        listed += generalChannels.size + botChatRooms.size
                        items(generalChannels, key = { "general-room-${it.id}" }, contentType = { "chat-row" }) { row(it, false) }
                        if (botChatRooms.isNotEmpty()) {
                            item(key = "bot-chats-header", contentType = "section-header") {
                                SectionLabel(
                                    text = RosterLayout.botChatsSectionLabel(lang),
                                    modifier = Modifier.padding(top = 14.dp, bottom = 4.dp),
                                )
                            }
                            items(botChatRooms, key = { "bot-chat-${it.id}" }, contentType = { "chat-row" }) { row(it, false) }
                        }
                    }

                    // Desktop sidebar sections (departments): one tinted card each.
                    if (showDepartments) {
                        // Pinned bots have no tiles in this view, so they stay with their department.
                        val sections = if (categoryFilter == RosterCategoryFilter.DEPARTMENTS) {
                            state.sidebarSections(includePinned = true)
                        } else {
                            state.sidebarSections
                        }
                        val tiled = if (categoryFilter == RosterCategoryFilter.DEPARTMENTS) emptySet() else pinnedIds
                        sections.forEach { section ->
                            val sectionChannels = section.channels.filter { room ->
                                room.isDepartmentGroupChat() && RosterLayout.departmentRoomShown(
                                    room = room,
                                    selectedRoomId = selectedRoomId,
                                    hasMessages = room.messages?.isNotEmpty() == true ||
                                        state.transcript(room.threadId).isNotEmpty(),
                                )
                            }
                            val sectionBots = section.chiefs.filter { it.id !in tiled } +
                                section.bots.filter { it.id !in tiled }
                            val inSection = sectionBots.mapNotNull { summariesById[it.id] } +
                                sectionChannels.mapNotNull { summariesById[it.id] }
                            if (inSection.isNotEmpty()) {
                                listed += 1
                                val collapsed = section.id in collapsedSections
                                val attention = RosterLayout.sectionAttentionState(sectionBots, sectionChannels, waiting)
                                val accent = departmentAccentColor(
                                    state.departmentMeta.colors[section.name],
                                    isDark,
                                )
                                item(key = "section-card-${section.id}", contentType = "department-card") {
                                    DepartmentSectionCard(
                                        name = section.name,
                                        accent = accent,
                                        collapsed = collapsed,
                                        showsAttentionDot = attention.showsDot,
                                        onToggle = {
                                            haptics.play(HapticCue.SELECT)
                                            collapsedSections = if (collapsed) {
                                                collapsedSections - section.id
                                            } else {
                                                collapsedSections + section.id
                                            }
                                        },
                                    ) {
                                        inSection.forEach { summary ->
                                            key(summary.id) { row(summary, true) }
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // Remaining unsectioned bots not already in pinned tiles.
                    // A Bots view lists every bot, including those filed under a department.
                    val filedBots = if (categoryFilter == RosterCategoryFilter.BOTS) {
                        state.sidebarSections.flatMap { it.chiefs + it.bots }.filter { it.id !in pinnedIds }
                    } else {
                        emptyList()
                    }
                    val loose = (state.unsectionedBots.filter { it.id !in pinnedIds } + filedBots).mapNotNull { summariesById[it.id] }
                    if (showBots && loose.isNotEmpty()) {
                        listed += loose.size
                        if (state.sidebarSections.isNotEmpty()) {
                            item(key = "loose-bots-header", contentType = "section-header") {
                                SectionLabel(
                                    text = strings.botsLabel,
                                    modifier = Modifier.padding(top = 14.dp, bottom = 4.dp),
                                )
                            }
                        }
                        items(loose, key = { "loose-bot-${it.id}" }, contentType = { "chat-row" }) { row(it, false) }
                    }
                    if (listed == 0 && categoryFilter != RosterCategoryFilter.ALL && state.cursor != null) {
                        item(key = "category-empty", contentType = "empty") {
                            EmptyState(title = strings.nothingMatches, description = categoryFilter.label(lang))
                        }
                    }
                } else {
                    val showsMessages = searchFilter == SearchFilter.ALL || searchFilter == SearchFilter.MESSAGES
                    if (showsMessages && hits.isNotEmpty()) {
                        item(key = "search-header", contentType = "section-header") {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(top = 6.dp, bottom = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                SectionLabel(strings.messagesLabel)
                                Spacer(Modifier.weight(1f))
                                if (searching) {
                                    CircularProgressIndicator(
                                        modifier = Modifier
                                            .padding(end = 20.dp)
                                            .size(14.dp),
                                        strokeWidth = 2.dp,
                                    )
                                }
                            }
                        }
                        items(hits, key = { it.id }, contentType = { "search-hit" }) { hit ->
                            SearchHitRow(
                                hit = hit,
                                now = now,
                                onClick = {
                                    scope.launch {
                                        session.open(hit)?.let {
                                            haptics.play(TactileAction.OPEN_SEARCH_RESULT)
                                            navigator.open(it)
                                        }
                                    }
                                },
                            )
                        }
                    }
                    val shown = rows.filter {
                        when (searchFilter) {
                            SearchFilter.ALL -> true
                            SearchFilter.MESSAGES -> false
                            SearchFilter.BOTS -> it.chat is Chat.BotChat
                            SearchFilter.GROUPS -> it.chat is Chat.RoomChat
                        }
                    }
                    if (shown.isNotEmpty() && showsMessages && hits.isNotEmpty()) {
                        item(key = "chats-label", contentType = "section-header") {
                            SectionLabel(strings.threadsLabel, Modifier.padding(top = 14.dp, bottom = 4.dp))
                        }
                    }
                    items(shown, key = { "hit-row-${it.chat.threadId}" }, contentType = { "chat-row" }) { row(it, false) }
                }
            }
        }

        if (!embeddedInHome) {
            EdgeFade(top = true, height = TOP_FADE, modifier = Modifier.align(Alignment.TopCenter))
            EdgeFade(top = false, height = BOTTOM_FADE, modifier = Modifier.align(Alignment.BottomCenter))

            Column(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .fillMaxWidth()
                    .padding(top = 6.dp),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = PAGE_MARGIN),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    TopSearchPill(
                        bar = bar,
                        onBar = { bar = it },
                        onOpen = { haptics.play(TactileAction.OPEN_SEARCH) },
                        modifier = Modifier.weight(1f),
                    )
                    Box {
                        TouchTarget(
                            onClick = { plusMenuOpen = true },
                            size = CHROME_BUTTON,
                            contentDescription = strings.newBot,
                        ) {
                            Icon(
                                imageVector = Icons.Filled.Add,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.size(24.dp),
                            )
                        }
                        AnchoredMenu(
                            expanded = plusMenuOpen,
                            onDismiss = { plusMenuOpen = false },
                            alignEnd = true,
                            items = listOf(
                                MenuItem(strings.newBot, Icons.Filled.Create, enabled = !creatingBot) {
                                    if (!creatingBot) {
                                        creatingBot = true
                                        scope.launch {
                                            try {
                                                session.createBot()?.let {
                                                    haptics.play(TactileAction.CREATE_BOT_SUCCESS)
                                                    navigator.open(Chat.BotChat(it))
                                                }
                                            } finally {
                                                creatingBot = false
                                            }
                                        }
                                    }
                                },
                                MenuItem(strings.newGroup, Icons.Filled.Person) {
                                    haptics.play(TactileAction.START_NEW_GROUP)
                                    showingNewGroup = true
                                },
                            ),
                        )
                    }
                }
                if (bar.searchOpen) {
                    SearchChips(
                        selected = searchFilter,
                        onSelect = { searchFilter = it },
                        modifier = Modifier.padding(top = 8.dp),
                    )
                }
            }

            val quickTargetBot = remember(state.bots) {
                state.bots.firstOrNull { it.hidden != true && it.chiefOfStaff == true }
                    ?: state.bots.firstOrNull { it.hidden != true }
            }
            HomeBottomBar(
                chiefBot = quickTargetBot,
                accountName = connection?.name,
                onOpenSettings = { navigator.push(Destination.Settings) },
                onQuickSend = { target, text ->
                    val chat = Chat.BotChat(target)
                    scope.launch { session.send(text, chat) }
                    navigator.open(chat)
                },
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }

    contextMenuBot?.let { bot ->
        BotQuickActionsSheet(
            bot = bot,
            strings = strings,
            lang = lang,
            onDismiss = { contextMenuBot = null },
            onTogglePin = {
                contextMenuBot = null
                scope.launch { session.setBotPinned(bot, bot.pinned != true) }
            },
            onNewThread = {
                contextMenuBot = null
                scope.launch {
                    session.createTask(bot, null)?.let { updated ->
                        navigator.open(Chat.BotChat(updated))
                    }
                }
            },
            onManageThreads = {
                contextMenuBot = null
                managingThreads = Chat.BotChat(bot)
            },
            onToggleUnread = {
                contextMenuBot = null
                scope.launch {
                    if (bot.unread) session.markBotRead(bot)
                    else session.setBotUnread(bot, true)
                }
            },
            onOpenOverview = {
                contextMenuBot = null
                inspectingBot = bot
            },
            onDelete = {
                contextMenuBot = null
                deletingBot = bot
            },
        )
    }

    if (confirmingPauseAll) {
        AlertDialog(
            onDismissRequest = { confirmingPauseAll = false },
            title = { Text(lang.pick(en = "Pause every bot?", zh = "暂停所有 bot？")) },
            text = {
                Text(
                    lang.pick(
                        en = "What they are doing now stops, and they take no new work until you resume them.",
                        zh = "正在进行的工作会停下，恢复之前它们不会接新任务。",
                    ),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        confirmingPauseAll = false
                        setEveryBotPaused(true)
                    },
                ) { Text(lang.pick(en = "Pause all", zh = "全部暂停"), color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { confirmingPauseAll = false }) { Text(strings.cancel) }
            },
        )
    }

    deletingBot?.let { bot ->
        AlertDialog(
            onDismissRequest = { deletingBot = null },
            title = { Text(strings.delete) },
            text = { Text(RosterLayout.deleteBotBody(bot.name, lang)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        deletingBot = null
                        scope.launch { session.deleteBot(bot) }
                    },
                ) { Text(strings.delete, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { deletingBot = null }) { Text(strings.cancel) }
            },
        )
    }

    deletingRoom?.let { room ->
        AlertDialog(
            onDismissRequest = { deletingRoom = null },
            title = { Text(lang.pick(en = "Delete group chat", zh = "删除群组聊天")) },
            text = { Text(RosterLayout.deleteRoomBody(room.name, lang)) },
            confirmButton = {
                TextButton(
                    onClick = {
                        deletingRoom = null
                        scope.launch { session.deleteRoom(room) }
                    },
                ) { Text(strings.delete, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { deletingRoom = null }) { Text(strings.cancel) }
            },
        )
    }

    inspectingBot?.let { bot ->
        AgentProfileSheet(
            bot = state.bot(bot.id) ?: bot,
            onDismiss = { inspectingBot = null },
            onOpenOverview = { id ->
                inspectingBot = null
                navigator.push(Destination.Overview(id))
            },
            onOpenComputer = { id ->
                inspectingBot = null
                navigator.push(Destination.Computer(id))
            },
            onOpenConnectedApps = {
                inspectingBot = null
                navigator.push(Destination.ConnectedApps)
            },
            onOpenRoutines = {
                inspectingBot = null
                navigator.push(Destination.Routines)
            },
            onSelectThread = { target ->
                inspectingBot = null
                navigator.open(Chat.BotChat(target))
            },
            onOpenSpace = { dest ->
                inspectingBot = null
                navigator.push(dest)
            },
        )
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

    managingThreads?.let { chat ->
        TaskSheet(
            chat = chat,
            onScreen = false,
            onDismiss = { managingThreads = null },
            onSelectTask = { target ->
                managingThreads = null
                session.state.value.chat(target)?.let(navigator::open)
            },
        )
    }
}

/** Two flags and a string: enough to survive a rotation with the search still up. */
private val RosterBarSaver = listSaver<RosterBar, Any>(
    save = { listOf(it.searchOpen, it.query) },
    restore = { RosterBar(searchOpen = it[0] as Boolean, query = it[1] as String) },
)

private val StringSetSaver = listSaver<Set<String>, String>(
    save = { it.toList() },
    restore = { it.toSet() },
)

/** A heading over a stretch of the list. */
@Composable
private fun SectionLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text = RosterLayout.sectionLabel(text),
        style = MaterialTheme.typography.labelLarge,
        letterSpacing = 0.4.sp,
        color = secondaryTint,
        modifier = modifier.padding(horizontal = 20.dp),
    )
}

/**
 * One department as a card: a 16 dp container tinted by the department's own
 * accent (a neutral wash when the computer named none), a folder header, and
 * the compact rows inside. The dot on a collapsed header is the one glance
 * that says something under it needs a person.
 */
@Composable
private fun DepartmentSectionCard(
    name: String,
    accent: Color?,
    collapsed: Boolean,
    showsAttentionDot: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(accent?.copy(alpha = 0.10f) ?: MaterialTheme.colorScheme.onSurface.copy(alpha = 0.04f)),
    ) {
        DepartmentSectionHeader(
            name = name,
            accent = accent,
            collapsed = collapsed,
            showsAttentionDot = showsAttentionDot,
            onToggle = onToggle,
        )
        if (!collapsed) {
            Column(modifier = Modifier.padding(bottom = 6.dp)) { content() }
        }
    }
}

@Composable
private fun DepartmentSectionHeader(
    name: String,
    accent: Color?,
    collapsed: Boolean,
    showsAttentionDot: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clickable(onClick = onToggle)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        DepartmentFolderIcon(
            open = !collapsed,
            tint = accent ?: secondaryTint,
            modifier = Modifier.size(18.dp),
        )
        if (accent != null) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(accent),
            )
        }
        Text(
            text = name,
            fontSize = 15.sp,
            lineHeight = 20.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (collapsed && showsAttentionDot) {
            Box(
                modifier = Modifier
                    .size(8.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.tertiary),
            )
        }
        Icon(
            imageVector = if (collapsed) {
                Icons.AutoMirrored.Filled.KeyboardArrowRight
            } else {
                Icons.Filled.KeyboardArrowDown
            },
            contentDescription = null,
            tint = secondaryTint,
            modifier = Modifier.size(18.dp),
        )
    }
}

/**
 * A lightweight folder glyph — open or closed — so the department header does
 * not pull the multi-thousand-vector extended icon pack into the APK for one
 * shape.
 */
@Composable
private fun DepartmentFolderIcon(open: Boolean, tint: Color, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val body = androidx.compose.ui.graphics.Path().apply {
            moveTo(w * 0.06f, h * 0.30f)
            lineTo(w * 0.40f, h * 0.30f)
            lineTo(w * 0.50f, h * 0.42f)
            lineTo(w * 0.94f, h * 0.42f)
            lineTo(w * 0.94f, h * 0.82f)
            lineTo(w * 0.06f, h * 0.82f)
            close()
        }
        drawPath(body, tint)
        if (open) {
            val flap = androidx.compose.ui.graphics.Path().apply {
                moveTo(w * 0.06f, h * 0.46f)
                lineTo(w * 0.98f, h * 0.46f)
                lineTo(w * 0.86f, h * 0.88f)
                lineTo(w * 0.06f, h * 0.88f)
                close()
            }
            drawPath(flap, tint.copy(alpha = 0.55f))
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PinnedBotTile(
    bot: Bot,
    face: MausState,
    chief: Boolean,
    onClick: () -> Unit,
    onLongClick: () -> Unit = {},
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.onSurface.copy(alpha = 0.03f))
            .combinedClickable(onClick = onClick, onLongClick = onLongClick)
            .padding(horizontal = 2.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box(modifier = Modifier.size(64.dp)) {
            BotAvatar(
                bot = bot,
                size = 60.dp,
                state = face,
                animated = false,
                modifier = Modifier.align(Alignment.Center),
            )
            if (chief) {
                CrownBadge(
                    size = 20.dp,
                    ringColor = MaterialTheme.colorScheme.background,
                    modifier = Modifier.align(Alignment.BottomEnd),
                )
            }
            val tileStatus = botVisualStatus(busy = bot.busy == true, unread = bot.unread)
            if (tileStatus != BotVisualStatus.IDLE) {
                BotStatusBadge(
                    status = tileStatus,
                    size = 12.dp,
                    ringColor = MaterialTheme.colorScheme.background,
                    modifier = Modifier.align(Alignment.TopEnd),
                )
            }
        }
        Text(
            text = bot.name,
            style = MaterialTheme.typography.labelMedium.copy(
                fontSize = if (bot.name.length >= 7) 10.5.sp else 11.5.sp,
                lineHeight = 14.sp,
                fontWeight = FontWeight.Bold,
            ),
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private const val RELATIVE_TIME_TICK_MILLIS = 60_000L

private enum class RosterCategoryFilter(val enLabel: String, val zhLabel: String) {
    ALL("All", "全部"),
    BOTS("Bots", "机器人"),
    GROUPS("Groups", "群组"),
    DEPARTMENTS("Departments", "部门"),
    ;

    fun label(lang: UiLanguage): String = lang.pick(enLabel, zhLabel)
}

@Composable
private fun RosterCategoryChips(
    selected: RosterCategoryFilter,
    onSelect: (RosterCategoryFilter) -> Unit,
    lang: UiLanguage,
    onPauseAll: (() -> Unit)?,
) {
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(horizontal = PAGE_MARGIN, vertical = 4.dp),
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items(RosterCategoryFilter.entries.toList(), key = { it.name }) { filter ->
            val on = filter == selected
            Box(
                modifier = Modifier
                    .height(33.dp)
                    .background(
                        if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                        CircleShape,
                    )
                    .border(Dp.Hairline, if (on) Color.Transparent else AppColors.hairline, CircleShape)
                    .pressable(onClick = { onSelect(filter) }, role = Role.Tab)
                    .semantics { this.selected = on }
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = filter.label(lang),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
        if (onPauseAll != null) {
            item(key = "pause-all") {
                Box(
                    modifier = Modifier
                        .height(33.dp)
                        .border(Dp.Hairline, MaterialTheme.colorScheme.error, CircleShape)
                        .pressable(onClick = onPauseAll, role = Role.Button)
                        .padding(horizontal = 14.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = lang.pick(en = "Pause all", zh = "全部暂停"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun EveryBotPausedBanner(lang: UiLanguage, enabled: Boolean, onResume: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = PAGE_MARGIN, vertical = 6.dp)
            .background(MaterialTheme.colorScheme.errorContainer, RoundedCornerShape(14.dp))
            .padding(start = 14.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = lang.pick(en = "Every bot is paused and takes no new work", zh = "所有 bot 已暂停，不接新任务"),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onErrorContainer,
            modifier = Modifier.weight(1f),
        )
        TextButton(onClick = onResume, enabled = enabled) { Text(lang.pick(en = "Resume", zh = "恢复")) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BotQuickActionsSheet(
    bot: Bot,
    strings: AppStrings,
    lang: UiLanguage,
    onDismiss: () -> Unit,
    onTogglePin: () -> Unit,
    onNewThread: () -> Unit,
    onManageThreads: () -> Unit,
    onToggleUnread: () -> Unit,
    onOpenOverview: () -> Unit,
    onDelete: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier.fillMaxWidth().padding(bottom = 20.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                BotAvatar(bot = bot, size = 40.dp, state = MausState.IDLE, animated = false)
                Column(modifier = Modifier.weight(1f)) {
                    Text(bot.name, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                    if (bot.title.isNotBlank()) {
                        Text(bot.title, style = MaterialTheme.typography.bodySmall, color = secondaryTint, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f))
            BotSheetActionRow(
                icon = Icons.Filled.Star,
                label = if (bot.pinned == true) strings.unpin else strings.pin,
                onClick = onTogglePin,
            )
            BotSheetActionRow(
                icon = Icons.Filled.Add,
                label = strings.newThread,
                onClick = onNewThread,
            )
            BotSheetActionRow(
                icon = Icons.AutoMirrored.Filled.List,
                label = strings.threadsLabel,
                onClick = onManageThreads,
            )
            BotSheetActionRow(
                icon = Icons.Filled.Notifications,
                label = if (bot.unread) strings.markRead else strings.markUnread,
                onClick = onToggleUnread,
            )
            BotSheetActionRow(
                icon = Icons.Filled.Settings,
                label = lang.pick(en = "Bot info & settings", zh = "机器人资料与设置"),
                onClick = onOpenOverview,
            )
            HorizontalDivider(
                color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
                modifier = Modifier.padding(vertical = 4.dp),
            )
            BotSheetActionRow(
                icon = Icons.Filled.Delete,
                label = strings.delete,
                tint = MaterialTheme.colorScheme.error,
                onClick = onDelete,
            )
        }
    }
}

@Composable
private fun BotSheetActionRow(
    icon: ImageVector,
    label: String,
    tint: Color = MaterialTheme.colorScheme.onSurface,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 50.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
        Text(text = label, style = MaterialTheme.typography.bodyLarge, color = tint)
    }
}

/** Clear of the floating buttons at the top: 6 dp + a 43 dp button + 14 dp. */
private val TOP_CLEARANCE = 63.dp

/** The chip row under the search pill: 8 dp gap + 43 dp chips. */
private val SEARCH_CHIPS_CLEARANCE = 51.dp

/** Room for the floating bar, so the last row can scroll clear of it. */
private val BAR_CLEARANCE = 80.dp

private val TOP_FADE = 96.dp
private val BOTTOM_FADE = 64.dp

/** What a search shows: the reference's filter chips, for what this app has. */
internal enum class SearchFilter(val enLabel: String, val zhLabel: String) {
    ALL("All", "全部"),
    MESSAGES("Messages", "消息"),
    BOTS("Bots", "机器人"),
    GROUPS("Groups", "群组"),
    ;

    fun label(lang: UiLanguage): String = lang.pick(enLabel, zhLabel)
}

/**
 * The page colour fading into the content at an edge, so rows pass under the
 * floating controls instead of meeting them edge to edge.
 */
@Composable
private fun EdgeFade(top: Boolean, height: Dp, modifier: Modifier = Modifier) {
    val page = MaterialTheme.colorScheme.background
    val solid = page.copy(alpha = 0.92f)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .background(
                Brush.verticalGradient(
                    if (top) listOf(solid, page.copy(alpha = 0f)) else listOf(page.copy(alpha = 0f), solid),
                ),
            ),
    )
}

/** The chip row that expands beneath the search pill while search is open. */
@Composable
private fun SearchChips(
    selected: SearchFilter,
    onSelect: (SearchFilter) -> Unit,
    modifier: Modifier = Modifier,
) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = PaddingValues(horizontal = PAGE_MARGIN),
        modifier = modifier
            .fillMaxWidth()
            .height(CHROME_BUTTON),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        items(SearchFilter.entries.toList(), key = { it.name }) { filter ->
            val on = filter == selected
            Box(
                modifier = Modifier
                    .height(33.dp)
                    .background(
                        if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.surfaceContainerHigh,
                        CircleShape,
                    )
                    .border(Dp.Hairline, if (on) Color.Transparent else AppColors.hairline, CircleShape)
                    .pressable(onClick = { onSelect(filter) }, role = Role.Tab)
                    .padding(horizontal = 14.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = filter.label(lang),
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (on) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurface,
                )
            }
        }
    }
}

/**
 * The one search control: a chrome pill beside Inbox and plus. Tapping it
 * opens search and focuses the field; typing keeps it open; the ✕ clears the
 * query and closes search, which is what folds the chips away again.
 */
@Composable
private fun TopSearchPill(
    bar: RosterBar,
    onBar: (RosterBar) -> Unit,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val strings = LocalAppStrings.current
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current

    LaunchedEffect(bar.searchOpen) {
        if (bar.searchOpen) focus.requestFocus() else focusManager.clearFocus()
    }

    Row(
        modifier = modifier
            .height(PILL_HEIGHT)
            .chromeCapsule()
            .clickable {
                if (!bar.searchOpen) {
                    onOpen()
                    onBar(bar.openSearch())
                }
            }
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
        Box(modifier = Modifier.weight(1f)) {
            if (bar.query.isEmpty()) {
                Text(
                    text = strings.search,
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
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
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(focus)
                    .onFocusChanged { state ->
                        if (state.isFocused && !bar.searchOpen) {
                            onOpen()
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
                contentDescription = strings.lang.pick(en = "Close search", zh = "关闭搜索"),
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

/**
 * The bar along the bottom is now one job: the account button beside the
 * quick-send pill to the Chief of Staff. Search lives at the top, so there is
 * no mode switch down here and nothing to mis-tap on a 360 dp phone.
 */
@Composable
private fun HomeBottomBar(
    chiefBot: Bot?,
    accountName: String?,
    onOpenSettings: () -> Unit,
    onQuickSend: (Bot, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val strings = LocalAppStrings.current
    val focusManager = LocalFocusManager.current
    var quickDraft by rememberSaveable { mutableStateOf("") }

    val sendQuick = {
        val trimmed = quickDraft.trim()
        if (trimmed.isNotEmpty() && chiefBot != null) {
            quickDraft = ""
            focusManager.clearFocus()
            onQuickSend(chiefBot, trimmed)
        }
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .padding(start = PAGE_MARGIN, end = PAGE_MARGIN, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AccountButton(name = accountName, onClick = onOpenSettings)
        Row(
            modifier = Modifier
                .weight(1f)
                .height(PILL_HEIGHT)
                .chromeCapsule()
                .padding(horizontal = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
            val placeholder = chiefBot?.let {
                lang.pick(en = "Message ${it.name}", zh = "给 ${it.name} 发消息")
            } ?: lang.pick(en = "Message", zh = "发消息")
            Box(modifier = Modifier.weight(1f)) {
                if (quickDraft.isEmpty()) {
                    Text(
                        text = placeholder,
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                BasicTextField(
                    value = quickDraft,
                    onValueChange = { quickDraft = it },
                    singleLine = true,
                    enabled = chiefBot != null,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(
                        color = MaterialTheme.colorScheme.onSurface,
                    ),
                    cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { sendQuick() }),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            val canSend = quickDraft.trim().isNotEmpty() && chiefBot != null
            Box(
                modifier = Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .background(
                        if (canSend) MaterialTheme.colorScheme.primary
                        else MaterialTheme.colorScheme.surfaceContainerHighest,
                    )
                    .pressable(onClick = sendQuick, enabled = canSend, onClickLabel = "Send"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.Send,
                    contentDescription = lang.pick(en = "Send", zh = "发送"),
                    tint = if (canSend) MaterialTheme.colorScheme.onPrimary else MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

private val PILL_HEIGHT = 43.dp

@Composable
private fun SearchHitRow(hit: SearchHit, now: Long, onClick: () -> Unit) {
    val lang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        // Who said it. Two hits with the same words are otherwise identical.
        Icon(
            // A person for what you said, the Maus mark for what a bot said —
            // iOS makes the same split with person.fill and a speech bubble.
            painter = if (SearchHitRole.isFromUser(hit.role)) {
                rememberVectorPainter(Icons.Filled.Person)
            } else {
                painterResource(R.drawable.ic_maus_mark)
            },
            contentDescription = SearchHitRole.contentDescription(hit.role, hit.name, lang),
            tint = secondaryTint,
            modifier = Modifier
                .size(26.dp)
                .background(secondaryTint.copy(alpha = 0.13f), CircleShape)
                .padding(5.dp),
        )

        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(hit.name, style = MaterialTheme.typography.titleSmall)
                hit.task?.takeIf { it.isNotEmpty() }?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
                }
                Spacer(Modifier.weight(1f))
                Text(
                    text = RelativeStamp.list(hit.at, now, locale = Locale.getDefault(), lang = lang),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
            }
            Text(
                text = hit.snippet,
                style = MaterialTheme.typography.bodyMedium,
                color = secondaryTint,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            SearchHitRole.otherVersionNote(hit.onActivePath, lang)?.let {
                Text(it, style = MaterialTheme.typography.labelSmall, color = secondaryTint)
            }
        }
    }
}

/** Connection state is drawn by [ConnectionStatusBanner] on both screens. */
