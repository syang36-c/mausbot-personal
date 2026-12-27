package com.openmausbot.companion.ui

import androidx.activity.compose.BackHandler
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.getValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.NotificationAuthorizationState
import com.openmausbot.companion.core.NotificationOnboardingPolicy
import com.openmausbot.companion.core.NotificationTarget
import com.openmausbot.companion.core.OnboardingContext
import com.openmausbot.companion.core.OnboardingPairingState
import com.openmausbot.companion.core.OnboardingRoute
import com.openmausbot.companion.core.OnboardingRouter
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.ui.home.HomeShell
import com.openmausbot.companion.ui.spaces.CoordinatorPlanScreen
import com.openmausbot.companion.ui.spaces.SpaceDetailScreen
import kotlinx.coroutines.launch

/**
 * Which of the six worlds the app is in — the port of `RootView` in
 * `ios/App/CompanionApp.swift`.
 *
 * The decision itself is not here. It is
 * [com.openmausbot.companion.core.OnboardingRouter], in `:core`, because the
 * orderings that matter are invisible until they are wrong: revocation has to
 * outrank a pending deep link, a deep link has to outrank the welcome, and a
 * pairing someone already had must never be handed first-pair education. This
 * file's job is to hand the router honest inputs and to render what it answers.
 *
 * **Nothing here asks the system for a permission.** It used to: the first frame
 * fired a batch request for notifications *and* nearby devices before the app
 * had said what it was, which made refusing both the reasonable answer. Each
 * permission now belongs to the moment it is earned — notifications to the
 * explained step after a first pairing ([NotificationOnboardingScreen]), nearby
 * devices to opening the list of computers ([PairingScreen]).
 */
@Composable
fun CompanionRoot(
    pendingNotification: NotificationTarget?,
    onPendingTargetConsumed: (NotificationTarget) -> Unit,
    pendingChiefCall: Boolean = false,
    onChiefCallConsumed: () -> Unit = {},
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val onboarding = environment.onboarding
    val scope = rememberCoroutineScope()

    val status by session.status.collectAsStateWithLifecycle()
    val connection by session.connection.collectAsStateWithLifecycle()
    val connections by session.connections.collectAsStateWithLifecycle()
    val pairingRequested by session.pairingRequested.collectAsStateWithLifecycle()
    val invite by session.pairingInvite.collectAsStateWithLifecycle()
    val restoreState by session.restoreState.collectAsStateWithLifecycle()
    val notificationAccess by environment.notifications.access.collectAsStateWithLifecycle()
    val welcomeSeen by onboarding.welcomeSeen.collectAsStateWithLifecycle()
    val notificationPromptSeen by onboarding.notificationPromptSeen.collectAsStateWithLifecycle()
    val notificationPending by onboarding.notificationPending.collectAsStateWithLifecycle()

    // Settings, reachable from the unpaired home. iOS puts it in a toolbar
    // `NavigationLink`; there is no navigator in the unpaired world, so this is
    // the whole of that stack.
    var showingUnpairedSettings by rememberSaveable { mutableStateOf(false) }
    var enablingNotifications by remember { mutableStateOf(false) }

    val authorization = notificationAuthorization(notificationAccess)
    val route = OnboardingRouter.route(
        OnboardingContext(
            pairingState = onboardingPairingState(status, connection),
            hasSeenWelcome = welcomeSeen,
            pairingRequested = pairingRequested,
            hasPendingPairingInvite = invite != null,
            notificationOnboardingPending = notificationPending,
            hasSeenNotificationPrompt = notificationPromptSeen,
            notificationAuthorization = authorization,
        ),
    )

    /**
     * Settle the durable marker against what is now known.
     *
     * Reads the flows rather than the values captured by this composition: the
     * coroutine may run after another write landed, and the marker is the one
     * piece of state here that a stale snapshot could destroy.
     */
    fun reconcileNotificationOnboarding() {
        scope.launch {
            onboarding.setNotificationOnboardingPending(
                NotificationOnboardingPolicy.shouldKeepPending(
                    isPending = onboarding.notificationPending.value,
                    hasCompletedStep = onboarding.notificationPromptSeen.value,
                    authorization = authorization,
                ),
            )
        }
    }

    fun startPairing() {
        scope.launch { onboarding.setWelcomeSeen(true) }
        session.beginPairing()
    }

    /**
     * Both answers to the education step end it: the step records that it was
     * answered, and that is *all* it records.
     *
     * Spending the marker is deliberately not done here. It belongs to
     * [NotificationOnboardingPolicy] and reaches disk through the one
     * reconciliation below, so there is a single place that decides when a
     * marker is spent instead of three that have to agree.
     */
    fun finishNotificationStep() {
        scope.launch { onboarding.setNotificationPromptSeen(true) }
    }

    // Back closes Settings rather than the app. The paired world gets this from
    // its navigator; the unpaired home has no navigator, and without this line
    // the first thing a person who opened Settings from it presses puts them
    // back on the launcher.
    BackHandler(enabled = showingUnpairedSettings) { showingUnpairedSettings = false }
    // Leaving this world closes it too, so a later unpair does not land on a
    // Settings screen nobody asked for.
    LaunchedEffect(route) {
        if (route != OnboardingRoute.UNPAIRED_HOME) showingUnpairedSettings = false
    }

    // A pairing that commits answers the welcome and ends the request that
    // opened the form, wherever the person came in from — the welcome, the
    // unpaired home, or a deep link on a first launch nobody had answered.
    //
    // One place. iOS spreads the same two writes over `ChatListView.onAppear`
    // and the education step's `onContinue`, which means two copies of "the
    // request is over" that have to stay in agreement; a stale one is what lets
    // a much later voluntary unpair walk straight back into the pairing form.
    LaunchedEffect(connection != null) {
        if (connection == null) return@LaunchedEffect
        onboarding.setWelcomeSeen(true)
        // A new connection can be added while another is already non-null, so
        // only Session (which knows the redemption result) ends the request.
    }
    // The only thing that spends the marker. One effect, keyed on every input
    // the policy reads, so it runs at launch and again whenever any of them
    // moves — an answer arriving, the step being answered, a fresh pairing
    // setting the marker. Splitting this across the screens that happen to be
    // on top when each changes is how a rule ends up true in one copy and false
    // in another.
    LaunchedEffect(authorization, notificationPromptSeen, notificationPending) {
        reconcileNotificationOnboarding()
    }

    // Resolve above every screen so a tap while unpaired or unauthorized is
    // consumed (and cannot open against the next bond). Re-runs when restoreState
    // leaves Pending so a deferred target is not stranded after a cold-start
    // restore that finishes unpaired. The coordinator owns every consume:
    // identified no-chat inside onPending, and navigate→consume inside commit.
    // RootScreen cannot omit or invert.
    val tapCoordinator = remember { NotificationTapCoordinator() }
    val resolution by tapCoordinator.resolution.collectAsStateWithLifecycle()
    // Persistable: bumping this keys the navigator saver with a generation that
    // is also written into the saved value, so a stack captured while
    // Unauthorized/Unpaired was landing cannot restore after the next pair (§6).
    var bondGeneration by rememberSaveable { mutableIntStateOf(0) }

    LaunchedEffect(status, restoreState) {
        if (NotificationTapCoordinator.leavesBond(status, restoreState)) {
            tapCoordinator.discardResolved()
            bondGeneration += 1
        }
    }
    LaunchedEffect(pendingNotification, status, restoreState) {
        val target = pendingNotification ?: return@LaunchedEffect
        tapCoordinator.onPending(session, target, onPendingTargetConsumed)
    }

    val rootContext = LocalContext.current
    val rootLang = LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle().value.ui
    LaunchedEffect(pendingChiefCall, route, restoreState) {
        if (pendingChiefCall && restoreState !is Session.RestoreState.Pending && route != OnboardingRoute.CHATS) {
            android.widget.Toast.makeText(
                rootContext,
                rootLang.pick(en = "Pair with a computer to start a voice call", zh = "请先与电脑配对，再发起语音通话"),
                android.widget.Toast.LENGTH_SHORT,
            ).show()
            onChiefCallConsumed()
        }
    }

    val themeMode by LocalCompanion.current.chatPreferences.themeMode.collectAsStateWithLifecycle()
    val chatFontSize by LocalCompanion.current.chatPreferences.chatFontSize.collectAsStateWithLifecycle()
    val darkTheme = when (themeMode) {
        com.openmausbot.companion.storage.AppThemeMode.SYSTEM -> androidx.compose.foundation.isSystemInDarkTheme()
        com.openmausbot.companion.storage.AppThemeMode.LIGHT -> false
        com.openmausbot.companion.storage.AppThemeMode.DARK -> true
    }
    val hostActivity = LocalContext.current as? androidx.activity.ComponentActivity
    LaunchedEffect(hostActivity, darkTheme) {
        hostActivity?.enableEdgeToEdge(
            statusBarStyle = if (darkTheme) {
                androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
            } else {
                androidx.activity.SystemBarStyle.light(
                    android.graphics.Color.TRANSPARENT,
                    android.graphics.Color.TRANSPARENT,
                )
            },
            navigationBarStyle = if (darkTheme) {
                androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
            } else {
                androidx.activity.SystemBarStyle.light(
                    android.graphics.Color.TRANSPARENT,
                    android.graphics.Color.TRANSPARENT,
                )
            },
        )
    }

    CompanionTheme(darkTheme = darkTheme, chatFontSize = chatFontSize) {
        // One place for system insets: the app draws edge to edge, so the
        // Surface fills the whole window (its colour shows through the
        // transparent status and gesture bars) and the content inside it keeps
        // clear of the status bar, the gesture bar, and the keyboard.
        Box(modifier = Modifier.fillMaxSize()) {
            Surface(modifier = Modifier.fillMaxSize()) {
                Box(
                    modifier = if (route != OnboardingRoute.CHATS) {
                        Modifier.fillMaxSize().safeDrawingPadding()
                    } else {
                        Modifier.fillMaxSize()
                    },
                ) {
                    when (route) {
                        OnboardingRoute.WELCOME -> WelcomeScreen(
                            onConnect = ::startPairing,
                            onSkip = {
                                // "Not now" is an answer, not a postponement of the same
                                // screen: it is remembered, and it leads to a home that
                                // can still connect and still reach Settings.
                                scope.launch { onboarding.setWelcomeSeen(true) }
                                session.endPairing()
                            },
                        )

                        OnboardingRoute.PAIRING -> {
                            // Being on this screen *is* the request, and it is what
                            // keeps the screen up after `PairingScreen` consumes the
                            // invite that opened it — at which point
                            // `hasPendingPairingInvite` goes false and this is the only
                            // thing left holding the route.
                            LaunchedEffect(Unit) {
                                onboarding.setWelcomeSeen(true)
                                session.beginPairing()
                            }
                            BackHandler {
                                scope.launch { onboarding.setWelcomeSeen(true) }
                                session.endPairing()
                            }
                            PairingScreen(
                                onCancel = {
                                    scope.launch { onboarding.setWelcomeSeen(true) }
                                    session.endPairing()
                                },
                            )
                        }

                        OnboardingRoute.UNPAIRED_HOME -> if (showingUnpairedSettings) {
                            BackHandler { showingUnpairedSettings = false }
                            // The same Settings screen, minus what needs a pairing.
                            // Notifications can be recovered from here without first
                            // entering a connection flow this person just declined.
                            SettingsScreen(
                                onBack = { showingUnpairedSettings = false },
                                onConnect = {
                                    showingUnpairedSettings = false
                                    startPairing()
                                },
                            )
                        } else {
                            UnpairedHomeScreen(
                                onConnect = ::startPairing,
                                onOpenSettings = { showingUnpairedSettings = true },
                            )
                        }

                        OnboardingRoute.NOTIFICATION_PROMPT -> {
                            NotificationOnboardingScreen(
                                enabling = enablingNotifications,
                                onEnable = {
                                    enablingNotifications = true
                                    scope.launch {
                                        // Marked before the prompt is launched, the way
                                        // [PermissionRequests] records every asking as
                                        // part of launching it: a process that dies while
                                        // the system sheet is up has still spent the
                                        // prompt, and re-showing this step afterwards
                                        // would offer a button the OS silently drops.
                                        onboarding.setNotificationPromptSeen(true)
                                        environment.notifications.act()
                                        enablingNotifications = false
                                    }
                                },
                                onSkip = ::finishNotificationStep,
                            )
                        }

                        OnboardingRoute.CHATS -> {
                            PairedScreen(
                                resolution = resolution,
                                bondGeneration = bondGeneration,
                                pendingChiefCall = pendingChiefCall,
                                onChiefCallConsumed = onChiefCallConsumed,
                                onCommit = { held, navigator ->
                                    tapCoordinator.commit(held, navigator, onPendingTargetConsumed)
                                },
                            )
                        }

                        OnboardingRoute.REVOKED -> UnpairedScreen(
                            onPairAgain = {
                                session.signOut()
                                startPairing()
                            },
                            onChooseAnother = connections.firstOrNull { it.id != connection?.id }
                                ?.let { other -> { session.switchComputer(other.id) } },
                        )
                    }
                    val pendingShare by environment.shareInbox.pending.collectAsStateWithLifecycle()
                    pendingShare?.let { share ->
                        ShareSheet(pending = share, onDismiss = environment.shareInbox::consume)
                    }
                }
            }
            // Pairing failures are shown inline on the pairing form, where the
            // action was — a modal on top of it would say the same thing twice.
            if (route != OnboardingRoute.PAIRING) {
                ActionErrorDialog(session)
            }
        }
    }
}

/**
 * Which of the three worlds the pairing is in, as the router asks the question.
 *
 * Revocation is tested first and unconditionally. A token the computer retired
 * is not an empty state and not a pairing: it has its own screen, and no pending
 * invite or requested pairing may push it aside.
 */
internal fun onboardingPairingState(
    status: Session.Status,
    connection: Connection?,
): OnboardingPairingState = when {
    status is Session.Status.Unauthorized -> OnboardingPairingState.REVOKED
    connection != null -> OnboardingPairingState.PAIRED
    else -> OnboardingPairingState.UNPAIRED
}

/**
 * The notification permission, as the marker's lifecycle asks about it.
 *
 * Android answers synchronously — `areNotificationsEnabled()` and
 * `shouldShowRequestPermissionRationale()` both return immediately — so unlike
 * iOS there is no launch window here where the answer is unknown, and
 * [NotificationAuthorizationState.UNRESOLVED] is not produced by this mapping.
 * It exists in the router because the rule it carries is the marker's
 * protection, not iOS's async quirk.
 *
 * [NotificationAccess.BLOCKED] is DETERMINED rather than a fourth case: it means
 * the system will not ask again — pre-33, where there is no runtime permission
 * at all, or a prompt already spent. Education that ends in a button the OS
 * silently drops is worse than no education, so the step is skipped and Settings
 * keeps the recovery path.
 */
internal fun notificationAuthorization(
    access: NotificationAccess,
): NotificationAuthorizationState = when (access) {
    NotificationAccess.ASKABLE -> NotificationAuthorizationState.NOT_DETERMINED
    NotificationAccess.GRANTED, NotificationAccess.BLOCKED ->
        NotificationAuthorizationState.DETERMINED
}

internal class CallController {
    var activeBot by mutableStateOf<Bot?>(null)
    var minimized by mutableStateOf(false)

    /** One call at a time: another Call tap reopens the live call instead of re-labelling it. */
    fun start(bot: Bot) {
        if (activeBot == null) activeBot = bot
        minimized = false
    }

    fun minimize() {
        minimized = true
    }

    fun expand() {
        minimized = false
    }

    fun end() {
        activeBot = null
        minimized = false
    }
}

internal val LocalCallController = staticCompositionLocalOf<CallController?> { null }

@Composable
private fun PairedScreen(
    resolution: NotificationTapCoordinator.Resolution?,
    bondGeneration: Int,
    pendingChiefCall: Boolean = false,
    onChiefCallConsumed: () -> Unit = {},
    onCommit: (NotificationTapCoordinator.Resolution, CompanionNavigator) -> Unit,
) {
    val navigator = rememberCompanionNavigator(bondGeneration)
    var activeHomeTab by rememberSaveable(bondGeneration) { mutableStateOf(HomeTab.INBOX) }
    val callController = remember { CallController() }
    val session = LocalCompanion.current.session
    val state by session.state.collectAsStateWithLifecycle()
    val status by session.status.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val language by LocalCompanion.current.chatPreferences.language.collectAsStateWithLifecycle()
    val chiefBot = state.bots.firstOrNull { it.chiefOfStaff == true }

    LaunchedEffect(chiefBot?.name, language) {
        updateChiefCallShortcut(
            context = context,
            chiefName = chiefBot?.name,
            lang = language.ui,
        )
    }

    LaunchedEffect(pendingChiefCall, state.bots, status) {
        if (!pendingChiefCall) return@LaunchedEffect
        val chief = state.bots.firstOrNull { it.chiefOfStaff == true }
            ?: state.bots.firstOrNull { it.hidden != true }
        if (chief == null) {
            if (status !is Session.Status.Connecting && status !is Session.Status.Live) {
                val lang = language.ui
                android.widget.Toast.makeText(
                    context,
                    lang.pick(en = "Connect to your computer to start a voice call", zh = "当前离线，无法发起语音通话"),
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
                onChiefCallConsumed()
            }
            return@LaunchedEffect
        }
        onChiefCallConsumed()
        if (callController.activeBot != null) {
            callController.expand()
        } else {
            callController.start(chief)
        }
    }

    // Session already resolved the exact task; the coordinator records the
    // stack and consumes in one commit — keyed on generation so a superseded
    // tap cannot run against a newer pending target.
    LaunchedEffect(resolution?.generation) {
        val held = resolution ?: return@LaunchedEffect
        onCommit(held, navigator)
    }

    BackHandler(enabled = navigator.canGoBack) { navigator.pop() }

    CompositionLocalProvider(LocalCallController provides callController) {
        BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
            val isWideTwoPane = maxWidth >= 840.dp
            val topDestination = navigator.stack.last()
            if (isWideTwoPane) {
                Row(modifier = Modifier.fillMaxSize()) {
                    Box(modifier = Modifier.width(340.dp).fillMaxHeight()) {
                        HomeShell(
                            navigator = navigator,
                            activeTab = activeHomeTab,
                            onSelectTab = { activeHomeTab = it },
                            twoPane = true,
                        )
                    }
                    VerticalDivider()
                    Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                        if (topDestination is Destination.Roster) {
                            val lang = LocalAppStrings.current.lang
                            Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
                                EmptyState(
                                    title = lang.pick(en = "Select a conversation", zh = "选择一个对话"),
                                    description = lang.pick(
                                        en = "Choose a bot, group, or space from the left to get started.",
                                        zh = "从左侧选择机器人、群组或空间即可开始。",
                                    ),
                                )
                            }
                        } else {
                            // Every other destination shares the right pane while the
                            // home shell stays visible; none of them needs a back button.
                            PairedDestination(
                                destination = topDestination,
                                navigator = navigator,
                                twoPane = true,
                                activeHomeTab = activeHomeTab,
                                onSelectHomeTab = { activeHomeTab = it },
                            )
                        }
                    }
                }
            } else {
                AnimatedContent(
                    targetState = navigator.stack,
                    contentKey = { stack -> stack.size to stack.last().transitionKey },
                    transitionSpec = {
                        val pushing = targetState.size > initialState.size
                        val popping = targetState.size < initialState.size
                        when {
                            pushing -> fadeIn(tween(Durations.PUSH)) togetherWith
                                (fadeOut(tween(60)) + slideOutHorizontally(tween(Durations.PUSH)) { -it / 25 })
                            popping -> fadeIn(tween(Durations.POP)) togetherWith
                                (fadeOut(tween(60)) + slideOutHorizontally(tween(Durations.POP)) { it / 14 })
                            else -> EnterTransition.None togetherWith ExitTransition.None
                        }
                    },
                    label = "screens",
                ) { stack ->
                    PairedDestination(
                        destination = stack.last(),
                        navigator = navigator,
                        twoPane = false,
                        activeHomeTab = activeHomeTab,
                        onSelectHomeTab = { activeHomeTab = it },
                    )
                }
            }
            callController.activeBot?.let { callBot ->
                CallScreen(
                    bot = callBot,
                    minimized = callController.minimized,
                    onMinimize = callController::minimize,
                    onExpand = callController::expand,
                    onDismiss = callController::end,
                )
            }
        }
    }
}

/** One destination of the paired app, rendered full-screen or in the right pane. */
@Composable
private fun PairedDestination(
    destination: Destination,
    navigator: CompanionNavigator,
    twoPane: Boolean,
    activeHomeTab: HomeTab,
    onSelectHomeTab: (HomeTab) -> Unit,
) {
    when (destination) {
        Destination.Roster -> HomeShell(
            navigator = navigator,
            activeTab = activeHomeTab,
            onSelectTab = onSelectHomeTab,
            twoPane = twoPane,
        )
        else -> Box(modifier = Modifier.fillMaxSize().safeDrawingPadding()) {
            when (destination) {
                Destination.Roster -> Unit
                Destination.Settings -> SettingsScreen(
                    onBack = navigator::pop,
                    onOpenRoutines = { navigator.push(Destination.Routines) },
                    onOpenConnectedApps = { navigator.push(Destination.ConnectedApps) },
                    showBackButton = !twoPane,
                )
                Destination.Routines -> TasksRoutinesScreen(
                    onBack = navigator::pop,
                    // A receipt's "Open task" pushes the chat above this screen, the way
                    // iOS appends it to the same navigation path.
                    onOpenChat = navigator::open,
                    showBackButton = !twoPane,
                )
                Destination.ConnectedApps -> ConnectedAppsScreen(
                    onBack = navigator::pop,
                    onOpenBot = { botId -> navigator.push(Destination.Overview(botId)) },
                    showBackButton = !twoPane,
                )
                // One branch for both shapes of chat address, so a notification's thread
                // becoming an addressed chat re-reads the same screen instead of
                // rebuilding it.
                is Destination.Conversation -> ChatScreen(
                    destination = destination,
                    onResolved = { target ->
                        navigator.selectTask(destination, target)
                    },
                    onBack = navigator::pop,
                    onOpenComputer = { navigator.push(Destination.Computer(it)) },
                    onOpenOverview = { navigator.push(Destination.Overview(it)) },
                    onOpenConnectedApps = { navigator.push(Destination.ConnectedApps) },
                    onOpenRoutines = { navigator.push(Destination.Routines) },
                    // Push Computer keeps the chat under the top; pop to roster does not.
                    retainsDraft = navigator::retainsChatDraft,
                    onOpenChat = navigator::open,
                    twoPane = twoPane,
                    onOpenSpace = navigator::push,
                )
                is Destination.Computer -> ComputerScreen(
                    botId = destination.botId,
                    onBack = navigator::pop,
                    showBackButton = !twoPane,
                )
                is Destination.Overview -> BotOverviewScreen(
                    botId = destination.botId,
                    onBack = navigator::pop,
                    showBackButton = !twoPane,
                )
                Destination.Spaces -> SpacesScreen(
                    onBack = navigator::pop,
                    onOpenSession = { navigator.push(Destination.ExternalSession(it)) },
                    onOpenSpace = navigator::push,
                )
                is Destination.SpaceDetail -> SpaceDetailScreen(
                    spaceId = destination.spaceId,
                    spaceName = destination.spaceName,
                    machine = destination.machine,
                    cwd = destination.cwd,
                    initialTab = destination.initialTab,
                    onBack = navigator::pop,
                    onOpenSession = { navigator.push(Destination.ExternalSession(it)) },
                    showBackButton = !twoPane,
                )
                is Destination.ExternalSession -> ExternalSessionScreen(
                    agentId = destination.agentId,
                    onBack = navigator::pop,
                    onOpenPlan = { navigator.push(Destination.CoordinatorPlan(destination.agentId)) },
                    showBackButton = !twoPane,
                )
                is Destination.CoordinatorPlan -> CoordinatorPlanScreen(
                    agentId = destination.agentId,
                    onBack = navigator::pop,
                    onOpenSession = { navigator.push(Destination.ExternalSession(it)) },
                    showBackButton = !twoPane,
                )
            }
        }
    }
}

@Composable
private fun ActionErrorDialog(session: Session) {
    val message by session.actionErrorFlow.collectAsStateWithLifecycle()
    val text = message ?: return
    val lang = LocalAppStrings.current.lang
    AlertDialog(
        onDismissRequest = { session.actionError = null },
        title = { Text(lang.pick(en = "Something went wrong", zh = "出了点问题")) },
        text = { Text(text) },
        confirmButton = {
            TextButton(onClick = { session.actionError = null }) { Text(lang.pick(en = "OK", zh = "确定")) }
        },
    )
}

/**
 * The token stopped working. Almost always because someone revoked this phone on
 * the computer — which is exactly what that button is for, so the honest thing is
 * to say so and offer to pair again.
 */
@Composable
private fun UnpairedScreen(onPairAgain: () -> Unit, onChooseAnother: (() -> Unit)? = null) {
    val lang = LocalAppStrings.current.lang
    EmptyState(
        title = lang.pick(en = "This phone was unpaired", zh = "这部手机已取消配对"),
        description = lang.pick(en = "It was removed from the computer's Phone settings, or the pairing was reset.", zh = "它已在电脑的手机设置中被移除，或配对已被重置。"),
    ) {
        Button(onClick = onPairAgain) { Text(lang.pick(en = "Pair again", zh = "重新配对")) }
        onChooseAnother?.let { choose ->
            TextButton(onClick = choose) { Text(lang.pick(en = "Use another computer", zh = "使用其他电脑")) }
        }
    }
}

/** SwiftUI's `ContentUnavailableView`, near enough. */
@Composable
fun EmptyState(
    title: String,
    description: String,
    modifier: Modifier = Modifier,
    actions: @Composable () -> Unit = {},
) {
    Column(
        modifier = modifier
            .fillMaxSize()
            .padding(32.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            textAlign = TextAlign.Center,
        )
        Text(
            text = description,
            style = MaterialTheme.typography.bodyMedium,
            color = secondaryTint,
            textAlign = TextAlign.Center,
        )
        actions()
    }
}

/**
 * What makes two destinations "the same screen" for the transition: every chat
 * address is one conversation screen; the rest are themselves.
 */
private val Destination.transitionKey: Any
    get() = if (this is Destination.Conversation) "conversation" else this
