package com.openmausbot.companion

import android.app.Application
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import com.openmausbot.companion.audio.VoicePreviewPlayer
import com.openmausbot.companion.audio.VoiceNotePlayer
import com.openmausbot.companion.avatar.AvatarImageStore
import com.openmausbot.companion.connector.DeviceToolDispatcher
import com.openmausbot.companion.connector.PhoneJobCoordinator
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.SseDiagnostics
import com.openmausbot.companion.core.e2e.E2eTunnel
import com.openmausbot.companion.discovery.NsdDiscovery
import com.openmausbot.companion.lifecycle.AlwaysOnAction
import com.openmausbot.companion.lifecycle.AlwaysOnConnectionService
import com.openmausbot.companion.lifecycle.AlwaysOnConnectionState
import com.openmausbot.companion.lifecycle.CallForegroundService
import com.openmausbot.companion.lifecycle.ServiceProcessAnchor
import com.openmausbot.companion.lifecycle.SessionLingerController
import com.openmausbot.companion.lifecycle.SleepHours
import com.openmausbot.companion.lifecycle.alwaysOnAction
import com.openmausbot.companion.lifecycle.installSessionLinger
import com.openmausbot.companion.notifications.LocalNotificationPoster
import com.openmausbot.companion.permissions.CompanionPermissions
import com.openmausbot.companion.sharing.ShareInbox
import com.openmausbot.companion.storage.AlwaysOnPreferences
import com.openmausbot.companion.storage.ChatPreferences
import com.openmausbot.companion.storage.DataStoreConnectionStore
import com.openmausbot.companion.storage.FileRosterSnapshotStore
import com.openmausbot.companion.storage.DeviceConnectorPreferences
import com.openmausbot.companion.storage.OnboardingPreferences
import com.openmausbot.companion.storage.KeystoreTokenStore
import com.openmausbot.companion.ui.FilePreviews
import com.openmausbot.companion.ui.UiPreferences
import com.openmausbot.companion.ui.spaces.CoordinatorDesk
import com.openmausbot.companion.ui.spaces.SpacesRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Application entry: owns the long-lived [Session] and wires
 * [ProcessLifecycleOwner] the way iOS `scenePhase` drives connect and linger.
 */
class OpenMausApp : Application() {
    private val appJob = SupervisorJob()
    val appScope = CoroutineScope(appJob + Dispatchers.Main.immediate)
    private val networkAvailable = MutableStateFlow(true)
    private val appForeground = MutableStateFlow(false)
    private var networkChangeJob: Job? = null
    private val _sleep = MutableStateFlow(SleepHours.phase())
    val sleep = _sleep.asStateFlow()
    private var warnedOfBedtime = false

    lateinit var session: Session
        private set
    lateinit var notifications: LocalNotificationPoster
        private set
    lateinit var discovery: NsdDiscovery
        private set
    lateinit var permissions: CompanionPermissions
        private set

    /**
     * One instance for the whole process: [Session] writes the first-pair
     * education marker into it as part of committing a pairing, and the root
     * router reads it to decide whether that step is due.
     */
    lateinit var onboarding: OnboardingPreferences
        private set
    lateinit var avatars: AvatarImageStore
        private set
    lateinit var voicePreview: VoicePreviewPlayer
        private set
    lateinit var voiceNotes: VoiceNotePlayer
        private set
    lateinit var linger: SessionLingerController
        private set
    lateinit var shareInbox: ShareInbox
        private set
    lateinit var alwaysOn: AlwaysOnPreferences
        private set
    lateinit var deviceConnectorPreferences: DeviceConnectorPreferences
        private set
    lateinit var deviceToolDispatcher: DeviceToolDispatcher
        private set
    lateinit var phoneJobCoordinator: PhoneJobCoordinator
        private set
    lateinit var spacesRepository: SpacesRepository
        private set

    override fun onCreate() {
        super.onCreate()
        E2eTunnel.clockNanos = SystemClock::elapsedRealtimeNanos
        UiPreferences.init(this)
        SseDiagnostics.observer = { failure ->
            android.util.Log.w(
                "OpenMausSse",
                "decode failed kind=${failure.kind ?: "-"} error=${failure.errorType}",
            )
        }
        com.openmausbot.companion.ui.updateChiefCallShortcut(
            context = this,
            chiefName = null,
            lang = com.openmausbot.companion.storage.AppLanguage.fromCode(null).ui,
        )
        shareInbox = ShareInbox()
        appScope.launch(Dispatchers.IO) {
            ShareInbox.cleanStale(cacheDir)
        }
        // Launch stays non-blocking. The preview store awaits the shared
        // completion barrier on its own IO coroutine before writing anything.
        FilePreviews.startStaleCleanup(this, appScope)
        notifications = LocalNotificationPoster(this)
        discovery = NsdDiscovery(this)
        permissions = CompanionPermissions(this)
        onboarding = OnboardingPreferences(this)
        deviceConnectorPreferences = DeviceConnectorPreferences(this)
        deviceToolDispatcher = DeviceToolDispatcher(this, deviceConnectorPreferences, permissions)
        observeNetworkAvailability()
        val deviceNameProvider: () -> String = {
            // User-visible device name; Settings.Global.DEVICE_NAME on API 25+.
            android.provider.Settings.Global.getString(contentResolver, "device_name")
                ?.takeIf { it.isNotBlank() }
                ?: android.os.Build.MODEL
        }
        session = Session(
            scope = appScope,
            connectionStore = DataStoreConnectionStore(this),
            tokenStore = KeystoreTokenStore(this),
            onboardingStore = onboarding,
            rosterSnapshots = FileRosterSnapshotStore(this),
            deviceNameProvider = deviceNameProvider,
            notificationSink = notifications,
            networkAvailable = networkAvailable,
            uiLanguage = { ChatPreferences(this).language.value.ui },
            deviceToolHandler = deviceToolDispatcher::dispatch,
            alwaysOn = { AlwaysOnConnectionState.active },
        )
        ContextCompat.registerReceiver(
            this,
            object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) = session.probeConnection()
            },
            IntentFilter(Intent.ACTION_SCREEN_ON),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        phoneJobCoordinator = PhoneJobCoordinator.forSession(
            scope = appScope,
            session = session,
            isLiveFlow = session.status
                .map { it is Session.Status.Live }
                .stateIn(appScope, SharingStarted.Eagerly, session.status.value is Session.Status.Live),
            connectionIdFlow = session.connection
                .map { it?.id }
                .stateIn(appScope, SharingStarted.Eagerly, session.connection.value?.id),
            configFlow = deviceConnectorPreferences.config,
            isCalendarGranted = permissions::calendarGranted,
            isContactsGranted = permissions::contactsGranted,
            installIdProvider = deviceConnectorPreferences::installId,
            deviceNameProvider = deviceNameProvider,
            appVersionProvider = {
                runCatching {
                    packageManager.getPackageInfo(packageName, 0).versionName
                }.getOrNull()
            },
            dispatcher = deviceToolDispatcher,
        )
        phoneJobCoordinator.start()
        phoneJobCoordinator.observeLifecycle(ProcessLifecycleOwner.get().lifecycle)
        avatars = AvatarImageStore(fetch = session::avatarData)
        voicePreview = VoicePreviewPlayer(this)
        voiceNotes = VoiceNotePlayer(this)
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                appForeground.value = true
            }

            override fun onStop(owner: LifecycleOwner) {
                appForeground.value = false
            }
        })
        spacesRepository = SpacesRepository(
            scope = appScope,
            session = session,
            foreground = appForeground,
            answers = getSharedPreferences(CoordinatorDesk.STORAGE_NAME, MODE_PRIVATE),
        ).also { it.start() }

        // iOS resets the avatar cache inside signOut. Observe Unpaired here so
        // the platform cache cannot outlive the pairing that minted its URLs.
        appScope.launch {
            session.status
                .map { it is Session.Status.Unpaired }
                .distinctUntilChanged()
                .collect { unpaired ->
                    if (unpaired) withContext(Dispatchers.IO) { avatars.clearBlocking() }
                }
        }

        // Foreground reconnects; background lingers. Cutting the stream at
        // onStop would drop a turn that completes seconds after Home — the
        // notification is produced by this stream and nothing else.
        // `session.linger()` on iOS (`ios/App/CompanionApp.swift:26`).
        linger = installSessionLinger(
            lifecycle = ProcessLifecycleOwner.get().lifecycle,
            session = session,
            scope = appScope,
            anchor = ServiceProcessAnchor(this),
            alwaysOn = { AlwaysOnConnectionState.active },
        )

        appScope.launch {
            while (true) {
                checkSleep()
                // Short waits: the phone's own sleep holds a long one back, and the clock can be set.
                delay(minOf(SleepHours.untilNextPhase(), 30_000))
            }
        }
        appScope.launch {
            combine(sleep, appForeground) { phase, inUse -> phase to inUse }.collect { (phase, inUse) ->
                if (phase != SleepHours.Phase.SOON) warnedOfBedtime = false
                else if (inUse && !warnedOfBedtime) {
                    warnedOfBedtime = true
                    notifications.warnOfBedtime()
                }
            }
        }

        alwaysOn = AlwaysOnPreferences(this)
        // The setting is on until someone saves an explicit false. Start the
        // foreground service only once a pairing is actually restored, so an
        // unpaired phone does not post the "staying connected" notification.
        // A reboot is covered by AlwaysOnBootReceiver the same way.
        appScope.launch {
            // A restore still reading the registry says nothing about the pairing yet.
            session.restoreState
                .filter { it !is Session.RestoreState.Pending }
                .map { it is Session.RestoreState.Ready }
                .distinctUntilChanged()
                .collect { paired ->
                    when (alwaysOnAction(alwaysOn.enabled.value, paired, AlwaysOnConnectionState.active)) {
                        AlwaysOnAction.START -> AlwaysOnConnectionService.start(this@OpenMausApp)
                        AlwaysOnAction.STOP -> AlwaysOnConnectionService.stop(this@OpenMausApp)
                        AlwaysOnAction.NONE -> Unit
                    }
                }
        }
        // Removing the last computer leaves nothing to hold the process open for: the
        // service would sit on "reconnecting" forever.
        appScope.launch {
            session.restoreState
                .map { it is Session.RestoreState.Unpaired }
                .distinctUntilChanged()
                .collect { unpaired ->
                    if (unpaired && AlwaysOnConnectionState.active) AlwaysOnConnectionService.stop(this@OpenMausApp)
                }
        }
    }

    /** Opens or shuts the app by the time it is now. A call ends here, since the app may be off the screen during it. */
    fun checkSleep() {
        _sleep.value = SleepHours.phase()
        if (_sleep.value != SleepHours.Phase.ASLEEP) return
        CallForegroundService.hangUp()
        voicePreview.stop()
        voiceNotes.pause()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN && ::avatars.isInitialized) {
            appScope.launch(Dispatchers.IO) {
                avatars.clearDecodedBitmaps()
            }
        }
    }

    private fun transportMask(caps: NetworkCapabilities?): Int {
        if (caps == null) return 0
        var mask = 0
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) mask = mask or 1
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) mask = mask or 2
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) mask = mask or 4
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)) mask = mask or 8
        return mask
    }

    private fun observeNetworkAvailability() {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return
        val stateLock = Any()
        var lastNetworkHandle: Long? = null
        var lastTransportMask = 0
        var hasBaseline = false
        var lastLink: Pair<Long, List<String>>? = null
        val hasNetwork = runCatching {
            val active = cm.activeNetwork
            val caps = active?.let(cm::getNetworkCapabilities)
            lastNetworkHandle = active?.networkHandle
            lastTransportMask = transportMask(caps)
            hasBaseline = lastNetworkHandle != null
            caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        }.getOrDefault(true)
        networkAvailable.value = hasNetwork

        fun scheduleNetworkChange() {
            networkChangeJob?.cancel()
            networkChangeJob = appScope.launch {
                delay(800)
                session.onNetworkChanged()
            }
        }

        fun handleActiveChange(network: Network?, caps: NetworkCapabilities?) {
            val hasInternet = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
            val wasAvailable = networkAvailable.value
            networkAvailable.value = hasInternet
            if (!::session.isInitialized) return
            if (!hasInternet) {
                if (wasAvailable) session.onNetworkLost()
                return
            }
            val handle = runCatching { network?.networkHandle }.getOrNull() ?: return
            val mask = transportMask(caps)
            val changed = synchronized(stateLock) {
                if (!hasBaseline) {
                    lastNetworkHandle = handle
                    lastTransportMask = mask
                    hasBaseline = true
                    false
                } else if (handle != lastNetworkHandle || mask != lastTransportMask) {
                    lastNetworkHandle = handle
                    lastTransportMask = mask
                    true
                } else {
                    false
                }
            }
            if (changed) scheduleNetworkChange()
        }

        runCatching {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    val caps = runCatching { cm.getNetworkCapabilities(network) }.getOrNull()
                    if (caps == null) {
                        networkAvailable.value = true
                    } else {
                        handleActiveChange(network, caps)
                    }
                }

                override fun onLost(network: Network) {
                    val active = runCatching { cm.activeNetwork }.getOrNull()
                    val caps = active?.let { runCatching { cm.getNetworkCapabilities(it) }.getOrNull() }
                    handleActiveChange(active, caps)
                }

                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                    handleActiveChange(network, networkCapabilities)
                }

                /** A new address on the same network (DHCP renewal, IPv6 prefix) strands sockets bound to the old one. */
                override fun onLinkPropertiesChanged(network: Network, linkProperties: LinkProperties) {
                    val handle = network.networkHandle
                    val addresses = linkProperties.linkAddresses.map { it.toString() }.sorted()
                    val changed = synchronized(stateLock) {
                        val previous = lastLink
                        lastLink = handle to addresses
                        previous != null && previous.first == handle && previous.second != addresses
                    }
                    if (changed && ::session.isInitialized) scheduleNetworkChange()
                }
            })
        }
    }
}
