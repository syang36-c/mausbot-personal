package com.openmausbot.companion.ui

import android.content.ClipData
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
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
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
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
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
import com.openmausbot.companion.core.BotProfilePatch
import com.openmausbot.companion.core.BotTask
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.ChatSummary
import com.openmausbot.companion.core.ChatTarget
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.SearchHit
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.chat
import com.openmausbot.companion.core.chatSummaries
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.localizedTitle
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
fun RosterScreen(navigator: CompanionNavigator) {
    val environment = LocalCompanion.current
    val session = environment.session
    val scope = rememberCoroutineScope()
    val haptics = rememberHaptics()
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    LaunchedEffect(context) { UiPreferences.init(context) }
    val showProviderIcons by UiPreferences.showProviderIcons.collectAsState()
    val state by session.state.collectAsState()
    val connection by session.connection.collectAsState()
    val status by session.status.collectAsState()
    // The same preference the transcript folds by, from the same store: a reader
    // who turned activity off must not still read tool names here.
    val activityDetail by environment.chatPreferences.activityDetail.collectAsState()
    val language by environment.chatPreferences.language.collectAsState()
    val strings = remember(language) { AppStrings.forLanguage(language) }

    var bar by rememberSaveable(stateSaver = RosterBarSaver) { mutableStateOf(RosterBar()) }
    var hits by remember { mutableStateOf<List<SearchHit>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var showingUpdates by remember { mutableStateOf(false) }
    var showingNewGroup by remember { mutableStateOf(false) }
    var showingNewSection by remember { mutableStateOf(false) }
    // One createBot at a time: a second tap while the first is in flight
    // would race two bots into existence.
    var creatingBot by remember { mutableStateOf(false) }
    var creatingEveryone by remember { mutableStateOf(false) }
    var managingThreads by remember { mutableStateOf<Chat?>(null) }
    var expandedThreadBots by rememberSaveable(stateSaver = StringSetSaver) { mutableStateOf(emptySet<String>()) }
    var contextMenuBot by remember { mutableStateOf<Bot?>(null) }
    var renamingBot by remember { mutableStateOf<Bot?>(null) }
    var renameText by remember { mutableStateOf("") }
    var movingSectionBot by remember { mutableStateOf<Bot?>(null) }
    var deletingBot by remember { mutableStateOf<Bot?>(null) }
    var deletingRoom by remember { mutableStateOf<Room?>(null) }
    var inspectingBot by remember { mutableStateOf<Bot?>(null) }
    var moreMenuBot by remember { mutableStateOf<Bot?>(null) }

    val query = bar.query

    // Local filtering is always on; the computer is only asked past two
    // characters and after a quiet moment (§10).
    LaunchedEffect(query) {
        when (val decision = SearchPolicy.decide(query)) {
            SearchPolicy.Decision.Clear -> {
                hits = emptyList()
                searching = false
            }
            is SearchPolicy.Decision.Remote -> {
                searching = true
                delay(SearchPolicy.DEBOUNCE_MILLIS)
                hits = session.search(decision.query)
                searching = false
            }
        }
    }

    // Folding the fleet walks every thread's transcript, so it is keyed on the
    // state and the activity level alone: typing filters the fold instead of
    // repeating it.
    val lang = language.ui
    val summaries = remember(state, activityDetail, lang) { state.chatSummaries(activityDetail, lang) }
    // Only a search has rows to filter; the unsearched roster is assembled
    // section by section below.
    val rows = remember(summaries, query, state.queuedThreadIds) {
        rosterThreadRows(summaries, query, state.queuedThreadIds)
    }
    val approvals = remember(state) { state.pendingApprovals }
    val waiting = remember(state, approvals) { RosterLayout.waitingChats(state, approvals) }
    // One pass over the fleet rather than one per row: resolving a face walks the
    // chat's visible transcript.
    val faces = remember(state, summaries) {
        summaries.associate { it.id to MausState.forChat(it.chat, state) }
    }
    val summariesById = remember(summaries) { summaries.associateBy { it.id } }
    // Hoisted out of the list: read inside a lazy item, `state` would make that
    // item's recompose scope the whole fleet.
    val rooms = state.rooms
    val tiles = remember(state) {
        rooms.associate { it.id to RosterLayout.memberBots(state, it) }
    }
    // Read by the bar over the list and by nothing inside it, so the rows never
    // recompose for it. `approvals` is handed over rather than walked again.
    val updates = remember(state, approvals) { state.updates(approvals) }
    // The cross-bot Needs attention section rides above every roster section.
    val attention = remember(state) { state.crossBotAttention() }

    // The same rule the sheet picks from: two copies of "which bots can be
    // sectioned" could disagree about a hidden one.
    val canCreateSection = remember(state) { SectionRules.selectable(state).isNotEmpty() }
    var searchFilter by rememberSaveable { mutableStateOf(SearchFilter.ALL) }
    var plusMenuOpen by remember { mutableStateOf(false) }

    BackHandler(
        enabled = bar.searchOpen || showingUpdates || showingNewGroup || showingNewSection || managingThreads != null || plusMenuOpen,
    ) {
        when {
            plusMenuOpen -> plusMenuOpen = false
            showingUpdates -> showingUpdates = false
            showingNewGroup -> showingNewGroup = false
            showingNewSection -> showingNewSection = false
            managingThreads != null -> managingThreads = null
            bar.searchOpen -> bar = RosterBar()
        }
    }
    // Which folders are open. The groups and bots you have not filed are open by
    // default, the sections you filed them into closed — the way the reference
    // greets you with folders folded.
    var openFolders by rememberSaveable(stateSaver = StringSetSaver) {
        mutableStateOf(setOf(FOLDER_ATTENTION, FOLDER_GROUPS, FOLDER_BOTS))
    }
    var collapsedSections by rememberSaveable(stateSaver = StringSetSaver) {
        mutableStateOf(emptySet<String>())
    }
    var now by remember { mutableStateOf(System.currentTimeMillis()) }
    val lifecycleOwner = LocalLifecycleOwner.current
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
    val pinnedTiles: List<Bot> = remember(state) {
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
        val isExpanded = !compact && bot != null && bot.id in expandedThreadBots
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
                val recentThreads = remember(bot) {
                    val all = bot.tasks.orEmpty().filter { it.archivedAt == null }
                    val main = all.firstOrNull { it.threadId == bot.threadId }
                        ?: BotTask(
                            threadId = bot.threadId,
                            title = bot.tasks?.firstOrNull { it.threadId == bot.threadId }?.title ?: bot.name,
                            createdAt = bot.createdAt,
                        )
                    val others = all
                        .filter { it.threadId != main.threadId }
                        .sortedByDescending { it.createdAt }
                        .take(2)
                    listOf(main) + others
                }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 66.dp, end = 16.dp, bottom = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    recentThreads.forEachIndexed { idx, task ->
                        val isMain = idx == 0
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

    val toggle: (String) -> Unit = { key ->
        haptics.play(HapticCue.SELECT)
        openFolders = if (key in openFolders) openFolders - key else openFolders + key
    }

    Box(modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background)) {
        Box(modifier = Modifier.fillMaxSize()) {
            val searchingNow = query.isNotEmpty()
            val nothingToList =
                if (!searchingNow) !RosterLayout.listsAnyBot(summaries) && state.rooms.isEmpty() else rows.isEmpty()
            if (nothingToList && hits.isEmpty()) {
                EmptyState(
                    title = if (!searchingNow) strings.noBotsYet else strings.nothingMatches,
                    description = if (!searchingNow) {
                        strings.noBotsDescription
                    } else {
                        "“$query”"
                    },
                )
            }

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(
                    top = TOP_CLEARANCE + if (bar.searchOpen) SEARCH_CHIPS_CLEARANCE else 0.dp,
                    bottom = BAR_CLEARANCE,
                ),
            ) {
                item(key = "status") { ConnectionStatusBanner() }

                if (!searchingNow) {
                    if (pinnedTiles.isNotEmpty()) {
                        items(pinnedTiles.chunked(3), key = { rowBots -> "pinned-row-${rowBots.joinToString("-") { it.id }}" }) { rowBots ->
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

                    // Everyone and unsectioned channels, then bot-to-bot threads
                    // under their own heading, as the desktop sidebar groups them.
                    // Department group chats stay off Home.
                    val homeRooms = RosterLayout.homeRooms(state.rooms)
                    val generalChannels = homeRooms.channels.mapNotNull { summariesById[it.id] }
                    val botChatRooms = homeRooms.botChats.mapNotNull { summariesById[it.id] }
                    val hasEveryone = state.rooms.any { it.isEveryoneRoom() }
                    val visibleBotIds = state.bots.filter { it.hidden != true }.map { it.id }
                    if (!hasEveryone && visibleBotIds.size >= 2) {
                        item(key = "virtual-everyone") {
                            val virtualRoom = remember(visibleBotIds, strings.lang) {
                                Chat.RoomChat(
                                    Room(
                                        id = "default-group:team",
                                        threadId = "",
                                        name = strings.lang.pick(en = "Everyone", ja = "全員", zh = "所有人"),
                                        memberIds = visibleBotIds,
                                        defaultResponder = com.openmausbot.companion.core.GroupResponder(kind = "auto"),
                                        bulletin = "",
                                        unread = false,
                                        createdAt = 0.0,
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
                                                session.createRoom(
                                                    strings.lang.pick(en = "Everyone", ja = "全員", zh = "所有人"),
                                                    visibleBotIds,
                                                )?.let { created ->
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
                    items(generalChannels, key = { "general-room-${it.id}" }) { row(it, false) }

                    if (botChatRooms.isNotEmpty()) {
                        item(key = "bot-chats-header") {
                            SectionLabel(
                                text = RosterLayout.botChatsSectionLabel(lang),
                                modifier = Modifier.padding(top = 14.dp, bottom = 4.dp),
                            )
                        }
                        items(botChatRooms, key = { "bot-chat-${it.id}" }) { row(it, false) }
                    }

                    // Desktop sidebar sections (departments): one tinted card each,
                    // header plus compact rows, so a department reads as a group.
                    state.sidebarSections.forEach { section ->
                        val sectionChannels = section.channels.filter { room ->
                            room.isDepartmentGroupChat() && RosterLayout.departmentRoomShown(
                                room = room,
                                selectedRoomId = selectedRoomId,
                                hasMessages = room.messages?.isNotEmpty() == true ||
                                    state.transcript(room.threadId).isNotEmpty(),
                            )
                        }
                        val sectionBots = section.chiefs.filter { it.id !in pinnedIds } +
                            section.bots.filter { it.id !in pinnedIds }
                        val inSection = sectionBots.mapNotNull { summariesById[it.id] } +
                            sectionChannels.mapNotNull { summariesById[it.id] }
                        if (inSection.isNotEmpty()) {
                            val collapsed = section.id in collapsedSections
                            val attention = RosterLayout.sectionAttentionState(sectionBots, sectionChannels, waiting)
                            val accent = departmentAccentColor(
                                state.departmentMeta.colors[section.name],
                                isDark,
                            )
                            item(key = "section-card-${section.id}") {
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

                    // Remaining unsectioned bots not already in pinned tiles.
                    val loose = state.unsectionedBots.filter { it.id !in pinnedIds }.mapNotNull { summariesById[it.id] }
                    if (loose.isNotEmpty()) {
                        if (state.sidebarSections.isNotEmpty()) {
                            item(key = "loose-bots-header") {
                                SectionLabel(
                                    text = strings.botsLabel,
                                    modifier = Modifier.padding(top = 14.dp, bottom = 4.dp),
                                )
                            }
                        }
                        items(loose, key = { "loose-bot-${it.id}" }) { row(it, false) }
                    }

                    // PC-style Tools section for quick access to Automations and Connected apps.
                    item(key = "tools-header") {
                        SectionLabel(
                            text = strings.lang.pick(en = "Tools", ja = "ツール", zh = "工具"),
                            modifier = Modifier.padding(top = 16.dp, bottom = 4.dp),
                        )
                    }
                    item(key = "tools-automations") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clickable { navigator.push(Destination.Routines) }
                                .padding(horizontal = 20.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_schedule),
                                contentDescription = null,
                                tint = secondaryTint,
                                modifier = Modifier.size(20.dp),
                            )
                            Text(
                                text = strings.threadsAndRoutines,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                    item(key = "tools-connected-apps") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(min = 48.dp)
                                .clickable { navigator.push(Destination.ConnectedApps) }
                                .padding(horizontal = 20.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_connect_apps),
                                contentDescription = null,
                                tint = secondaryTint,
                                modifier = Modifier.size(20.dp),
                            )
                            Text(
                                text = strings.connectedApps,
                                style = MaterialTheme.typography.bodyLarge,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                } else {
                    val showsMessages = searchFilter == SearchFilter.ALL || searchFilter == SearchFilter.MESSAGES
                    if (showsMessages && hits.isNotEmpty()) {
                        item(key = "search-header") {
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
                        items(hits, key = { it.id }) { hit ->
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
                        item(key = "chats-label") {
                            SectionLabel(strings.threadsLabel, Modifier.padding(top = 14.dp, bottom = 4.dp))
                        }
                    }
                    items(shown, key = { "hit-row-${it.chat.threadId}" }) { row(it, false) }
                }
            }
        }

        // The page fades out under the floating buttons instead of meeting them
        // edge to edge (the reference: ~90% at the top, gone by ~126 dp).
        EdgeFade(top = true, height = TOP_FADE, modifier = Modifier.align(Alignment.TopCenter))
        EdgeFade(top = false, height = BOTTOM_FADE, modifier = Modifier.align(Alignment.BottomCenter))

        // Top: one row — the search pill, Inbox, and plus. The filter chips
        // expand directly beneath the pill while search is open, so the top
        // chrome never swaps itself out for a second, differently shaped bar.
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
                val forYouCount = remember(attention, updates) {
                    val waitingCount = attention.count { it.task.activity == "waiting-on-you" }
                    val needsYouUpdates = updates.count { it.kind == UpdateKind.NEEDS_YOU }
                    maxOf(waitingCount, needsYouUpdates)
                }
                val hasActivityUnread = remember(attention, updates) {
                    attention.any { it.task.unread == true } ||
                        updates.any { it.kind == UpdateKind.TO_REVIEW }
                }
                val hasWorkingBot = remember(state.bots, state.rooms) {
                    state.bots.any { it.hidden != true && it.busy == true } ||
                        state.rooms.any { it.busyBotId != null }
                }
                TouchTarget(
                    onClick = {
                        haptics.play(TactileAction.OPEN_UPDATES)
                        showingUpdates = true
                    },
                    size = CHROME_BUTTON,
                    contentDescription = strings.inbox,
                ) {
                    Box(modifier = Modifier.size(30.dp), contentAlignment = Alignment.Center) {
                        InboxTrayIcon(
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                            size = 21.dp,
                        )
                        if (forYouCount > 0) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .clip(CircleShape)
                                    .background(AppColors.status.warning)
                                    .padding(horizontal = 4.dp, vertical = 1.dp),
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = if (forYouCount > 9) "9+" else forYouCount.toString(),
                                    style = MaterialTheme.typography.labelSmall.copy(
                                        fontSize = 9.sp,
                                        lineHeight = 10.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    ),
                                    color = Color.White,
                                )
                            }
                        } else if (hasActivityUnread) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(MaterialTheme.colorScheme.tertiary),
                            )
                        }
                        if (hasWorkingBot) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .size(9.dp)
                                    .clip(CircleShape)
                                    .background(AppColors.status.success)
                                    .border(1.5.dp, MaterialTheme.colorScheme.background, CircleShape),
                            )
                        }
                    }
                }
                TouchTarget(
                    onClick = { navigator.push(Destination.Spaces) },
                    size = CHROME_BUTTON,
                    contentDescription = strings.lang.pick(en = "Spaces", ja = "スペース", zh = "空间"),
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_display),
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(22.dp),
                    )
                }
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
                            MenuItem(strings.newSection, Icons.AutoMirrored.Filled.List, enabled = canCreateSection) {
                                haptics.play(TactileAction.START_NEW_SECTION)
                                showingNewSection = true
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

    contextMenuBot?.let { bot ->
        BotContextMenuDialog(
            bot = bot,
            strings = strings,
            onDismiss = { contextMenuBot = null },
            onTogglePin = {
                contextMenuBot = null
                scope.launch { session.setBotPinned(bot, bot.pinned != true) }
            },
            onMoveToDepartment = {
                contextMenuBot = null
                movingSectionBot = bot
            },
            onToggleUnread = {
                contextMenuBot = null
                scope.launch {
                    if (bot.unread) session.markRead(Chat.BotChat(bot))
                    else session.setBotUnread(bot, true)
                }
            },
            onNewThread = {
                contextMenuBot = null
                scope.launch {
                    session.createTask(bot, null)?.let { updated ->
                        navigator.open(Chat.BotChat(updated))
                    }
                }
            },
            onShowThreads = {
                contextMenuBot = null
                managingThreads = Chat.BotChat(bot)
            },
            onRename = {
                contextMenuBot = null
                renameText = bot.name
                renamingBot = bot
            },
            onPublish = {
                contextMenuBot = null
                scope.launch {
                    val shared = session.shareTask(bot.id, bot.threadId)
                    shared?.url?.let { url ->
                        clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("share_url", url)))
                    }
                }
            },
            onCopyId = {
                contextMenuBot = null
                scope.launch {
                    clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("conversation_id", bot.threadId)))
                }
            },
            onMore = {
                contextMenuBot = null
                moreMenuBot = bot
            },
            onArchive = {
                contextMenuBot = null
                scope.launch { session.setBotHidden(bot, true) }
            },
            onDelete = {
                contextMenuBot = null
                deletingBot = bot
            },
        )
    }

    moreMenuBot?.let { bot ->
        AlertDialog(
            onDismissRequest = { moreMenuBot = null },
            title = { Text(strings.moreLabel) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(
                        onClick = {
                            moreMenuBot = null
                            inspectingBot = bot
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(strings.editProfileLabel, modifier = Modifier.fillMaxWidth())
                    }
                    TextButton(
                        onClick = {
                            moreMenuBot = null
                            scope.launch {
                                session.patchBot(
                                    bot.id,
                                    kotlinx.serialization.json.buildJsonObject {
                                        put("paused", kotlinx.serialization.json.JsonPrimitive(bot.paused != true))
                                    },
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            if (bot.paused == true) strings.resumeLabel else strings.pauseLabel,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    TextButton(
                        onClick = {
                            moreMenuBot = null
                            scope.launch {
                                session.patchBot(
                                    bot.id,
                                    kotlinx.serialization.json.buildJsonObject {
                                        put("chiefOfStaff", kotlinx.serialization.json.JsonPrimitive(bot.chiefOfStaff != true))
                                    },
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            if (bot.chiefOfStaff == true) strings.removeChiefLabel else strings.makeChiefLabel,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                    TextButton(
                        onClick = {
                            moreMenuBot = null
                            scope.launch { session.duplicateBot(bot) }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(strings.duplicateLabel, modifier = Modifier.fillMaxWidth())
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { moreMenuBot = null }) {
                    Text(strings.cancel)
                }
            },
        )
    }

    renamingBot?.let { bot ->
        AlertDialog(
            onDismissRequest = { renamingBot = null },
            title = { Text(strings.rename) },
            text = {
                OutlinedTextField(
                    value = renameText,
                    onValueChange = { renameText = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        val next = renameText.trim()
                        renamingBot = null
                        if (next.isNotEmpty() && next != bot.name) {
                            scope.launch { session.updateProfile(BotProfilePatch(name = next), bot) }
                        }
                    },
                ) { Text(strings.save) }
            },
            dismissButton = {
                TextButton(onClick = { renamingBot = null }) { Text(strings.cancel) }
            },
        )
    }

    movingSectionBot?.let { bot ->
        val existingSections = remember(state) { state.sidebarSections.map { it.name } }
        val inAnySection = remember(state, bot.id) {
            state.sidebarSections.any { sec ->
                sec.bots.any { it.id == bot.id } || sec.chiefs.any { it.id == bot.id }
            }
        }
        AlertDialog(
            onDismissRequest = { movingSectionBot = null },
            title = { Text(strings.moveToDepartment) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    existingSections.forEach { sec ->
                        TextButton(
                            onClick = {
                                movingSectionBot = null
                                scope.launch { session.assignSection(sec, listOf(bot.id)) }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(sec, modifier = Modifier.fillMaxWidth())
                        }
                    }
                    if (inAnySection) {
                        TextButton(
                            onClick = {
                                movingSectionBot = null
                                scope.launch { session.assignSection("", listOf(bot.id)) }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                strings.lang.pick(en = "Remove from department", ja = "部署から外す（一般に移動）", zh = "移出部门（移到“常规”）"),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                    TextButton(
                        onClick = {
                            movingSectionBot = null
                            showingNewSection = true
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("+ ${strings.newSection}", modifier = Modifier.fillMaxWidth())
                    }
                }
            },
            confirmButton = {},
            dismissButton = {
                TextButton(onClick = { movingSectionBot = null }) { Text(strings.cancel) }
            },
        )
    }

    deletingBot?.let { bot ->
        AlertDialog(
            onDismissRequest = { deletingBot = null },
            title = { Text(strings.delete) },
            text = { Text(lang.pick(en = "Delete \"${bot.name}\"?", ja = "「${bot.name}」を削除しますか？", zh = "删除“${bot.name}”？")) },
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
            title = { Text(lang.pick(en = "Delete group chat", ja = "グループチャットを削除", zh = "删除群组聊天")) },
            text = { Text(lang.pick(en = "Delete \"${room.name}\"?", ja = "「${room.name}」を削除しますか？", zh = "删除“${room.name}”？")) },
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
        )
    }

    if (showingUpdates) {
        UpdatesSheet(
            onOpen = { chat ->
                showingUpdates = false
                navigator.open(chat)
            },
            onDismiss = { showingUpdates = false },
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

    if (showingNewSection) {
        NewSectionSheet(onDismiss = { showingNewSection = false })
    }

    managingThreads?.let { chat ->
        TaskSheet(
            chat = chat,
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

private const val FOLDER_ATTENTION = "attention"
private const val FOLDER_GROUPS = "groups"
private const val FOLDER_BOTS = "bots"

/** How often the roster's relative stamps refresh while the screen is started. */
private const val RELATIVE_TIME_TICK_MILLIS = 60_000L

/** Clear of the floating buttons at the top: 6 dp + a 43 dp button + 14 dp. */
private val TOP_CLEARANCE = 63.dp

/** The chip row under the search pill: 8 dp gap + 43 dp chips. */
private val SEARCH_CHIPS_CLEARANCE = 51.dp

/** Room for the floating bar, so the last row can scroll clear of it. */
private val BAR_CLEARANCE = 80.dp

private val TOP_FADE = 96.dp
private val BOTTOM_FADE = 64.dp

/** What a search shows: the reference's filter chips, for what this app has. */
internal enum class SearchFilter(val enLabel: String, val jaLabel: String, val zhLabel: String) {
    ALL("All", "すべて", "全部"),
    MESSAGES("Messages", "メッセージ", "消息"),
    BOTS("Bots", "ボット", "机器人"),
    GROUPS("Groups", "グループ", "群组"),
    ;

    fun label(lang: UiLanguage): String = lang.pick(enLabel, jaLabel, zhLabel)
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
    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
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
                contentDescription = strings.lang.pick(en = "Close search", ja = "検索を閉じる", zh = "关闭搜索"),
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
            val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
            val placeholder = chiefBot?.let {
                lang.pick(en = "Message ${it.name}", ja = "${it.name}にメッセージ", zh = "给 ${it.name} 发消息")
            } ?: lang.pick(en = "Message", ja = "メッセージ", zh = "发消息")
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
                    contentDescription = "Send",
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
    val lang = LocalCompanion.current.chatPreferences.language.collectAsState().value.ui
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
            contentDescription = SearchHitRole.contentDescription(hit.role, hit.name),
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
        }
    }
}

/** Connection state is drawn by [ConnectionStatusBanner] on both screens. */
