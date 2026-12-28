package com.openmausbot.companion.core

import java.net.URI
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.updateAndGet
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonElement
import okhttp3.OkHttpClient

/**
 * Stream lifecycle, pairing restore, and actions — port of `ios/App/Session.swift`.
 *
 * Pure JVM: storage, device name, notifications, and HTTP are injected so the
 * state machine can be unit-tested with virtual time (`kotlinx-coroutines-test`).
 */
class Session(
    private val scope: CoroutineScope,
    private val connectionStore: ConnectionStore,
    private val tokenStore: TokenStore,
    /**
     * The durable first-pair education marker. Deliberately has no default: the
     * marker is only useful if it outlives the process, and a default would let
     * a wiring slip in `OpenMausApp` silently swap durability for an in-memory
     * boolean that dies with the app — the exact failure the marker exists to
     * prevent, and one no runtime assertion would ever notice.
     */
    private val onboardingStore: OnboardingStore,
    private val deviceNameProvider: () -> String,
    private val rosterSnapshots: RosterSnapshotStore = NoOpRosterSnapshotStore,
    private val notificationSink: NotificationSink = NoOpNotificationSink,
    private val httpClient: OkHttpClient = OkHttpClient(),
    private val clientFactory: (Connection, String?) -> CompanionClient = { connection, token ->
        CompanionClient(connection, token, httpClient)
    },
    private val pairFn: suspend (Connection, String, String, String, String?) -> PairingOutcome =
        { connection, credential, deviceName, pairRequestId, replacesToken ->
            CompanionClient.pairFirstReachable(
                connection = connection,
                credential = credential,
                deviceName = deviceName,
                pairRequestId = pairRequestId,
                replacesToken = replacesToken,
                client = httpClient,
            )
        },
    /**
     * Test seam: override the SSE Flow without subclassing [CompanionClient].
     * When null (and [eventsWithResyncFn] is null) the real [CompanionClient.events]
     * is used with the decode-failure resync hook wired in.
     */
    private val eventsFn: ((CompanionClient, String?, Boolean) -> Flow<StreamFrame>)? = null,
    /** Test seam: override fleet hydrate. */
    private val hydrateFn: suspend (CompanionClient, Int?) -> Fleet = { client, messages ->
        client.fleet(messages, soul = messages != 1)
    },
    /** Test seam: override the engine list read for composer wording. */
    private val instancesFn: suspend (CompanionClient) -> List<Instance> = { client ->
        client.instances()
    },
    /** Test seam: override the authenticated endpoint snapshot. */
    private val metadataFn: suspend (CompanionClient) -> CompanionConnectionMetadata = { client ->
        client.connectionMetadata()
    },
    /** Test seam for the handoff between a completed transfer and its caller. */
    private val afterAttachmentDownload: suspend () -> Unit = {},
    /** Connectivity signal; when false, reconnect waits for a network instead of polling. */
    private val networkAvailable: StateFlow<Boolean> = MutableStateFlow(true),
    /** The reader's UI language, read when a connection failure is worded. */
    private val uiLanguage: () -> UiLanguage = { UiLanguage.EN },
    /** Optional handler for server-initiated device tool requests; null returns not-configured. */
    private val deviceToolHandler: (suspend (Frame.DeviceToolRequest) -> DeviceToolResult)? = null,
    /** Test seam: override the SSE Flow while wiring decode-failure resync hints. Takes precedence over [eventsFn]. */
    private val eventsWithResyncFn: ((
        CompanionClient,
        String?,
        Boolean,
        (SseResyncHint) -> Unit,
    ) -> Flow<StreamFrame>)? = null,
    /** Rate limiter and cooldown tracker for silent decode-failure resyncs. */
    private val resyncGate: SseResyncGate = SseResyncGate(),
    /** True while a foreground service keeps the stream open for notifications; background backoff then caps lower. */
    private val alwaysOn: () -> Boolean = { false },
) {
    sealed interface Status {
        data object Unpaired : Status
        data object Connecting : Status
        data object Live : Status
        data object Unauthorized : Status
        data class Offline(val message: String) : Status
    }

    sealed interface RestoreState {
        data object Pending : RestoreState
        data object Ready : RestoreState
        data object Unpaired : RestoreState
    }

    private val _state = MutableStateFlow(CompanionState())
    val state: StateFlow<CompanionState> = _state.asStateFlow()

    /**
     * Engines that can take a message INTO a turn that is already running.
     * Loaded once per hydrate and only ever used to word the composer: an
     * empty set means "we do not know", and the wording falls back to the
     * weaker promise, which is the one that is always true.
     */
    private val _steeringInstanceIds = MutableStateFlow<Set<String>>(emptySet())
    val steeringInstanceIds: StateFlow<Set<String>> = _steeringInstanceIds.asStateFlow()

    private val _connection = MutableStateFlow<Connection?>(null)
    val connection: StateFlow<Connection?> = _connection.asStateFlow()

    private val _connections = MutableStateFlow<List<Connection>>(emptyList())
    /** All locally paired computers. Only [connection] has an active runtime. */
    val connections: StateFlow<List<Connection>> = _connections.asStateFlow()

    private val _status = MutableStateFlow<Status>(Status.Unpaired)
    val status: StateFlow<Status> = _status.asStateFlow()

    private val _restoreState = MutableStateFlow<RestoreState>(RestoreState.Pending)
    val restoreState: StateFlow<RestoreState> = _restoreState.asStateFlow()

    private val _actionError = MutableStateFlow<String?>(null)
    var actionError: String?
        get() = _actionError.value
        set(value) { _actionError.value = value }
    val actionErrorFlow: StateFlow<String?> = _actionError.asStateFlow()

    private val _configChanges = MutableStateFlow(0)

    /** Counts `config` frames: the computer says a setting changed (the every-bot pause among them) without saying which. */
    val configChanges: StateFlow<Int> = _configChanges.asStateFlow()

    private val _inbox = MutableStateFlow<InboxView?>(null)
    /** The computer's inbox as last read; null until then. */
    val inbox: StateFlow<InboxView?> = _inbox.asStateFlow()

    private val _cards = MutableStateFlow<List<PendingCard>>(emptyList())
    /** The cards waiting on the person: to do, to learn, then news, each newest first. */
    val cards: StateFlow<List<PendingCard>> = _cards.asStateFlow()
    private val cardsGate = Mutex()

    private val _focusedMessageId = MutableStateFlow<String?>(null)
    val focusedMessageId: StateFlow<String?> = _focusedMessageId.asStateFlow()

    private val _pairingInvite = MutableStateFlow<PairingInvite?>(null)
    val pairingInvite: StateFlow<PairingInvite?> = _pairingInvite.asStateFlow()

    private val _pairingRequested = MutableStateFlow(false)
    /** Pairing may be opened while the current computer stays live. */
    val pairingRequested: StateFlow<Boolean> = _pairingRequested.asStateFlow()

    private var registry = ConnectionRegistry()
    private var client: CompanionClient? = null
    private var token: String? = null
    private var rotation = CandidateRotation(emptyList())
    private var streamJob: Job? = null
    private var endpointRefreshJob: Job? = null
    private var streamGeneration = 0
    private var lastMetadataRefreshAtMs: Long = 0L
    private var reconnectDelaySeconds: Long = 0
    @Volatile
    private var inBackground: Boolean = false
    @Volatile
    private var sleepingForReconnect: Boolean = false
    private val reconnectWakeup = Channel<Unit>(Channel.CONFLATED)
    private var screenWatchers = 0
    /** The thread the UI last asked to load; used only when a failed frame cannot name one. */
    @Volatile
    private var openThreadId: String? = null
    /** One newest-page load per thread at a time: a reconnect's refill and the chat's own retry would otherwise both fetch it. */
    private val firstPageLoads = java.util.concurrent.ConcurrentHashMap<String, Mutex>()
    private val gate = Mutex()
    private val notificationGate = Mutex()
    private val attachmentDownloads = AttachmentDownloadCache(scope)
    private val restored = CompletableDeferred<Unit>()
    /** Snapshot writes and removals queue here, so a removal can never be overtaken by an older write. */
    private val snapshotIo = Dispatchers.IO.limitedParallelism(1)
    /** QR credentials authoritatively rejected or redeemed — never start a new request (§6). */
    private val spentQrCredentials = mutableSetOf<String>()

    /**
     * One pairing attempt at a time, plus the invite that arrived during it.
     *
     * [gate] already serialises the redemption, but it is a suspending Mutex and
     * a deep link lands synchronously on whatever thread delivered the Intent.
     * This monitor is the one both sides can hold, so "an attempt is in flight",
     * "an invite is waiting", and the published invite are read and written as a
     * single decision.
     */
    private val inviteLock = Any()
    private var pairingInFlight = false
    private var deferredInvite: PairingInvite? = null

    init {
        // No Exception other than cancellation leaves this launch: it is a root
        // coroutine with no caller to catch for it, so [restoreLocked] reports a
        // failed read instead of throwing it. An Error still propagates, on
        // purpose — a fatal one is not this boundary's to swallow.
        scope.launch {
            try {
                restore()
            } finally {
                restored.complete(Unit)
            }
        }
    }

    /** Wait until the launch-time restore attempt has finished (tests / connect). */
    suspend fun awaitRestored() {
        restored.await()
    }

    /** Rebuild the last connection at launch — three outcomes match iOS Keychain restore. */
    private suspend fun restore() = gate.withLock {
        restoreLocked()
    }

    /**
     * Redeem a one-time pairing credential. Persists only the long-lived device
     * token + connection — never the QR credential/code.
     *
     * A paired phone may add another computer. The active runtime is only
     * replaced after the new credential has committed; another [pair] still
     * cannot overlap this redeem+persist critical section.
     *
     * A route failure is retryable with the same in-memory request id because
     * it is either preflight-only or an ambiguous replay of the same logical
     * redemption. An authoritative response, or receiving the durable token,
     * burns a high-entropy QR before any local save. Six-digit codes remain
     * retryable for compatibility with manual pairing.
     *
     * This is also the one active attempt: from the moment it is marked in
     * flight until [settlePairingAttempt], a deep link waits in memory rather
     * than replacing the credential being redeemed.
     */
    suspend fun pair(
        connection: Connection,
        credential: String,
        pairRequestId: String = UUID.randomUUID().toString(),
    ) {
        awaitRestored()
        gate.withLock {
            if (pairingInFlight) throw PairingInProgressException()
            // An unsafe address has not submitted the code. Let the user correct it and retry.
            if (PairingInvite.normalizedServerCode(credential) != null) connection.requireServerTransport()
            if (isQrCredential(credential) && credential in spentQrCredentials) {
                _actionError.value = SPENT_QR_MESSAGE
                clearInviteIfCredential(credential)
                throw SpentPairingCredentialException()
            }

            // From here this is *the* active attempt. A deep link that arrives
            // now waits in memory instead of taking over the credential slot.
            synchronized(inviteLock) { pairingInFlight = true }
            try {
                val qr = isQrCredential(credential)
                val deviceName = deviceNameProvider()
                // A parsed QR already carries this policy. Manual/discovered entry establishes the
                // same boundary here, before pairFirstReachable can probe or redeem on any route.
                val invited = if (connection.allowedRouteKinds == null) {
                    connection.establishingRoutePolicyFromInvite()
                } else {
                    connection
                }
                val (pairedConnection, pairedToken) = try {
                    redeemPairing(invited, credential, deviceName, pairRequestId)
                } catch (error: Throwable) {
                    if (error is kotlinx.coroutines.CancellationException) throw error
                    val routeFailure = error is PairingRouteError || error is ServerPairingRetryError
                    if (qr && !routeFailure) burnQrCredential(credential)
                    _actionError.value = if (qr && !routeFailure) qrFailureMessage(error) else readable(error)
                    throw error
                }
                if (qr) burnQrCredential(credential)
                var stored = pairedConnection
                val winner = stored.activeEndpoint
                    ?: CompanionEndpoint.direct(stored.host, stored.port, priority = 10_000)
                registry.matchingConnection(stored)?.let { existing -> stored = stored.copy(id = existing.id) }
                val firstPairing = registry.connections.isEmpty()
                val updatedRegistry = registry.upsert(stored)

                try {
                    tokenStore.save(stored.id, pairedToken)
                    // The education marker goes down before the connection
                    // becomes restorable. A process that stops between the two
                    // leaves an orphan marker, which the router ignores while
                    // unpaired; the reverse order would leave a restorable
                    // pairing that skips first-pair education for good.
                    PairingCommitSequence.persist(
                        markNotificationOnboardingPending = {
                            if (firstPairing) onboardingStore.setNotificationOnboardingPending(true)
                        },
                        saveConnection = { connectionStore.saveRegistry(updatedRegistry) },
                    )
                } catch (error: Throwable) {
                    if (error is kotlinx.coroutines.CancellationException) throw error
                    _actionError.value = if (qr) qrFailureMessage(error) else readable(error)
                    throw error
                }

                stopActiveRuntimeLocked()
                registry = updatedRegistry
                _connections.value = registry.connections
                _connection.value = stored
                token = pairedToken
                // The route that just redeemed leads this session; later launches return to the
                // desktop's security-prioritized typed order.
                rotation = CandidateRotation(liveRoutes(stored, winner))
                client = clientFactory(stored, pairedToken)
                _state.value = CompanionState()
                _restoreState.value = RestoreState.Ready
                _pairingRequested.value = false
            } finally {
                settlePairingAttempt()
            }
        }
        connect()
    }

    private suspend fun tokenOfSameComputer(invited: Connection): String? {
        val key = invited.e2e?.key ?: return null
        val saved = registry.connections.firstOrNull { it.e2e?.key == key } ?: return null
        return (tokenStore.read(saved.id) as? TokenStore.ReadResult.Found)?.token
    }

    private suspend fun redeemPairing(
        invited: Connection,
        credential: String,
        deviceName: String,
        requestId: String,
    ): Pair<Connection, String> {
        val serverCode = PairingInvite.normalizedServerCode(credential)
        if (serverCode != null) {
            val descriptor: ServerEnvironment
            val paired: ServerPairResponse
            try {
                descriptor = CompanionClient(invited, null, httpClient).environment()
                paired = CompanionClient.pairWithServer(invited, serverCode, deviceName, requestId, httpClient)
            } catch (error: java.io.IOException) {
                if (error is APIError.Status && error.code < 500 && error.code != 429) throw error
                throw ServerPairingRetryError(error)
            }
            check(paired.environment.environmentId == descriptor.environmentId) {
                "The server changed while pairing. Scan a new code and try again."
            }
            return invited.copy(
                name = paired.environment.label.ifEmpty { invited.name },
                serverEnvironmentId = paired.environment.environmentId,
                serverScopes = paired.session.scopes,
            ) to paired.token
        }
        val outcome = pairFn(invited, credential, deviceName, requestId, tokenOfSameComputer(invited))
        val paired = outcome.response
        var stored = outcome.connection.copy(
            allowedRouteKinds = invited.allowedRouteKinds,
            allowedLocalRouteURLs = invited.allowedLocalRouteURLs,
        )
        if (paired.serverName.isNotEmpty()) stored = stored.copy(name = paired.serverName)
        stored = stored.applyingPairingAdvertisement(paired.hosts, paired.endpoints)
        val winner = outcome.connection.activeEndpoint
            ?: CompanionEndpoint.direct(outcome.connection.host, outcome.connection.port, priority = 10_000)
        stored = winner?.let(stored::promoting) ?: stored.promoting(stored.host)
        return stored to paired.token
    }

    suspend fun pair(
        invite: PairingInvite,
        pairRequestId: String = UUID.randomUUID().toString(),
    ) = pair(invite.connection, invite.credential, pairRequestId)

    /**
     * Accept a deep-link invite after restore has settled. A paired phone can
     * add another computer; the current runtime remains intact until that
     * invitation commits successfully.
     */
    fun receivePairingURL(url: String) {
        if (restored.isCompleted) {
            acceptPairingURL(url)
            return
        }
        scope.launch {
            restored.await()
            acceptPairingURL(url)
        }
    }

    fun receivePairingURI(uri: URI) = receivePairingURL(uri.toString())

    /** The screen took the published invite. A waiting one is not touched. */
    fun consumePairingInvite() = synchronized(inviteLock) {
        _pairingInvite.value = null
    }

    fun beginPairing() {
        _pairingRequested.value = true
    }

    fun endPairing() {
        _pairingRequested.value = false
        consumePairingInvite()
    }

    private fun acceptPairingURL(url: String) {
        synchronized(inviteLock) {
            val invite = PairingInvite.parse(url)
            if (invite == null) {
                _actionError.value =
                    "That pairing invitation is not valid. Start pairing again on your computer."
                return
            }
            if (isQrCredential(invite.credential) && invite.credential in spentQrCredentials) {
                _actionError.value = SPENT_QR_MESSAGE
                return
            }
            // An attempt already in flight owns the screen and the credential
            // slot. This invite waits in memory until that attempt settles;
            // publishing it now would let the finishing attempt erase a
            // credential it never redeemed, and the user would be sent back to
            // the computer for a third QR code (§6).
            if (pairingInFlight) {
                deferredInvite = invite
                return
            }
            _pairingInvite.value = invite
            _pairingRequested.value = true
        }
    }

    /**
     * Close the single active attempt and answer for any invite that arrived
     * while it was in flight.
     *
     * Port of the `defer` block of `submit(_:credential:)` in
     * `ios/App/PairingView.swift`: the waiting invite is presented only while
     * pairing is still requested (`pairingRequested`); a successful pairing
     * clears that flag first and therefore consumes the waiting invite, because
     * §6 gives a one-time credential no second life.
     */
    private fun settlePairingAttempt() {
        synchronized(inviteLock) {
            pairingInFlight = false
            val waiting = deferredInvite
            deferredInvite = null
            if (_pairingRequested.value.not()) {
                _pairingInvite.value = null
                return
            }
            val invite = waiting ?: return
            if (isQrCredential(invite.credential) && invite.credential in spentQrCredentials) return
            _pairingInvite.value = invite
        }
    }

    /** Hold the paired-but-unproven state and say why the phone is offline. */
    private fun markRestoreInconclusive(error: Throwable) {
        _restoreState.value = RestoreState.Pending
        _status.value = Status.Offline(storeFailureMessage(error))
    }

    private fun storeFailureMessage(error: Throwable): String =
        error.message?.takeIf { it.isNotBlank() }
            ?: uiLanguage().pick(en = STORAGE_UNAVAILABLE_MESSAGE, zh = "这部手机刚才无法读取已保存的连接。")

    /**
     * Held under [inviteLock] so adding to the spent set and dropping the invite
     * are one step: an accept that had already read the set must not publish an
     * invite this call is in the middle of burning.
     */
    private fun burnQrCredential(credential: String) = synchronized(inviteLock) {
        spentQrCredentials += credential
        clearInviteIfCredential(credential)
    }

    private fun clearInviteIfCredential(credential: String) = synchronized(inviteLock) {
        val current = _pairingInvite.value
        if (current?.credential == credential) {
            _pairingInvite.value = null
        }
    }

    private fun qrFailureMessage(error: Throwable): String {
        val base = error.message?.takeIf { it.isNotBlank() } ?: "Pairing failed."
        return "$base Start pairing again on your computer and rescan the new QR code."
    }

    fun signOut() {
        attachmentSendIds.clear()
        creationSendIds.clear()
        streamJob?.cancel()
        streamJob = null
        scope.launch {
            gate.withLock { unpairLocked() }
            connect()
        }
    }

    /** Suspending unpair for tests / callers that need completion. */
    suspend fun signOutAndAwait() {
        streamJob?.cancel()
        streamJob = null
        gate.withLock { unpairLocked() }
        connect()
    }

    /** State and connection id are read now; encoding and the file write happen off the caller's thread. */
    private fun writeRosterSnapshot() {
        val id = _connection.value?.id ?: return
        val state = _state.value
        // No cursor means nothing was fetched or restored: keep the stored snapshot rather than overwrite it with a blank one.
        if (state.cursor == null) return
        scope.launch(snapshotIo) {
            rosterSnapshots.write(id, CompanionJson.encodeToString(RosterSnapshot.serializer(), state.rosterSnapshot()))
        }
    }

    private fun removeRosterSnapshot(id: String) {
        scope.launch(snapshotIo) { rosterSnapshots.remove(id) }
    }

    /** Remove only the selected computer. Other saved computers remain usable. */
    private suspend fun unpairLocked() {
        val id = _connection.value?.id ?: registry.activeConnectionId
        stopActiveRuntimeLocked()
        if (id != null) {
            tokenStore.remove(id)
            removeRosterSnapshot(id)
        }
        registry = id?.let(registry::remove) ?: ConnectionRegistry()
        _connections.value = registry.connections
        connectionStore.saveRegistry(registry)
        if (registry.connections.isEmpty()) {
            // The pairing that earned the education step is gone, so its marker
            // goes too. Removing one of several computers must not consume the
            // first-pair marker for the others.
            onboardingStore.setNotificationOnboardingPending(false)
        }
        _connection.value = null
        _status.value = Status.Unpaired
        _restoreState.value = RestoreState.Unpaired
        restoreSelectedConnectionLocked()
        emptyInviteQueue()
        // Two branches, matching iOS signOut:
        // - Had a computer (id != null): forgetConnection — leave pairingRequested
        //   alone. Pair again does signOut() then beginPairing(); a late clear
        //   here would overwrite the new true after the first suspension above.
        // - Nothing to forget (id == null): clearActiveConnection — zero the flag.
        if (id == null) {
            _pairingRequested.value = false
        }
    }

    /** Switches active runtime only after the chosen computer's token is readable. */
    fun switchComputer(id: String) {
        scope.launch {
            awaitRestored()
            gate.withLock {
                val saved = registry.connection(id) ?: return@withLock
                if (_connection.value?.id == id) {
                    restartStreamLocked()
                    return@withLock
                }
                when (val stored = tokenStore.read(id)) {
                    is TokenStore.ReadResult.Found -> {
                        stopActiveRuntimeLocked()
                        registry = registry.select(id) ?: registry
                        _connections.value = registry.connections
                        connectionStore.saveRegistry(registry)
                        configureActiveConnectionLocked(saved, stored.token)
                    }
                    is TokenStore.ReadResult.Unavailable -> {
                        _actionError.value = if (stored.locked) {
                            "Unlock this phone, then try switching computers again."
                        } else {
                            stored.message
                        }
                    }
                    TokenStore.ReadResult.Missing -> {
                        _actionError.value =
                            "This saved connection is no longer available on this phone. Remove it and pair again."
                    }
                }
            }
            connect()
        }
    }

    fun forgetConnection(id: String) {
        scope.launch {
            awaitRestored()
            gate.withLock {
                if (registry.connection(id) == null) return@withLock
                val wasActive = registry.activeConnectionId == id
                if (wasActive) stopActiveRuntimeLocked()
                tokenStore.remove(id)
                removeRosterSnapshot(id)
                registry = registry.remove(id)
                _connections.value = registry.connections
                connectionStore.saveRegistry(registry)
                if (registry.connections.isEmpty()) onboardingStore.setNotificationOnboardingPending(false)
                if (wasActive) {
                    _connection.value = null
                    _status.value = Status.Unpaired
                    _restoreState.value = RestoreState.Unpaired
                    restoreSelectedConnectionLocked()
                }
            }
            connect()
        }
    }

    private fun stopActiveRuntimeLocked() {
        E2eTunnels.closeFor(_connection.value, token)
        attachmentDownloads.clear()
        streamGeneration += 1
        streamJob?.cancel()
        streamJob = null
        endpointRefreshJob?.cancel()
        endpointRefreshJob = null
        lastMetadataRefreshAtMs = 0L
        reconnectDelaySeconds = 0
        screenWatchers = 0
        openThreadId = null
        resyncGate.reset()
        client = null
        token = null
        rotation = CandidateRotation(emptyList())
        _state.value = CompanionState()
        _inbox.value = null
        _cards.value = emptyList()
        notificationSink.setBadge(0)
    }

    /**
     * Unpairing takes the invite queue with it. An invite that outlived the
     * binding it was meant for comes back on a later pairing screen and
     * redeems a credential the computer retired long ago.
     *
     * There is never a waiting invite left to clear here: [settlePairingAttempt]
     * releases or drops it inside the same [gate] section sign-out is waiting on.
     */
    private fun emptyInviteQueue() = synchronized(inviteLock) {
        _pairingInvite.value = null
    }

    /**
     * Updates foreground/background state so background reconnects back off longer
     * to save radio and CPU power, while returning to the foreground wakes any
     * sleeping backoff immediately.
     */
    fun setBackground(background: Boolean) {
        inBackground = background
        if (background) writeRosterSnapshot()
        if (!background) {
            reconnectDelaySeconds = 0
            if (sleepingForReconnect) {
                reconnectWakeup.trySend(Unit)
            }
        }
    }

    /** Reset transport sockets and wake reconnect backoff immediately after a network handle/transport change. */
    fun onNetworkChanged() {
        scope.launch {
            restored.await()
            gate.withLock { resetAndReconnectLocked(client ?: return@withLock) }
        }
    }

    /** The phone lost its network: say so now and drop sockets that can no longer carry anything. */
    fun onNetworkLost() {
        scope.launch {
            restored.await()
            gate.withLock {
                val activeClient = client ?: return@withLock
                val st = _status.value
                if (st !is Status.Live && st !is Status.Connecting) return@withLock
                activeClient.resetTransport()
                _status.value = Status.Offline(offlineMessage())
            }
        }
    }

    /**
     * Check a link that reads Live but may have died silently (foreground, screen on, a failed action): one ping with
     * a short reply window, and a miss reconnects at once instead of waiting out the idle keepalive.
     */
    fun probeConnection() {
        scope.launch {
            restored.await()
            val activeClient = client?.takeIf { _status.value is Status.Live } ?: return@launch
            if (activeClient.probe()) return@launch
            gate.withLock {
                if (client === activeClient) resetAndReconnectLocked(activeClient)
            }
        }
    }

    private suspend fun resetAndReconnectLocked(activeClient: CompanionClient) {
        activeClient.resetTransport()
        reconnectDelaySeconds = 0
        reconnectWakeup.trySend(Unit)
        restartStreamLocked()
    }

    private fun offlineComputerMessage(): String = uiLanguage().pick(en = "This computer is offline.", zh = "这台电脑已离线。")

    /** What an action failure says to a person, in the UI language. */
    private fun readable(error: Throwable): String? = (error as? APIError)?.message(uiLanguage()) ?: error.message

    private fun offlineMessage(): String = uiLanguage().pick(en = "You're offline.", zh = "手机没有联网。")

    /** Called when the app comes to the front, and once at launch. */
    fun connect() {
        scope.launch {
            restored.await()
            gate.withLock {
                if (client == null && _restoreState.value is RestoreState.Pending) {
                    restoreLocked()
                }
                if (client == null || streamJob != null) return@withLock
                reconnectDelaySeconds = 0
                streamGeneration += 1
                val generation = streamGeneration
                // Publish the handle while still holding `gate`, exactly as
                // restartStreamLocked() does. On a scope that starts children
                // eagerly or on another thread, a stream that fails without ever
                // suspending can reach its `finally` before the launching
                // coroutine's next line: it would clear a streamJob still null
                // and the finished job would then be published behind it, after
                // which connect() — which only tests `streamJob != null` — never
                // reopens the stream. Holding the lock makes that `finally` wait.
                streamJob = scope.launch {
                    try {
                        runStream()
                    } finally {
                        gate.withLock {
                            if (streamGeneration == generation) {
                                streamJob = null
                            }
                        }
                    }
                }
            }
        }
    }

    /**
     * Rebuild the saved pairing, reporting a failed read instead of throwing it.
     *
     * Cancellation still propagates, and so does anything that is not an
     * `Exception`: an `Error` is left to the handler it was always headed for.
     *
     * Two of the three callers are fire-and-forget launches, where a thrown
     * failure has no one to catch it and reaches the uncaught handler. A read
     * that could not complete is also inconclusive: it did not establish that
     * this phone is unpaired, so the pairing is left standing (`Pending` keeps
     * the session in a protected pending state) and the phone reads offline. That extends the
     * answer `ios/App/Session.swift` already gives for a Keychain it cannot
     * open, and that a locked token already gets here, to a store that throws.
     */
    private suspend fun restoreLocked() {
        try {
            restoreFromStoresLocked()
        } catch (cancellation: CancellationException) {
            throw cancellation
        } catch (error: Exception) {
            markRestoreInconclusive(error)
        }
    }

    private suspend fun restoreFromStoresLocked() {
        val restoredRegistry = connectionStore.loadRegistry()
        registry = restoredRegistry.registry.normalized()
        _connections.value = registry.connections
        if (restoredRegistry.migratedLegacyConnection) {
            // The old record is still intact until a v1 write succeeds. A
            // read-only/transiently failing store must not turn an otherwise
            // usable legacy pairing into an offline state merely because this
            // optional migration could not be committed today.
            try {
                connectionStore.saveRegistry(registry)
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (_: Exception) {
                // Keep the in-memory registry; the next launch retries the
                // one-way migration from the untouched legacy record.
            }
        }
        restoreSelectedConnectionLocked()
    }

    /** Restore the selected record, dropping only records whose token is truly missing. */
    private suspend fun restoreSelectedConnectionLocked() {
        while (true) {
            val saved = registry.activeConnection
            if (saved == null) {
                _connection.value = null
                _restoreState.value = RestoreState.Unpaired
                _status.value = Status.Unpaired
                return
            }
            val stored = try {
                tokenStore.read(saved.id)
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (error: Exception) {
                TokenStore.ReadResult.Unavailable(locked = false, message = storeFailureMessage(error))
            }
            when (stored) {
                is TokenStore.ReadResult.Unavailable -> {
                    _connection.value = saved
                    _restoreState.value = RestoreState.Pending
                    _status.value = Status.Offline(
                        if (stored.locked) {
                            uiLanguage().pick(en = "Unlock this phone to reach your computer.", zh = "请先解锁这部手机，才能连接你的电脑。")
                        } else {
                            stored.message
                        },
                    )
                    return
                }
                TokenStore.ReadResult.Missing -> {
                    registry = registry.remove(saved.id)
                    _connections.value = registry.connections
                    connectionStore.saveRegistry(registry)
                }
                is TokenStore.ReadResult.Found -> {
                    configureActiveConnectionLocked(saved, stored.token)
                    return
                }
            }
        }
    }

    private suspend fun configureActiveConnectionLocked(saved: Connection, storedToken: String) {
        _connection.value = saved
        token = storedToken
        // A restored pairing walks the desktop's advertised priority, and it walks
        // it credential-safely: a connection already on a protected route never
        // reaches for a local one. Surviving a failover is not a promotion — the
        // computer still decides which protected route leads.
        rotation = CandidateRotation(saved.orderedEndpoints)
        val first = rotation.currentEndpoint?.let(saved::dialing) ?: saved
        client = clientFactory(first, storedToken)
        _restoreState.value = RestoreState.Ready
        _status.value = Status.Connecting
        // The file read and JSON decode stay off the thread the app draws on.
        val snapshot = withContext(snapshotIo) {
            rosterSnapshots.read(saved.id)?.let { json ->
                runCatching { CompanionJson.decodeFromString(RosterSnapshot.serializer(), json) }
                    .onFailure { rosterSnapshots.remove(saved.id) }
                    .getOrNull()
            }
        }
        snapshot?.let { restored -> _state.update { it.restoring(restored) } }
    }

    /** Update only the active record; never overwrite the other saved computers. */
    private suspend fun persistActiveConnectionLocked(updated: Connection) {
        registry = registry.upsert(updated, makeActive = false)
        _connections.value = registry.connections
        _connection.value = updated
        connectionStore.saveRegistry(registry)
    }

    /**
     * Pull-to-refresh: reopen the stream and wait until status leaves connecting
     * or 10s — so the spinner means what it appears to mean.
     *
     * Restarts under the session mutex (not a fire-and-forget enqueue) so a
     * caller on any dispatcher observes Connecting before the wait loop runs.
     */
    suspend fun refresh() {
        awaitRestored()
        gate.withLock {
            if (client == null && _restoreState.value is RestoreState.Pending) {
                restoreLocked()
            }
            if (client == null) return@withLock
            client?.resetTransport()
            streamJob?.cancel()
            streamJob = null
            reconnectDelaySeconds = 0
            streamGeneration += 1
            val generation = streamGeneration
            _status.value = Status.Connecting
            val job = scope.launch {
                try {
                    runStream()
                } finally {
                    gate.withLock {
                        if (streamGeneration == generation) {
                            streamJob = null
                        }
                    }
                }
            }
            streamJob = job
        }
        withTimeoutOrNull(10_000) {
            while (_status.value is Status.Connecting && currentCoroutineContext().isActive) {
                delay(120)
            }
        }
    }

    fun watchScreen(ofBotId: String) {
        scope.launch {
            gate.withLock {
                screenWatchers += 1
                if (screenWatchers == 1) restartStreamLocked()
            }
        }
    }

    fun stopWatchingScreen(ofBotId: String) {
        scope.launch {
            gate.withLock {
                screenWatchers = maxOf(0, screenWatchers - 1)
                if (screenWatchers == 0) {
                    _state.update { it.clearScreen(ofBotId) }
                    restartStreamLocked()
                }
            }
        }
    }

    private fun restartStream() {
        scope.launch {
            gate.withLock { restartStreamLocked() }
        }
    }

    private fun restartStreamLocked() {
        if (streamJob == null) return
        streamJob?.cancel()
        streamJob = null
        if (client == null) return
        reconnectDelaySeconds = 0
        streamGeneration += 1
        val generation = streamGeneration
        // Launch without holding the mutex across runStream — the job handle is
        // published immediately so a concurrent connect() sees it.
        val job = scope.launch {
            try {
                runStream()
            } finally {
                gate.withLock {
                    if (streamGeneration == generation) {
                        streamJob = null
                    }
                }
            }
        }
        streamJob = job
    }

    /** Called when the app leaves the screen — deliberate disconnect so the cursor is known. */
    fun disconnect() {
        streamJob?.cancel()
        streamJob = null
        endpointRefreshJob?.cancel()
        endpointRefreshJob = null
        // A cancelled stream leaves its last status behind; work gated on Live (phone jobs) must stop with it.
        if (_status.value is Status.Live) _status.value = Status.Offline(uiLanguage().pick(en = "Disconnected in the background.", zh = "已在后台断开。"))
    }

    private suspend fun runStream() {
        val triedRoutes = mutableSetOf<String>()
        var initialPass = true
        while (currentCoroutineContext().isActive) {
            val activeClient = client ?: return
            triedRoutes += activeClient.connection.baseUrl.toString()
            _status.value = Status.Connecting
            var receivedHello = false
            var advancedToUntriedRoute = false
            try {
                activeClient.connection.serverEnvironmentId?.let {
                    // Fail closed before sending the bearer if the address serves a new workspace.
                    try {
                        activeClient.verifyServerEnvironment()
                    } catch (error: APIError.Status) {
                        if (error.isUnauthorized) {
                            _status.value = Status.Unauthorized
                            return
                        }
                        throw error
                    }
                }
                val cursor = _state.value.cursor
                val screens = screenWatchers > 0
                val onResyncHint: (SseResyncHint) -> Unit = { hint ->
                    onSseResyncHint(hint, activeClient)
                }
                val stream = when {
                    eventsWithResyncFn != null ->
                        eventsWithResyncFn.invoke(activeClient, cursor, screens, onResyncHint)
                    eventsFn != null ->
                        eventsFn.invoke(activeClient, cursor, screens)
                    else ->
                        activeClient.events(cursor, screens, onResyncHint)
                }
                stream.collect { frame ->
                        currentCoroutineContext().ensureActive()
                        reconnectDelaySeconds = 0
                        triedRoutes.clear()

                        when (val payload = frame.frame) {
                            is Frame.Hello -> {
                                receivedHello = true
                                initialPass = false
                                if (!payload.resumed) {
                                    hydrate()
                                    _state.update { it.resetCursor(payload.cursor) }
                                    writeRosterSnapshot()
                                } else {
                                    refillViewedThread(activeClient, _connection.value?.id)
                                }
                                _status.value = Status.Live
                                promoteWorkingRoute()
                                val nowMs = System.currentTimeMillis()
                                if (!payload.resumed || nowMs - lastMetadataRefreshAtMs >= METADATA_REFRESH_COOLDOWN_MS) {
                                    lastMetadataRefreshAtMs = nowMs
                                    refreshConnectionMetadata(activeClient)
                                }
                            }
                            is Frame.DeviceToolRequest -> {
                                scope.launch {
                                    val result = runCatching {
                                        deviceToolHandler?.invoke(payload)
                                            ?: DeviceToolResult(
                                                requestId = payload.requestId,
                                                ok = false,
                                                error = "Device tool handler is not configured",
                                            )
                                    }.getOrElse { error ->
                                        DeviceToolResult(
                                            requestId = payload.requestId,
                                            ok = false,
                                            error = error.message ?: "Device tool execution failed",
                                        )
                                    }
                                    runCatching { activeClient.submitDeviceToolResult(result) }
                                }
                                _state.update { it.advance(frame.seq) }
                            }
                            else -> {
                                _state.update { it.apply(frame).advance(frame.seq) }
                                notificationSink.setBadge(_state.value.unreadCount)
                                if (payload is Frame.Config) _configChanges.update { it + 1 }
                                if (payload is Frame.Notify) {
                                    notificationSink.deliver(payload.notification, frame.seq)
                                }
                                if (payload is Frame.NotificationsRead) notificationSink.dismiss(payload.ids)
                                if (payload is Frame.TerminalWaits) notificationSink.terminalWaits(payload)
                                if (payload is Frame.Cards) scope.launch { refreshCards() }
                            }
                        }
                    }
                // A live stream may close normally and should reopen on the working route.
                // An empty/comment-only response never connected: retrying it forever would
                // strand the phone even when another advertised route can reach the computer.
                if (!receivedHello) throw MissingStreamHelloException()
                _status.value = Status.Offline(uiLanguage().pick(en = "Lost the connection.", zh = "连接已断开。"))
            } catch (error: Throwable) {
                if (!currentCoroutineContext().isActive || error is kotlinx.coroutines.CancellationException) {
                    return
                }
                if (error.isE2eHardStop()) {
                    E2eTunnels.closeFor(activeClient.connection, null)
                    _status.value = Status.Unauthorized
                    return
                }
                val apiError = error as? APIError
                if (apiError?.isUnauthorized == true) {
                    _status.value = Status.Unauthorized
                    return
                }
                _status.value = Status.Offline(failureMessage(error))
                val nextRouteUrl = client?.connection?.baseUrl?.toString()
                if (initialPass && nextRouteUrl != null && nextRouteUrl !in triedRoutes) {
                    advancedToUntriedRoute = true
                }
            }

            if (!currentCoroutineContext().isActive) return
            if (advancedToUntriedRoute) {
                // Initial route pass: fail over to an untried route without exponential backoff.
                delay(50)
            } else if (!networkAvailable.value) {
                // No active network: suspend until connectivity returns rather than
                // waking the radio on a timer.
                reconnectDelaySeconds = 0
                sleepingForReconnect = true
                try {
                    networkAvailable.first { it }
                } finally {
                    sleepingForReconnect = false
                }
            } else {
                initialPass = false
                val maxDelay = when {
                    !inBackground -> FOREGROUND_MAX_RECONNECT_DELAY_SECONDS
                    alwaysOn() -> ALWAYS_ON_MAX_RECONNECT_DELAY_SECONDS
                    else -> BACKGROUND_MAX_RECONNECT_DELAY_SECONDS
                }
                reconnectDelaySeconds = if (reconnectDelaySeconds == 0L) 1L else minOf(reconnectDelaySeconds * 2, maxDelay)
                reconnectWakeup.tryReceive()
                sleepingForReconnect = true
                try {
                    withTimeoutOrNull(reconnectDelaySeconds * 1_000L) {
                        reconnectWakeup.receive()
                    }
                } finally {
                    sleepingForReconnect = false
                }
                if (!networkAvailable.value && currentCoroutineContext().isActive) {
                    reconnectDelaySeconds = 0
                    sleepingForReconnect = true
                    try {
                        networkAvailable.first { it }
                    } finally {
                        sleepingForReconnect = false
                    }
                }
            }
        }
    }

    private suspend fun hydrate(
        silent: Boolean = false,
        source: CompanionClient? = null,
        expectedConnectionId: String? = null,
    ) {
        val activeClient = source ?: client ?: return
        val connectionId = expectedConnectionId ?: _connection.value?.id
        if (client !== activeClient || _connection.value?.id != connectionId) return
        val fleet = try {
            hydrateFn(activeClient, 1)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if (!silent) throw error
            return
        }
        currentCoroutineContext().ensureActive()
        if (client !== activeClient || _connection.value?.id != connectionId) return
        _state.update { old ->
            if (silent) return@update old.hydrateBesideStream(fleet)
            val fresh = old.hydrate(fleet)
            val viewed = openThreadId
            val shown = viewed?.let { old.messages[it] }
            // The open chat keeps what it shows until refillViewedThread merges its newest page in.
            if (viewed == null || shown.isNullOrEmpty()) fresh
            else fresh.mergeRows(ThreadPage(shown), viewed)
        }
        notificationSink.setBadge(_state.value.unreadCount)
        refillViewedThread(activeClient, connectionId)
        // Deliberately off hydrate's critical path: this only words the
        // composer, and the cursor commit — and with it the whole stream —
        // must not wait on a request that says nothing about the transcript.
        // An older harness omits the flag and every engine reads as
        // non-steering, which is the conservative wording.
        scope.launch {
            val ids = try {
                instancesFn(activeClient)
                    .filter { it.capabilities?.queueing == true }
                    .map { it.instanceId }
                    .toSet()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                emptySet()
            }
            if (client !== activeClient || _connection.value?.id != connectionId) return@launch
            _steeringInstanceIds.value = ids
        }
    }

    /** The fleet carries one preview message per thread, so the thread being looked at needs its newest page. */
    private fun refillViewedThread(activeClient: CompanionClient, connectionId: String?) {
        val viewed = openThreadId ?: return
        if (_state.value.hasLoadedPage(viewed)) return
        scope.launch { loadFirstPage(viewed, activeClient, connectionId) }
    }

    /**
     * Decode failures never reach [_actionError] or the status banner. Each hint
     * is rate-limited first; a permitted reload or hydrate runs off the stream
     * reader's thread and its result is applied only while the same connection
     * and client are still active.
     */
    private fun onSseResyncHint(hint: SseResyncHint, source: CompanionClient) {
        val connectionId = _connection.value?.id ?: return
        if (client !== source) return
        val decision = resyncGate.decide(threadId = hint.threadId, openThreadId = openThreadId)
        if (decision is SseResyncGate.Decision.Suppressed) return
        scope.launch {
            when (decision) {
                is SseResyncGate.Decision.ReloadThread ->
                    loadThreadPage(decision.threadId, source, connectionId)
                SseResyncGate.Decision.Hydrate ->
                    hydrate(silent = true, source = source, expectedConnectionId = connectionId)
                SseResyncGate.Decision.Suppressed -> Unit
            }
        }
    }

    /**
     * Load one thread page into state. Shared by [loadThread] and the silent
     * decode-failure resync so the merge has one implementation; this helper
     * never touches [_actionError] and always rethrows cancellation. Returns
     * null when offline or discarded because the active client/connection moved.
     */
    private suspend fun loadThreadPage(
        threadId: String,
        source: CompanionClient? = null,
        expectedConnectionId: String? = null,
    ): Result<Unit>? {
        val activeClient = source ?: client ?: return null
        val connectionId = expectedConnectionId ?: _connection.value?.id
        if (client !== activeClient || _connection.value?.id != connectionId) return null
        return try {
            val initial = _state.value
            val page = activeClient.messages(threadId, limit = 50)
            currentCoroutineContext().ensureActive()
            if (client !== activeClient || _connection.value?.id != connectionId) return null
            _state.update { state ->
                state.merge(state.resolvePage(threadId, page, initial), threadId)
            }
            Result.success(Unit)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if (client !== activeClient || _connection.value?.id != connectionId) return null
            Result.failure(error)
        }
    }

    /**
     * Turn a stream failure into advice a person can act on and, when the failure belongs to the
     * route rather than to the pairing, move the dial so the retry that follows tries somewhere
     * new. The trust ratchet in [CandidateRotation] decides what "somewhere new" may be, so the
     * banner only names a route the client was actually rebuilt for — it can no longer promise a
     * switch a policy guard then refuses.
     *
     * A 401 never reaches here: the unauthorized path returns before this is called.
     */
    private suspend fun failureMessage(error: Throwable): String {
        val lang = uiLanguage()
        if (!networkAvailable.value) return offlineMessage()
        val moved = gate.withLock { advanceRouteLocked(error) }
            ?: return error.message?.takeIf { it.isNotBlank() } ?: lang.pick(en = "Could not reach the computer.", zh = "连不上电脑。")
        if (_connection.value?.e2e != null && ConnectionAdvice.gatewayStatus(error) == null) return e2eFailureMessage(error, lang)
        return ConnectionAdvice.message(error, moved.failedAddress, moved.failedPort, moved.next, lang)
    }

    /** Every encrypted route races at once, so a failure belongs to all of them, never to one named address. */
    private fun e2eFailureMessage(error: Throwable, lang: UiLanguage): String = when (ConnectionAdvice.classify(error)) {
        ConnectionFailure.NOT_CONNECTED_TO_INTERNET -> lang.pick(en = "You're offline.", zh = "手机没有联网。")
        ConnectionFailure.TIMED_OUT -> lang.pick(en = "Your computer isn't answering.", zh = "电脑没有响应。")
        ConnectionFailure.NETWORK_CONNECTION_LOST, ConnectionFailure.CANCELLED, ConnectionFailure.OTHER ->
            lang.pick(en = "The encrypted connection to your computer dropped.", zh = "与电脑的加密连接断开了。")
        else -> lang.pick(en = "Couldn't reach your computer on any of its routes.", zh = "所有线路都连不上电脑。")
    } + lang.pick(en = " The app keeps retrying automatically.", zh = "app 会自动重试。")

    /**
     * Advance the walk and rebuild the client for the route it landed on, as one
     * step under [gate]. Null when there is no pairing to move.
     *
     * `rotation` and `client` are one fact in two fields — which route the next
     * attempt uses, and the client that will make it. Every other writer of that
     * pair ([updateAddress], [refreshConnectionMetadata], [unpairLocked]) already
     * changes them under [gate], and each of those writers *suspends* on a store
     * in the middle. `Dispatchers.Main.immediate` does not help there: a
     * suspension is exactly where another coroutine on the same thread runs. A
     * failure that advanced the walk in that window used to be overwritten a line
     * later by a refresh that had read the old rotation, leaving `client` dialing
     * one route while `rotation.currentEndpoint` named another — and
     * [promoteWorkingRoute] then persists the one that did not carry the stream.
     */
    private fun advanceRouteLocked(error: Throwable): RouteMove? {
        val connection = _connection.value ?: return null
        val failed = rotation.currentEndpoint
            ?: connection.activeEndpoint
            ?: CompanionEndpoint.direct(connection.host, connection.port, priority = 10_000)
        if (connection.e2e != null) {
            return RouteMove(
                failedAddress = failed?.displayAddress ?: connection.host,
                failedPort = failed?.port ?: connection.port,
                next = null,
            )
        }
        var next: String? = null
        val candidate = rotation.advanceEndpoint(error)
        val activeToken = token
        if (candidate != null && activeToken != null) {
            client = clientFactory(connection.dialing(candidate), activeToken)
            next = candidate.displayAddress
        }
        return RouteMove(
            failedAddress = failed?.displayAddress ?: connection.host,
            failedPort = failed?.port ?: connection.port,
            next = next,
        )
    }

    /** What [advanceRouteLocked] decided, for the banner to describe. */
    private data class RouteMove(
        val failedAddress: String,
        val failedPort: Int,
        val next: String?,
    )

    /**
     * Persist the route that carried a live stream.
     *
     * A legacy host list promotes the winner for the next launch. A typed list is *not*
     * reordered: the desktop's advertised priority keeps deciding which protected route leads,
     * so a route that merely survived a failover does not outrank a hosted route the computer
     * put first. The one thing recording a protected winner changes is that cleartext routes it
     * superseded stop leading — see [Connection.orderedEndpoints].
     *
     * Under [gate], and that is the point rather than decoration. This used to read `_connection`,
     * write it, and *then* suspend in [ConnectionStore.save] with nothing held. Every other writer
     * of the stored connection — a manual address edit, a metadata refresh, a sign-out — runs
     * inside [gate], so one of them could take the whole section during that suspension and save
     * its own connection first; the promotion's older save then landed on top of it. The measured
     * case is the address edit: the phone came back on the address the user had just replaced,
     * because memory and disk disagreed and the next launch believes the disk.
     *
     * [gate] is safe to hold here: [runStream] is always its own coroutine and never enters this
     * function holding the mutex.
     */
    private suspend fun promoteWorkingRoute() = gate.withLock {
        val winner = rotation.currentEndpoint ?: return@withLock
        val updated = _connection.value ?: return@withLock
        if (updated.activeEndpoint?.url == winner.url) return@withLock
        val promoted = updated.promoting(winner)
        persistActiveConnectionLocked(promoted)
    }

    /**
     * Learn routes the computer enabled after this phone paired. The snapshot is authenticated
     * with the device token already in hand and carries no account or pairing credential, so an
     * already-paired phone can discover hosted HTTPS without another QR code.
     *
     * Failure is deliberately non-fatal: an older sidecar answers 404 and a transient refresh
     * error must not tear down a healthy event stream.
     *
     * The live route is not swapped underneath the stream either, and that is worth being exact
     * about: the replacement order takes effect **on the next launch and on the next route
     * change** — not on every reconnect. [runStream] re-reads `client` each lap but nothing here
     * rebuilds it, so a stream that simply ends and reopens comes back on the same authority it
     * was already using. That is deliberate. The live route is at the head of the walk precisely
     * because the advertised head just failed; re-preferring it after every clean reconnect would
     * pay that failure's timeout again and again, and would move a working session onto another
     * authority for no reason. A route change — a real failure that advances the walk — reads the
     * refreshed list, and a launch reads the persisted order, which is where the new policy lands.
     *
     * And it is the computer's order that lands there. This request is how the desktop restates
     * its transport policy, so nothing local may quietly outrank it; if it could, the refresh
     * would be decorative.
     */
    private fun refreshConnectionMetadata(source: CompanionClient) {
        if (source.connection.pairedWithServer) return
        val connectionId = _connection.value?.id ?: return
        val workingEndpoint = rotation.currentEndpoint ?: source.connection.activeEndpoint
        endpointRefreshJob?.cancel()
        endpointRefreshJob = scope.launch {
            // Best-effort from end to end, and this is a root coroutine: a store that cannot
            // write is as survivable here as a sidecar that answers 404, and neither has a
            // caller left to catch for it.
            try {
                val metadata = metadataFn(source)
                gate.withLock {
                    val current = _connection.value ?: return@withLock
                    // The stream that asked for this snapshot may already have been replaced by
                    // a sign-out, a manual address edit or a route advance. Applying it then
                    // would reorder a walk that no longer belongs to this client.
                    if (current.id != connectionId) return@withLock
                    if (client?.connection?.baseUrl != source.connection.baseUrl) return@withLock
                    val updated = current.reconciling(metadata)
                    persistActiveConnectionLocked(updated)
                    rotation = CandidateRotation(liveRoutes(updated, workingEndpoint))
                    token?.let { E2eTunnels.forConnection(updated, it, httpClient) }
                }
            } catch (cancellation: CancellationException) {
                throw cancellation
            } catch (error: Exception) {
                return@launch
            }
        }
    }

    /**
     * [winner] first, then the stored policy order — the walk a live session may take without
     * abandoning the route that is already carrying it.
     *
     * The head here is a transient cursor for one session, not a stored preference: what gets
     * written down is [Connection.orderedEndpoints], where the desktop's priority governs.
     */
    private fun liveRoutes(
        connection: Connection,
        winner: CompanionEndpoint?,
    ): List<CompanionEndpoint> {
        val routes = connection.orderedEndpoints
        return if (winner == null) routes else listOf(winner) + routes.filterNot { it.url == winner.url }
    }

    /**
     * Replace the stored address by hand, keeping the pairing and its token. A server pairing is
     * kept apart from a different server: that address is refused here, before anything is saved,
     * rather than found out later as a pairing the computer is said to have revoked.
     */
    suspend fun updateAddressAndAwait(text: String): AddressUpdate {
        val parsed = Connection.parse(text) ?: return AddressUpdate.Invalid
        val current = _connection.value ?: return AddressUpdate.Invalid
        val endpoint = parsed.activeEndpoint
            ?: CompanionEndpoint.direct(parsed.host, parsed.port, priority = 0)
            ?: return AddressUpdate.Invalid
        val updated = current.resettingRoutePolicy(endpoint)
        current.serverEnvironmentId?.let { expected ->
            val found = try {
                clientFactory(updated, null).environment().environmentId
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                expected
            }
            if (found != expected) return AddressUpdate.OtherServer
        }
        gate.withLock {
            persistActiveConnectionLocked(updated)
            rotation = CandidateRotation(liveRoutes(updated, endpoint))
            val activeToken = token
            if (activeToken != null) {
                client = clientFactory(updated, activeToken)
            }
            restartStreamLocked()
        }
        return AddressUpdate.Saved
    }

    // MARK: - Actions

    /** True only when the computer accepted the message; a retry of the same text to the same chat reuses its sendId. */
    suspend fun send(text: String, to: Chat): Boolean {
        val destination = when (to) {
            is Chat.BotChat -> MessageDestination.Bot(to.bot.id, to.threadId)
            is Chat.RoomChat -> MessageDestination.Room(to.room.id, to.threadId)
        }
        val key = AttachmentDraftKey(destination, text, emptyList())
        if (attachmentSendIds.size >= 20 && key !in attachmentSendIds) attachmentSendIds.clear()
        val sendId = attachmentSendIds.getOrPut(key) { UUID.randomUUID().toString() }
        var accepted = false
        perform {
            val receipt = it.send(text, destination, sendId)
            accepted = true
            attachmentSendIds.remove(key)
            record(receipt, text, to.threadId)
        }
        return accepted
    }

    /**
     * A send the harness held rather than ran has to stay on screen, or the
     * words simply vanish from the phone until the turn settles. [text] is
     * what the person typed; the harness echoes back only an id.
     */
    private fun record(receipt: SendReceipt, text: String, fallbackThreadId: String) {
        val queued = receipt as? SendReceipt.Queued ?: return
        val threadId = queued.threadId.ifEmpty { fallbackThreadId }
        _state.update { it.rememberQueued(QueuedSend(queued.queueId, text), threadId) }
    }

    /**
     * Take back a held message before its turn settles. The row goes only
     * once the harness confirms, so a failed cancel leaves the words on
     * screen still waiting — which is what is actually true.
     */
    /** True only when the computer confirmed cancellation, so an
     * edit never hands back words that already joined a turn. */
    suspend fun cancelQueued(send: QueuedSend, chat: Chat): Boolean {
        val activeClient = client ?: return false
        val destination = when (chat) {
            is Chat.BotChat -> MessageDestination.Bot(chat.bot.id, chat.threadId)
            is Chat.RoomChat -> MessageDestination.Room(chat.room.id, chat.threadId)
        }
        try {
            val cancelled = activeClient.cancelQueued(send.queueId, destination)
            if (client !== activeClient) return false
            _state.update { it.forgetQueued(send.queueId, chat.threadId) }
            return cancelled
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (client !== activeClient) return false
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            return false
        }
    }

    /**
     * Update Claude Code for the engine a failed turn ran on. The answer is
     * for the card that asked, not the app-wide error banner: it shows the
     * version on success and the harness's own words (already written for a
     * person — "stop the running turn first") on failure.
     */
    suspend fun updateClaude(instanceId: String): ClaudeUpdateResult {
        val activeClient = client ?: return ClaudeUpdateResult.Failed(offlineComputerMessage())
        return try {
            ClaudeUpdateResult.Updated(activeClient.updateClaude(instanceId))
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            ClaudeUpdateResult.Failed(readable(error) ?: uiLanguage().pick(en = "Claude Code could not be updated.", zh = "无法更新 Claude Code。"))
        }
    }

    /**
     * An ambiguous network failure may happen after the server accepted a
     * message. Reusing the id for the exact same retained draft makes Retry
     * idempotent instead of sending the attachment twice.
     */
    private data class AttachmentDraftKey(
        val destination: MessageDestination,
        val text: String,
        val attachmentIds: List<String>,
    )

    private val attachmentSendIds = LinkedHashMap<AttachmentDraftKey, String>()
    private val creationSendIds = HashMap<String, String>()

    /**
     * Send a composer draft with app-owned attachments — the port of
     * `Session.send(text:attachments:to:)`. The destination includes the exact
     * active thread at tap time, so neither a desktop task switch nor an upload
     * delay can move the message elsewhere. Callers only clear their draft when
     * this returns true.
     */
    suspend fun send(text: String, attachments: List<PendingMessageAttachment>, to: Chat): Boolean {
        val activeClient = client ?: run {
            _actionError.value = offlineComputerMessage()
            return false
        }
        val connectionId = _connection.value?.id
        _actionError.value = null
        return try {
            AttachmentPolicy.validate(attachments)
            if (text.isBlank() && attachments.isEmpty()) {
                _actionError.value = uiLanguage().pick(en = "Write a message or attach a file first.", zh = "请先写点内容或附加文件。")
                return false
            }
            if (attachments.any { it.kind == PendingMessageAttachment.Kind.IMAGE }) {
                val capable = try {
                    activeClient.imageCapableInstanceIds()
                } catch (error: APIError.Status) {
                    if (error.code != 404) throw error
                    _actionError.value = uiLanguage().pick(
                        en = "Update OpenMausBot on this computer before sending images.",
                        zh = "发送图片前，请先更新这台电脑上的 OpenMausBot。",
                    )
                    return false
                }
                if (!imageSupported(to, capable)) {
                    _actionError.value = imageCompatibilityMessage(to)
                    return false
                }
            }
            val destination = when (to) {
                is Chat.BotChat -> MessageDestination.Bot(to.bot.id, to.bot.threadId)
                is Chat.RoomChat -> MessageDestination.Room(to.room.id, to.room.threadId)
            }
            val key = AttachmentDraftKey(destination, text, attachments.map { it.id })
            if (attachmentSendIds.size >= 20 && key !in attachmentSendIds) attachmentSendIds.clear()
            val sendId = attachmentSendIds.getOrPut(key) { UUID.randomUUID().toString() }

            val uploaded = attachments.map { attachment ->
                currentCoroutineContext().ensureActive()
                val mime = AttachmentPolicy.normalizedMime(attachment.mime)
                when (attachment.kind) {
                    PendingMessageAttachment.Kind.IMAGE -> SharedAttachmentReference(
                        path = activeClient.uploadImage(attachment.data, mime, attachment.id),
                        kind = SharedAttachmentKind.IMAGE,
                        displayName = attachment.name,
                    )
                    PendingMessageAttachment.Kind.FILE -> {
                        val file = activeClient.uploadFile(attachment.data, attachment.name, mime, attachment.id)
                        SharedAttachmentReference(file.path, SharedAttachmentKind.FILE, file.name)
                    }
                }
            }
            val message = SharedMessageComposer.compose(
                instruction = text,
                text = emptyList(),
                urls = emptyList(),
                attachments = uploaded,
            )
            val receipt = activeClient.send(message, destination, sendId)
            record(receipt, message, to.threadId)
            attachmentSendIds.remove(key)
            _actionError.value = null
            true
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) {
                gate.withLock {
                    if (connectionId != null && _connection.value?.id == connectionId) {
                        _status.value = Status.Unauthorized
                    }
                }
            }
            _actionError.value = if (error.isNetworkFailure) {
                probeConnection()
                actionNetworkMessage()
            } else {
                error.message
            }
            false
        } catch (error: Throwable) {
            _actionError.value = readable(error)
            false
        }
    }

    private val APIError.isNetworkFailure: Boolean get() = this is APIError.Transport && cause is IOException

    private fun actionNetworkMessage(): String = uiLanguage().pick(
        en = "Couldn't reach your computer. Check the connection and try again.",
        zh = "连不上电脑，请检查连接后重试。",
    )

    private fun imageSupported(chat: Chat, capableInstances: Set<String>): Boolean = when (chat) {
        is Chat.BotChat -> chat.bot.modelSelection.instanceId in capableInstances
        is Chat.RoomChat -> chat.room.memberIds.isNotEmpty() && chat.room.memberIds.all { id ->
            val bot = _state.value.bot(id) ?: return@all false
            bot.modelSelection.instanceId in capableInstances
        }
    }

    private fun imageCompatibilityMessage(chat: Chat): String = when (chat) {
        is Chat.BotChat ->
            "${chat.bot.name}'s current model doesn't support images. Choose another model or remove the image."
        is Chat.RoomChat ->
            "Every bot that may answer in this channel must use a model that supports images."
    }

    /**
     * Download one desktop path through its originating transcript message.
     * Where the bytes are kept for viewing is the app's business (it owns a
     * cache directory); this only fetches and reports.
     */
    suspend fun downloadFile(
        threadId: String,
        messageId: String,
        path: String,
        cacheResult: Boolean = false,
        /** Only for a tap that says so: opens a linked file outside the chat's folder. */
        allowOutside: Boolean = false,
    ): Result<DownloadedFile> = download(threadId, messageId, path, cacheResult) {
        downloadFile(threadId, messageId, path, allowOutside)
    }

    /** [agent]'s session is part of the cache key: a cleared terminal starts new refs from zero. */
    suspend fun externalImage(agent: ExternalAgent, ref: String, subagent: String? = null): Result<DownloadedFile> =
        download("external:${agent.id}", "${agent.sessionId}:${subagent.orEmpty()}", ref, cacheResult = true) {
            externalImage(agent.id, ref, subagent)
        }

    suspend fun externalShot(agent: ExternalAgent, path: String): Result<DownloadedFile> =
        download("external:${agent.id}", "shot", path, cacheResult = true) { externalShot(agent.id, path) }

    /** One file of a folder being looked at; [visit] keeps a picture only while its page is open. */
    suspend fun folderFile(visit: String, cwd: String, path: String, machine: String?): Result<DownloadedFile> =
        download("folder:$visit", cwd, path, cacheResult = true) { fsRaw(path, cwd, machine) }

    private suspend fun download(
        owner: String,
        item: String,
        path: String,
        cacheResult: Boolean,
        load: suspend CompanionClient.() -> DownloadedFile,
    ): Result<DownloadedFile> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        val connectionId = _connection.value?.id
        return try {
            val id = connectionId ?: throw APIError.Transport(offlineComputerMessage())
            val download = attachmentDownloads.getOrLoad(
                AttachmentDownloadKey(id, owner, item, path),
                retainResult = cacheResult,
            ) {
                activeClient.load()
            }
            afterAttachmentDownload()
            currentCoroutineContext().ensureActive()
            // A computer switch invalidates the meaning of every local path.
            // The cache is cleared during the switch, but a transfer that won
            // the completion race must still never surface old-computer bytes.
            if (_connection.value?.id != id) throw APIError.Transport(offlineComputerMessage())
            Result.success(download)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) {
                gate.withLock {
                    if (connectionId != null && _connection.value?.id == connectionId) {
                        _status.value = Status.Unauthorized
                    }
                }
            }
            Result.failure(error)
        } catch (error: Throwable) {
            Result.failure(error)
        }
    }

    /**
     * Executes one idempotent share operation against the selected computer.
     * A network/gateway failure may advance only through [CandidateRotation],
     * which retains the HTTPS trust ratchet. Callers supply stable upload/send
     * ids, so replaying this lambda cannot create duplicate server objects.
     */
    suspend fun <T> withShareClient(connectionId: String, action: suspend (CompanionClient) -> T): T {
        val first = client ?: throw IllegalStateException("Connect to the selected computer before sharing.")
        if (_connection.value?.id != connectionId) {
            throw IllegalStateException("The selected computer changed. Choose the destination again.")
        }
        try {
            return action(first)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            val retry = gate.withLock {
                if (_connection.value?.id != connectionId) null else {
                    // Only the live computer's 401 may mark this session revoked.
                    if (error.isUnauthorized) _status.value = Status.Unauthorized
                    advanceRouteLocked(error)
                    client
                }
            }
            if (retry != null && retry !== first && _connection.value?.id == connectionId) {
                return action(retry)
            }
            throw error
        } catch (error: Throwable) {
            val retry = gate.withLock {
                if (_connection.value?.id != connectionId) null else {
                    advanceRouteLocked(error)
                    client
                }
            }
            if (retry != null && retry !== first && _connection.value?.id == connectionId) {
                return action(retry)
            }
            throw error
        }
    }

    /**
     * One share/upload against a saved computer without moving the live stream.
     *
     * The active pairing keeps its HTTPS ratchet via [withShareClient]. A share
     * aimed at another saved computer walks only that computer's credential-
     * approved routes and must not mark this session unauthorized: a 401 there
     * is about that pairing, not the one currently on screen.
     */
    suspend fun <T> withPairedShareClient(
        connectionId: String,
        action: suspend (CompanionClient) -> T,
    ): T {
        awaitRestored()
        if (_connection.value?.id == connectionId) {
            return withShareClient(connectionId, action)
        }
        val saved = registry.connection(connectionId)
            ?: throw APIError.Transport("This saved connection is no longer available on this phone. Remove it and pair again.")
        val pairedToken = when (val stored = tokenStore.read(connectionId)) {
            is TokenStore.ReadResult.Found -> stored.token
            is TokenStore.ReadResult.Unavailable -> throw APIError.Transport(
                if (stored.locked) {
                    "Unlock this phone, then try sharing again."
                } else {
                    stored.message
                },
            )
            TokenStore.ReadResult.Missing -> throw APIError.Transport(
                "This saved connection is no longer available on this phone. Remove it and pair again.",
            )
        }
        val endpoints = saved.automaticEndpoints
        if (endpoints.isEmpty()) {
            throw APIError.Transport(
                "Couldn't reach ${saved.name}. Keep OpenMausBot open and Phone access on, then try again.",
            )
        }
        var lastError: Throwable? = null
        for (endpoint in endpoints) {
            val candidate = clientFactory(saved.dialing(endpoint), pairedToken)
            try {
                return action(candidate)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Throwable) {
                lastError = error
                if (!canRetryShareOnAnotherRoute(error)) throw error
            }
        }
        throw lastError ?: APIError.Transport(
            "Couldn't reach ${saved.name}. Keep OpenMausBot open and Phone access on, then try again.",
        )
    }

    private fun canRetryShareOnAnotherRoute(error: Throwable): Boolean {
        val api = generateSequence(error) { it.cause }.filterIsInstance<APIError>().firstOrNull()
        return if (api != null) {
            ConnectionAdvice.shouldRetryPairingOnAnotherRoute(api)
        } else {
            ConnectionAdvice.shouldTryAnotherHost(error)
        }
    }

    suspend fun submitWidgetAction(
        botId: String,
        threadId: String,
        messageId: String,
        ref: String,
        rev: Int,
        values: Map<String, JsonElement> = emptyMap(),
        other: Map<String, String> = emptyMap(),
    ): Result<Unit> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        val sendId = UUID.randomUUID().toString()
        val request = WidgetActionRequest(
            messageId = messageId,
            ref = ref,
            rev = rev,
            values = values.takeIf { it.isNotEmpty() },
            other = other.takeIf { it.isNotEmpty() },
        )
        return try {
            activeClient.sendWidgetAction(botId, threadId, sendId, request)
            Result.success(Unit)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            Result.failure(error)
        } catch (error: Throwable) {
            _actionError.value = readable(error)
            Result.failure(error)
        }
    }

    suspend fun saveSecretCard(
        botId: String,
        threadId: String,
        messageId: String,
        value: String,
        address: String? = null,
    ): Result<Unit> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        return try {
            activeClient.saveSecretCard(botId, threadId, messageId, value, address)
            Result.success(Unit)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            Result.failure(error)
        } catch (error: Throwable) {
            _actionError.value = readable(error)
            Result.failure(error)
        }
    }

    suspend fun dismissSecretCard(
        botId: String,
        threadId: String,
        messageId: String,
    ): Result<Unit> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        return try {
            activeClient.dismissSecretCard(botId, threadId, messageId)
            Result.success(Unit)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            Result.failure(error)
        } catch (error: Throwable) {
            _actionError.value = readable(error)
            Result.failure(error)
        }
    }

    suspend fun settleSignInCard(botId: String, threadId: String, messageId: String, done: Boolean): Result<Unit> =
        cardRequest { it.settleSignInCard(botId, threadId, messageId, done) }

    suspend fun connectorCardAction(botId: String, threadId: String, messageId: String, action: String): Result<Unit> =
        cardRequest { it.connectorCardAction(botId, threadId, messageId, action) }

    private suspend fun cardRequest(request: suspend (CompanionClient) -> Unit): Result<Unit> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        return try {
            request(activeClient)
            Result.success(Unit)
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            Result.failure(error)
        } catch (error: Throwable) {
            _actionError.value = readable(error)
            Result.failure(error)
        }
    }

    suspend fun answer(
        chat: Chat,
        card: OptionCard,
        option: CardChoice,
        rememberingPermission: Boolean = card.shouldRememberPermission(option),
        messageId: String? = null,
    ) {
        val choice = option.label
        val behavior = option.action.behavior ?: return
        if (!card.isPending || option !in card.choices) return
        val requestId = card.requestId
        if (requestId == null) {
            val activeClient = client ?: return
            val resolvedMessageId = messageId
                ?: _state.value.transcript(chat.threadId).lastOrNull { it.card == card }?.id
            // The card settles only once the computer has the answer; a failed send leaves it to try again.
            if (!send(choice, chat)) return
            if (resolvedMessageId != null) {
                val targetMessage = _state.value.transcript(chat.threadId)
                    .firstOrNull { it.id == resolvedMessageId }
                if (targetMessage?.card != null) {
                    val settledCard = targetMessage.card.copy(
                        answered = choice,
                        answeredText = choice,
                        dismissed = true,
                    )
                    _state.update {
                        it.apply(Frame.MessagePatch(chat.threadId, targetMessage.copy(card = settledCard)))
                    }
                }
                if (chat is Chat.BotChat) {
                    try {
                        activeClient.patchCard(
                            botId = chat.bot.id,
                            messageId = resolvedMessageId,
                            threadId = chat.threadId,
                            answered = choice,
                            dismissed = true,
                        )
                    } catch (error: CancellationException) {
                        throw error
                    } catch (_: Throwable) {
                        // Best-effort: older servers may not expose PATCH /cards/{id}.
                    }
                }
            }
            return
        }
        if (rememberingPermission && behavior == "allow" && chat is Chat.BotChat) {
            alwaysAllow(chat.bot, card)
        }
        perform {
            it.respond(
                threadId = chat.threadId,
                requestId = requestId,
                behavior = behavior,
                message = choice.takeIf { option.action == CardAction.ANSWER },
                reviewedSha256 = card.skillRequest?.reviewedSha256.takeIf { behavior == "allow" },
            )
        }
    }

    suspend fun answer(threadId: String, requestId: String, choice: String, isPermission: Boolean): Boolean {
        val behavior = OptionCard.responseBehavior(choice, isPermission) ?: return false
        return perform {
            it.respond(threadId, requestId, behavior, message = choice.takeIf { behavior == "answer" })
        }
    }

    suspend fun alwaysAllow(bot: Bot, card: OptionCard) {
        val key = card.standingGrantKey ?: return
        perform { it.alwaysAllow(bot.id, key, bot.threadId) }
    }

    suspend fun createBot(): Bot? {
        val activeClient = client ?: return null
        return try {
            val bot = activeClient.createBot()
            _state.update { it.apply(Frame.Bot(bot)) }
            bot
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun createRoom(name: String?, memberIds: List<String>): Room? {
        val activeClient = client ?: return null
        return try {
            val room = activeClient.createRoom(name, memberIds)
            _state.update { it.apply(Frame.Room(room)) }
            room
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun deleteRoom(room: Room): Boolean {
        val activeClient = client ?: return false
        return try {
            activeClient.deleteRoom(room.id)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.RoomDeleted(room.id)) }
            true
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            false
        }
    }

    /**
     * Create or extend a derived sidebar section in one server transaction.
     * The desktop has no standalone section resource yet, so we merge the
     * returned bot snapshots and let SSE reconcile later desktop-side changes.
     */
    suspend fun assignSection(name: String, botIds: List<String>): List<Bot>? {
        val activeClient = client ?: return null
        return try {
            activeClient.assignSection(name, botIds).also { updatedBots ->
                _state.update { state ->
                    updatedBots.fold(state) { current, bot -> current.apply(Frame.Bot(bot)) }
                }
            }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun interrupt(bot: Bot) {
        perform { it.interrupt(bot.id, bot.threadId, _state.value.liveTurns[bot.threadId]) }
    }

    suspend fun interruptRoom(room: Room) {
        perform { it.interruptRoom(room.id, room.threadId, _state.value.liveTurns[room.threadId]) }
    }

    suspend fun cloudDesktop(forBot: Bot): URI {
        val activeClient = client ?: throw APIError.Transport(offlineComputerMessage())
        val connectionId = _connection.value?.id
        return try {
            activeClient.cloudDesktop(forBot.id).url
        } catch (error: APIError) {
            if (error.isUnauthorized) {
                gate.withLock {
                    // Only the live computer's 401 may mark this session revoked.
                    if (connectionId != null && _connection.value?.id == connectionId) {
                        _status.value = Status.Unauthorized
                    }
                }
            }
            throw error
        }
    }

    suspend fun markRead(chat: Chat) {
        perform(quietly = true) {
            when (chat) {
                is Chat.BotChat -> it.markBotRead(chat.bot.id, chat.threadId)
                is Chat.RoomChat -> it.markRoomRead(chat.room.id, chat.threadId)
            }
        }
    }

    /** A card's "Mark as Read": its unread dot is the bot's whole fleet of threads, not only the one the desktop has selected. */
    suspend fun markBotRead(bot: Bot) {
        val unreadThreads = bot.visibleTasks.filter { it.unread == true }.map { it.threadId }
        perform(quietly = true) { client ->
            unreadThreads.ifEmpty { listOf(bot.threadId) }.forEach { client.markBotRead(bot.id, it) }
        }
    }

    suspend fun sawChat(threadId: String, typing: Boolean) {
        perform(quietly = true) { it.presence(threadId, typing) }
    }

    suspend fun loadThread(threadId: String) {
        openThreadId = threadId
        val outcome = loadThreadPage(threadId) ?: return
        outcome.exceptionOrNull()?.let { _actionError.value = readable(it) }
    }

    fun leaveThread(threadId: String) {
        if (openThreadId == threadId) openThreadId = null
    }

    /** Opening a chat loads on its own; a failure is the screen's retry state, not a dialog over a chat the phone can still show. */
    suspend fun loadThreadIfNeeded(threadId: String) {
        openThreadId = threadId
        loadFirstPage(threadId)
    }

    private suspend fun loadFirstPage(threadId: String, source: CompanionClient? = null, expectedConnectionId: String? = null) {
        firstPageLoads.getOrPut(threadId) { Mutex() }.withLock {
            if (!_state.value.hasLoadedPage(threadId)) loadThreadPage(threadId, source, expectedConnectionId)
        }
    }

    private suspend fun switchRoomThread(activeClient: CompanionClient, roomId: String, threadId: String): Room {
        val initial = _state.value
        val switched = activeClient.switchRoomTask(roomId, threadId)
        currentCoroutineContext().ensureActive()
        if (client !== activeClient) throw CancellationException("The active computer changed.")
        _state.update { state ->
            val page = ThreadPage(switched.messages.orEmpty(), switched.hasMore)
            state.apply(Frame.Room(switched.copy(messages = null)))
                .merge(state.resolvePage(threadId, page, initial), threadId)
        }
        return switched
    }

    private fun CompanionState.resolvePage(threadId: String, page: ThreadPage, initial: CompanionState): ThreadPage {
        val original = initial.transcript(threadId)
        val current = transcript(threadId)
        val rows = if (original === current) page.messages else {
            val prior = original.associateBy(Message::id)
            val live = current.associateBy(Message::id)
            page.messages.map { row -> live[row.id]?.takeIf { it != prior[row.id] } ?: row }
        }
        return page.copy(
            messages = rows,
            activeLeafId = page.activeLeafId.takeIf { effectiveLeafId(threadId) == initial.effectiveLeafId(threadId) },
        )
    }

    suspend fun loadOlder(
        threadId: String,
        reportError: Boolean = true,
        maxPages: Int = 6,
        through: String? = null,
    ): Result<Int> {
        val activeClient = client ?: return Result.failure(APIError.Transport(offlineComputerMessage()))
        val connectionId = _connection.value?.id
        var addedCount = 0
        val requested = mutableSetOf<String>()
        return try {
            while (requested.size < maxPages) {
                val initial = _state.value
                val boundary = initial.history[threadId] ?: break
                val before = boundary.before ?: break
                if (!boundary.hasMore || !requested.add(before)) break
                val page = activeClient.messages(threadId, before = before, limit = 100, through = through)
                currentCoroutineContext().ensureActive()
                if (client !== activeClient || _connection.value?.id != connectionId) break
                if (page.messages.firstOrNull()?.id in requested) break
                val updated = _state.updateAndGet { state ->
                    if (state.history[threadId] != boundary) state
                    else state.prepend(state.resolvePage(threadId, page, initial), threadId)
                }
                val fresh = page.messages.mapTo(mutableSetOf(), Message::id)
                initial.transcript(threadId).forEach { fresh.remove(it.id) }
                addedCount += fresh.size
                val reached = updated.visibleTranscript(threadId).any {
                    if (through != null) it.id == through else it.id in fresh && !isActivityReceipt(it)
                }
                if (page.messages.isEmpty() || page.hasMore != true || reached) break
            }
            Result.success(addedCount)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            if (reportError) _actionError.value = readable(error)
            Result.failure(error)
        }
    }

    suspend fun image(threadId: String, messageId: String): ByteArray? =
        try {
            client?.image(threadId, messageId)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Throwable) {
            null
        }

    suspend fun search(query: String): List<SearchHit> {
        val trimmed = query.trim()
        if (trimmed.length < 2) return emptyList()
        val activeClient = client ?: return emptyList()
        return try {
            activeClient.search(trimmed)
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            emptyList()
        }
    }

    suspend fun open(hit: SearchHit): Chat? {
        val activeClient = client ?: return null
        return try {
            val botId = hit.botId
            if (botId != null) {
                if (_state.value.bot(botId)?.forTask(hit.threadId) == null && !refreshNavigationState(activeClient)) return null
                val bot = _state.value.bot(botId)?.forTask(hit.threadId)
                    ?: throw APIError.Status(404, THREAD_GONE_MESSAGE)
                if (!hit.onActivePath) {
                    val leaf = activeClient.setActiveBranch(bot.id, hit.messageId, hit.threadId)
                    _state.update { it.apply(Frame.Thread(hit.threadId, leaf)) }
                }
                val initial = _state.value
                val page = activeClient.messagesAround(hit.threadId, hit.messageId)
                _state.update { it.mergeRows(it.resolvePage(hit.threadId, page, initial), hit.threadId) }
                bridgeToTail(hit.threadId, hit.messageId)
                _focusedMessageId.value = hit.messageId
                return _state.value.chat(ChatTarget.Bot(bot.id, hit.threadId))
            }
            val groupId = hit.groupId
            if (groupId != null) {
                var room = _state.value.rooms.firstOrNull { it.id == groupId } ?: return null
                if (room.threadId != hit.threadId) {
                    room = switchRoomThread(activeClient, room.id, hit.threadId)
                }
                val initial = _state.value
                val page = activeClient.messagesAround(hit.threadId, hit.messageId)
                _state.update { it.mergeRows(it.resolvePage(hit.threadId, page, initial), hit.threadId) }
                _focusedMessageId.value = hit.messageId
                return _state.value.chat(ChatTarget.Room(groupId, hit.threadId))
            }
            null
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    /** The window around a hit is disjoint from the loaded newest page; the hit only shows once older pages join the two. */
    private suspend fun bridgeToTail(threadId: String, messageId: String) {
        if (!_state.value.hasLoadedPage(threadId)) loadThread(threadId)
        if (_state.value.visibleTranscript(threadId).none { it.id == messageId }) {
            loadOlder(threadId, reportError = false, maxPages = 20, through = messageId)
        }
    }

    suspend fun openNotification(target: NotificationTarget.Thread): Chat? {
        awaitRestored()
        return notificationGate.withLock {
            val activeClient = client
            if (activeClient == null) {
                _actionError.value = uiLanguage().pick(
                    en = "Pair this phone with your computer to open that task.",
                    zh = "请先把这部手机与电脑配对，再打开那个任务。",
                )
                return@withLock null
            }

            try {
                _state.value.roomOwningTask(target.threadId)?.let { room ->
                    return@withLock openRoomNotification(activeClient, room, target.threadId)
                }

                if (_state.value.bot(target.botId)?.forTask(target.threadId) == null) {
                    if (!refreshNavigationState(activeClient)) return@withLock null
                    _state.value.roomOwningTask(target.threadId)?.let { room ->
                        return@withLock openRoomNotification(activeClient, room, target.threadId)
                    }
                }

                val selected = _state.value.bot(target.botId)
                    ?: throw APIError.Status(404, "That agent no longer exists.")
                Chat.BotChat(selected.forTask(target.threadId)
                    ?: throw APIError.Status(404, THREAD_GONE_MESSAGE))
            } catch (error: Throwable) {
                if (error is kotlinx.coroutines.CancellationException) throw error
                if (client !== activeClient) return@withLock null
                _actionError.value = readable(error)
                null
            }
        }
    }

    /** Refresh only navigation metadata; keep already loaded scrollback and live tails. */
    private suspend fun refreshNavigationState(activeClient: CompanionClient): Boolean {
        val before = _state.value
        val fleet = hydrateFn(activeClient, 50)
        currentCoroutineContext().ensureActive()
        return gate.withLock {
            if (client !== activeClient) return@withLock false
            // A bot or room a live frame changed while this request ran keeps the
            // frame's newer version; every other entry takes the snapshot.
            _state.update { current ->
                current.copy(
                    bots = reconcileRoster(before.bots, current.bots, fleet.bots, Bot::id),
                    rooms = reconcileRoster(before.rooms, current.rooms, fleet.groups, Room::id),
                )
            }
            notificationSink.setBadge(_state.value.unreadCount)
            true
        }
    }

    private fun <T> reconcileRoster(before: List<T>, current: List<T>, fetched: List<T>, id: (T) -> String): List<T> {
        val earlier = before.associateBy(id)
        val live = current.associateBy(id)
        val merged = fetched.map { entry -> live[id(entry)]?.takeIf { it != earlier[id(entry)] } ?: entry }
        val ids = merged.mapTo(mutableSetOf(), id)
        return merged + current.filter { id(it) !in earlier && id(it) !in ids }
    }

    /** A room notification can name any channel task, not just the active one. */
    private suspend fun openRoomNotification(
        activeClient: CompanionClient,
        room: Room,
        threadId: String,
    ): Chat.RoomChat {
        if (room.threadId == threadId) return Chat.RoomChat(room)
        val switched = switchRoomThread(activeClient, room.id, threadId)
        return Chat.RoomChat(_state.value.rooms.firstOrNull { it.id == room.id } ?: switched)
    }

    fun consumeFocus(messageId: String) {
        if (_focusedMessageId.value == messageId) _focusedMessageId.value = null
    }

    /**
     * A tapped "Opened thread #Title on Scout" chip. Lands on that thread by
     * the route a thread row uses, which only changes what this phone is
     * looking at — a bot mid-turn keeps working where it was. A thread the
     * computer no longer has reports that it is gone, keeping the current
     * conversation in place.
     *
     * @return the bot pinned to the exact thread; null when it is gone,
     *   opening fails, or the connection changes.
     */
    suspend fun openThread(ref: ThreadRef): Bot? {
        currentCoroutineContext().ensureActive()
        val activeClient = client
        if (activeClient == null) {
            _actionError.value = uiLanguage().pick(
                en = "Pair this phone with your computer to open that thread.",
                zh = "请先把这部手机与电脑配对，再打开那个对话。",
            )
            return null
        }
        _actionError.value = null
        return try {
            if (_state.value.bot(ref.botId)?.forTask(ref.threadId) == null) {
                if (!refreshNavigationState(activeClient)) return null
            }
            val selected = _state.value.bot(ref.botId)
                ?: throw APIError.Status(404, "That agent no longer exists.")
            selected.forTask(ref.threadId) ?: throw APIError.Status(404, THREAD_GONE_MESSAGE)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            currentCoroutineContext().ensureActive()
            if (client !== activeClient) return null
            _actionError.value = readable(error)
            null
        }
    }

    /**
     * The one policy behind every task mutation below: offline yields
     * [offline], cancellation is not an error and propagates, and anything
     * else is reported as the action error and also yields [offline]. Each
     * method differs only in its endpoint and the frame that commits its
     * result, so no Bot-versus-Room copy can drift again. Internal rather
     * than private only so SessionTaskCrudTest can pin the cancellation
     * contract directly.
     */
    internal suspend fun <T> mutateTask(offline: T, mutation: suspend (CompanionClient) -> T): T {
        val activeClient = client ?: return offline
        return try {
            mutation(activeClient)
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            // Cancellation that lands while the failure is being reported
            // still wins: a cancelled caller throws instead of observing the
            // offline value.
            currentCoroutineContext().ensureActive()
            offline
        }
    }

    /** One id per creation intent: a retry after a lost reply names the task the first try made, and success retires it. */
    private suspend fun <T : Any> creating(key: String, create: suspend (CompanionClient, String) -> T): T? =
        mutateTask(null) { client ->
            val sendId = creationSendIds.getOrPut(key) { UUID.randomUUID().toString() }
            create(client, sendId).also { creationSendIds.remove(key) }
        }

    suspend fun createTask(forBot: Bot, title: String?): Bot? = creating("bot:${forBot.id}:$title") { client, sendId ->
        client.createTask(forBot.id, title, sendId).also { updated ->
            _state.update { it.apply(Frame.Bot(updated)) }
        }
    }

    suspend fun switchTask(task: BotTask, forBot: Bot): Bot? {
        if (task.threadId == forBot.threadId) return forBot
        return mutateTask(null) { client ->
            client.switchTask(forBot.id, task.threadId).also { updated ->
                _state.update { it.apply(Frame.Bot(updated)) }
            }
        }
    }

    suspend fun renameTask(task: BotTask, forBot: Bot, title: String): Boolean = mutateTask(false) { client ->
        val updated = client.renameTask(forBot.id, task.threadId, title)
        _state.update { it.apply(Frame.Bot(updated.withoutPage())) }
        true
    }

    suspend fun pinTask(task: BotTask, chat: Chat, pinned: Boolean): Boolean = mutateTask(false) { client ->
        when (chat) {
            is Chat.BotChat -> {
                val updated = client.setTaskPinned(chat.bot.id, task.threadId, pinned)
                _state.update { it.apply(Frame.Bot(updated.withoutPage())) }
            }
            is Chat.RoomChat -> {
                client.setRoomTaskPinned(chat.room.id, task.threadId, pinned)
                hydrate(silent = true, source = client)
            }
        }
        true
    }

    /** A task setting does not change which messages the phone shows, though the desktop attaches the selected thread's newest page to its reply. */
    private fun Bot.withoutPage(): Bot = copy(messages = null, hasMore = null, activeLeafId = null)

    suspend fun archiveTask(task: BotTask, forBot: Bot, archivedAt: Double?): Boolean = mutateTask(false) { client ->
        val updated = client.setTaskArchived(forBot.id, task.threadId, archivedAt)
        _state.update { it.apply(Frame.Bot(updated.withoutPage())) }
        true
    }

    suspend fun deleteTask(task: BotTask, forBot: Bot): Bot? = mutateTask(null) { client ->
        client.deleteTask(forBot.id, task.threadId).also { updated ->
            _state.update { it.apply(Frame.Bot(updated)) }
        }
    }

    suspend fun snoozeTask(task: BotTask, forBot: Bot, snoozedUntil: Long?): Boolean = mutateTask(false) { client ->
        val updated = client.snoozeTask(forBot.id, task.threadId, snoozedUntil)
        _state.update { it.apply(Frame.Bot(updated.withoutPage())) }
        true
    }

    suspend fun createTask(forRoom: Room, title: String?): Room? = creating("room:${forRoom.id}:$title") { client, sendId ->
        client.createRoomTask(forRoom.id, title, sendId).also { updated ->
            _state.update { it.apply(Frame.Room(updated)) }
        }
    }

    suspend fun switchTask(task: BotTask, forRoom: Room): Room? {
        if (task.threadId == forRoom.threadId) return forRoom
        return mutateTask(null) { client ->
            switchRoomThread(client, forRoom.id, task.threadId)
        }
    }

    suspend fun renameTask(task: BotTask, forRoom: Room, title: String): Boolean = mutateTask(false) { client ->
        client.renameRoomTask(forRoom.id, task.threadId, title)
        hydrate(silent = true, source = client)
        true
    }

    suspend fun deleteTask(task: BotTask, forRoom: Room): Room? = mutateTask(null) { client ->
        client.deleteRoomTask(forRoom.id, task.threadId).also { updated ->
            _state.update { it.apply(Frame.Room(updated)) }
        }
    }

    suspend fun fetchRoomThreadsSummary(groupId: String, archived: Boolean = false): List<RoomThreadSummary>? {
        val activeClient = client ?: return null
        return try {
            val response = activeClient.roomThreadsSummary(groupId, archived)
            currentCoroutineContext().ensureActive()
            response.threads
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            null
        }
    }

    suspend fun updateProfile(patch: BotProfilePatch, forBot: Bot): Bot? {
        val activeClient = client ?: return null
        return try {
            val updated = activeClient.updateProfile(forBot.id, patch)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(updated)) }
            updated
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun setBotPinned(forBot: Bot, pinned: Boolean): Bot? = patchBotFields(
        forBot,
        kotlinx.serialization.json.buildJsonObject { put("pinned", kotlinx.serialization.json.JsonPrimitive(pinned)) },
    )

    suspend fun setBotUnread(forBot: Bot, unread: Boolean): Bot? = patchBotFields(
        forBot,
        kotlinx.serialization.json.buildJsonObject { put("unread", kotlinx.serialization.json.JsonPrimitive(unread)) },
    )

    suspend fun setBotHidden(forBot: Bot, hidden: Boolean): Bot? = patchBotFields(
        forBot,
        kotlinx.serialization.json.buildJsonObject { put("hidden", kotlinx.serialization.json.JsonPrimitive(hidden)) },
    )

    private suspend fun patchBotFields(forBot: Bot, body: kotlinx.serialization.json.JsonObject): Bot? {
        val activeClient = client ?: return null
        return try {
            val updated = activeClient.patchBot(forBot.id, body)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(updated)) }
            updated
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun deleteBot(forBot: Bot): Boolean {
        val activeClient = client ?: return false
        return try {
            activeClient.deleteBot(forBot.id)
            currentCoroutineContext().ensureActive()
            _state.update { it.copy(bots = it.bots.filterNot { b -> b.id == forBot.id }) }
            true
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            false
        }
    }

    suspend fun patchBot(botId: String, body: kotlinx.serialization.json.JsonObject): Bot? {
        val activeClient = client ?: return null
        return try {
            val updated = activeClient.patchBot(botId, body)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(updated)) }
            updated
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun duplicateBot(source: Bot): Bot? {
        val activeClient = client ?: return null
        return try {
            val created = activeClient.createBot()
            val body = kotlinx.serialization.json.buildJsonObject {
                put("name", kotlinx.serialization.json.JsonPrimitive("${source.name} (Copy)"))
                put("title", kotlinx.serialization.json.JsonPrimitive(source.title))
                put("description", kotlinx.serialization.json.JsonPrimitive(source.description))
                put("color", kotlinx.serialization.json.JsonPrimitive(source.color))
                source.mascotBody?.let { put("mascotBody", kotlinx.serialization.json.JsonPrimitive(it)) }
                source.mascotMaterial?.let { put("mascotMaterial", kotlinx.serialization.json.JsonPrimitive(it)) }
                source.mascotBodyColor?.let { put("mascotBodyColor", kotlinx.serialization.json.JsonPrimitive(it)) }
                source.mascotFaceColor?.let { put("mascotFaceColor", kotlinx.serialization.json.JsonPrimitive(it)) }
            }
            val patched = activeClient.patchBot(created.id, body)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(patched)) }
            patched
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    /** False when the computer could not be asked; [inbox] keeps what it had. */
    suspend fun refreshInbox(): Boolean = withExternalAgents { inbox() }.onSuccess { _inbox.value = it }.isSuccess

    suspend fun markInboxDone(id: String) {
        runCatchingApi { it.markInboxDone(id) }?.let { _inbox.value = it }
    }

    suspend fun markAllInboxRead() {
        runCatchingApi { it.markAllInboxRead() }?.let { _inbox.value = it }
    }

    /** A failed read keeps what was shown. One at a time, so an older answer never replaces a newer one. */
    suspend fun refreshCards() = cardsGate.withLock {
        withExternalAgents { cards() }.onSuccess { _cards.value = it }
        Unit
    }

    /** One press on a card, by [CompanionClient.changeCard]; false, with the reason in [actionError], when it did not take. */
    suspend fun pressCard(id: String, action: String): Boolean = cardsGate.withLock {
        runCatchingApi { it.changeCard(id, action) }?.also { _cards.value = it } != null
    }

    suspend fun answerReminder(reminder: ReminderRef, snoozeMinutes: Int?): Result<Unit> {
        awaitRestored()
        return withExternalAgents { answerReminder(reminder, snoozeMinutes) }
    }

    suspend fun fetchQuickActions(botId: String): QuickActionsResponse? =
        runCatchingApi(suppressNotFound = true) { it.quickActions(botId) }

    suspend fun compact(bot: Bot): Boolean =
        runCatchingApi { it.compact(bot.id, bot.threadId); true } ?: false

    suspend fun steerQueued(send: QueuedSend, chat: Chat): Boolean {
        val activeClient = client ?: return false
        val destination = when (chat) {
            is Chat.BotChat -> MessageDestination.Bot(chat.bot.id, chat.threadId)
            is Chat.RoomChat -> MessageDestination.Room(chat.room.id, chat.threadId)
        }
        return try {
            val response = activeClient.steerQueued(send.queueId, destination)
            if (client !== activeClient) return false
            if (response.steered) {
                val acknowledged = response.queueIds.ifEmpty { listOf(send.queueId) }.toSet()
                _state.update { state ->
                    acknowledged.fold(state) { current, id -> current.forgetQueued(id, chat.threadId) }
                }
            }
            response.steered
        } catch (error: CancellationException) {
            throw error
        } catch (error: APIError) {
            if (client !== activeClient) return false
            if (error.isUnauthorized) _status.value = Status.Unauthorized
            _actionError.value = readable(error)
            false
        }
    }

    suspend fun fetchLimitResets(refresh: Boolean = false): EngineLimitsReport? =
        runCatchingApi(suppressNotFound = true) { it.limitResets(refresh) }

    suspend fun continueAfterLimitReset(bot: Bot): Boolean =
        runCatchingApi { it.continueAfterLimitReset(bot.id, bot.threadId); true } ?: false

    suspend fun fetchToolOutput(threadId: String, messageId: String): String? =
        runCatchingApi(suppressNotFound = true) { it.toolOutput(threadId, messageId) }

    suspend fun fetchPaused(): PausedState? = runCatchingApi(suppressNotFound = true) { it.paused() }

    suspend fun setEveryBotPaused(paused: Boolean): PausedState? = runCatchingApi { it.setEveryBotPaused(paused) }

    suspend fun fetchPlanUsage(): PlanUsageReport? = runCatchingApi { it.planUsage() }

    suspend fun fetchUsageInsights(from: String, to: String, timeZone: String): UsageInsights? =
        runCatchingApi { it.usageInsights(from, to, timeZone) }

    suspend fun cancelRoutineRun(run: RoutineRun): RoutineRun? = runCatchingApi { it.cancelRoutineRun(run.id) }

    suspend fun markRoutineRunSeen(run: RoutineRun): RoutineRun? =
        runCatchingApi(suppressNotFound = true) { it.markRoutineRunSeen(run.id) }

    suspend fun fetchBotSkills(botId: String): BotSkillsResponse? = runCatchingApi { it.botSkills(botId) }
    suspend fun deleteBotSkill(botId: String, name: String): Boolean =
        runCatchingApi { it.deleteBotSkill(botId, name); true } ?: false

    suspend fun fetchBotMemoryFile(botId: String, path: String = "MEMORY.md"): BotMemoryFileResponse? =
        runCatchingApi(suppressNotFound = true) { it.botMemoryFile(botId, path) }

    suspend fun saveBotMemoryFile(botId: String, path: String, content: String): Boolean =
        runCatchingApi { it.saveBotMemoryFile(botId, path, content); true } ?: false

    suspend fun fetchBotThreadMemory(botId: String, threadId: String): BotMemoryFileResponse? =
        runCatchingApi(suppressNotFound = true) { it.botThreadMemory(botId, threadId) }

    suspend fun saveBotThreadMemory(botId: String, threadId: String, content: String): Boolean =
        runCatchingApi { it.saveBotThreadMemory(botId, threadId, content); true } ?: false

    suspend fun fetchBotMemoryMine(botId: String): BotMemoryMineResponse? =
        runCatchingApi(suppressNotFound = true) { it.botMemoryMine(botId) }

    suspend fun fetchBotActivity(botId: String, limit: Int = 300): BotActivityResponse? =
        runCatchingApi { it.botActivity(botId, limit) }

    suspend fun fetchBotLibrary(botId: String): BotLibraryResponse? =
        runCatchingApi(suppressNotFound = true) { it.botLibrary(botId) }

    suspend fun fetchBrowserSites(botId: String): BrowserSitesResponse? =
        runCatchingApi { it.browserSites(botId) }

    suspend fun startFresh(botId: String, threadId: String? = null): Boolean =
        runCatchingApi { it.startFresh(botId, threadId); true } ?: false

    suspend fun shareTask(botId: String, threadId: String): ShareTaskResponse? =
        runCatchingApi { it.shareTask(botId, threadId) }

    private suspend inline fun <T> runCatchingApi(
        suppressNotFound: Boolean = false,
        crossinline block: suspend (CompanionClient) -> T,
    ): T? {
        val activeClient = client ?: return null
        return try {
            block(activeClient)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            val msg = error.message.orEmpty()
            val isNotFound = msg.contains("no route:", ignoreCase = true) || msg.contains("404")
            if (!(suppressNotFound && isNotFound)) {
                _actionError.value = readable(error)
            }
            null
        }
    }

    /**
     * The model catalog lives on the paired computer because availability
     * depends on which engines are installed and signed in there.
     */
    suspend fun modelInstances(): List<Instance> {
        val activeClient = client ?: return emptyList()
        return try {
            activeClient.instances()
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            emptyList()
        }
    }

    suspend fun updateModel(selection: ModelSelection, forBot: Bot): Bot? {
        val activeClient = client ?: return null
        return try {
            val updated = activeClient.updateModel(forBot.id, selection, forBot.threadId)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(updated)) }
            updated.forTask(forBot.threadId)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun uploadAvatar(
        data: ByteArray,
        mime: String,
        forBot: Bot,
        crop: AvatarCrop,
    ): Bot? {
        val activeClient = client ?: return null
        return try {
            val avatarUrl = activeClient.uploadAvatar(data, mime)
            currentCoroutineContext().ensureActive()
            val current = _state.value.bot(forBot.id) ?: forBot
            updateProfile(
                BotProfilePatch(
                    avatarUrl = BotProfilePatch.AvatarURL.Set(avatarUrl),
                    avatarCrop = crop,
                ),
                current,
            )
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun generateAvatar(prompt: String, forBot: Bot): Bot? {
        val activeClient = client ?: return null
        return try {
            val updated = activeClient.generateAvatar(forBot.id, prompt)
            currentCoroutineContext().ensureActive()
            _state.update { it.apply(Frame.Bot(updated)) }
            updated
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun avatarData(forBot: Bot): ByteArray? {
        val path = forBot.avatarUrl ?: return null
        return try {
            client?.avatar(path)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            null
        }
    }

    suspend fun voiceOptions(): List<Voice> {
        val activeClient = client ?: return emptyList()
        return try {
            activeClient.voices()
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            emptyList()
        }
    }

    suspend fun previewVoice(voiceId: String, forBot: Bot): ByteArray? {
        val activeClient = client ?: return null
        return try {
            activeClient.previewVoice("Hello, I'm ${forBot.name}.", voiceId)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    /**
     * A reply as utterances the computer can voice, or `ready = false` when it
     * has no voice set up — so a call can say so rather than fall silent.
     * Throws: a call reads the failure itself instead of an action banner.
     */
    suspend fun prepareSpeech(text: String, voiceId: String?): PreparedSpeech {
        val activeClient = client ?: throw APIError.Transport(offlineComputerMessage())
        return activeClient.prepareSpeech(text, voiceId)
    }

    suspend fun speak(text: String, voiceId: String?): ByteArray {
        val activeClient = client ?: throw APIError.Transport(offlineComputerMessage())
        return activeClient.speak(text, voiceId)
    }

    suspend fun startLiveSession(botId: String, threadId: String): LiveSessionResponse {
        val activeClient = client ?: throw APIError.Transport(offlineComputerMessage())
        return activeClient.startLiveSession(botId, threadId)
    }

    suspend fun endLiveCall(callId: String) {
        runCatching { client?.endLiveCall(callId) }
    }

    suspend fun relayLive(
        sessionId: String,
        token: String,
        bodyFields: kotlinx.serialization.json.JsonObject = kotlinx.serialization.json.buildJsonObject {},
    ): LiveRelayResponse {
        val activeClient = client ?: throw APIError.Transport(offlineComputerMessage())
        return activeClient.relayLive(sessionId, token, bodyFields)
    }

    /** Save the ElevenLabs key on the computer. The server's reason when it refuses, null on success. */
    suspend fun updateVoiceKey(key: String): String? {
        val activeClient = client ?: return offlineComputerMessage()
        return try {
            activeClient.updateVoiceKey(key)
            null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            error.message ?: "Couldn't save the key."
        }
    }

    suspend fun updateVoiceProvider(provider: String): String? {
        val activeClient = client ?: return offlineComputerMessage()
        return try {
            activeClient.updateVoiceProvider(provider)
            null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            error.message ?: "Couldn't change the voice engine."
        }
    }

    suspend fun configStatus(): ConfigStatus? = try {
        client?.config()
    } catch (error: Throwable) {
        if (error is kotlinx.coroutines.CancellationException) throw error
        null
    }

    /**
     * Switch the workspace's voice engine. The sheet reloads the voice list
     * afterwards, because every engine names its own voices.
     */
    suspend fun switchVoiceProvider(provider: VoiceProvider): ConfigStatus? {
        val activeClient = client ?: return null
        return try {
            activeClient.updateVoiceProvider(provider)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun loadConnectorCatalog(): ConnectorCatalog? {
        val activeClient = client ?: return null
        return try {
            activeClient.connectorCatalog()
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun loadAllConnectorStatuses(): ConnectorStatuses? {
        val activeClient = client ?: return null
        return try {
            activeClient.allConnectorStatuses()
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun authorizeConnector(slug: String, alias: String?): URI? {
        val activeClient = client ?: return null
        return try {
            activeClient.authorizeConnector(slug, alias)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    /** Null when the computer could not be read, so a screen keeps what it already shows. */
    suspend fun loadRoutines(): RoutinesResponse? {
        val activeClient = client ?: return null
        return try {
            activeClient.routines(System.currentTimeMillis() - ROUTINE_RUNS_WINDOW_MS)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    /**
     * A call against the computer's herdr terminals. Failures come back to the caller rather
     * than through [actionError]: the Spaces screens poll, and a dialog per failed poll would stack.
     */
    suspend fun <T> withExternalAgents(call: suspend CompanionClient.() -> T): Result<T> {
        val activeClient = client ?: return Result.failure(IllegalStateException("Not connected to a computer."))
        return try {
            Result.success(activeClient.call())
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            Result.failure(error)
        }
    }

    suspend fun loadOverview(botId: String): BotOverview? {
        val activeClient = client ?: return null
        val connectionId = _connection.value?.id
        return try {
            val overview = activeClient.overview(botId)
            currentCoroutineContext().ensureActive()
            overview.takeIf { _connection.value?.id == connectionId }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            if (_connection.value?.id == connectionId) _actionError.value = readable(error)
            null
        }
    }

    suspend fun loadRoutineRunAvailability(): RoutineRunAvailability? {
        val activeClient = client ?: return null
        return try {
            coroutineScope {
                val config = async { activeClient.config() }
                val instances = async { activeClient.instances() }
                RoutineRunAvailability(config.await(), instances.await())
            }
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun saveRoutine(input: RoutineInput, id: String?): Routine? {
        val activeClient = client ?: return null
        return try {
            if (id == null) activeClient.createRoutine(input) else activeClient.updateRoutine(id, input)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun setRoutineEnabled(routine: Routine, enabled: Boolean): Routine? {
        val activeClient = client ?: return null
        return try {
            activeClient.setRoutineEnabled(routine.id, enabled)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun runRoutine(routine: Routine): RoutineRun? {
        val activeClient = client ?: return null
        return try {
            activeClient.runRoutine(routine.id)
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun deleteRoutine(routine: Routine): Boolean {
        val activeClient = client ?: return false
        return try {
            activeClient.deleteRoutine(routine.id)
            true
        } catch (error: Throwable) {
            if (error is kotlinx.coroutines.CancellationException) throw error
            _actionError.value = readable(error)
            false
        }
    }

    suspend fun react(to: Message, inThreadId: String, emoji: String) {
        val activeClient = client ?: return
        try {
            val patched = activeClient.toggleReaction(inThreadId, to.id, emoji)
            _state.update { it.apply(Frame.MessagePatch(inThreadId, patched)) }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
        }
    }

    /**
     * Edit and retry. The edited text replaces the old message on screen the
     * moment it is sent, hiding the old answer, and the computer's fork takes
     * over as soon as either its response or its stream frames land. A failed
     * edit simply drops the stand-in, so the old branch returns.
     */
    suspend fun edit(message: Message, forBot: Bot, text: String) {
        if (client == null) return
        val threadId = forBot.threadId
        val connectionId = _connection.value?.id
        val pending = PendingEdit(message.id, text, baseLeafId = _state.value.botForThread(threadId)?.activeLeafId)
        _state.update { it.copy(pendingEdits = it.pendingEdits + (threadId to pending)) }
        try {
            withContext(NonCancellable) {
                perform { activeClient ->
                    val fork = activeClient.edit(forBot.id, message.id, text, threadId, pending.requestId)
                    if (fork != null && _connection.value?.id == connectionId) {
                        _state.update { it.adoptEdit(fork, threadId, expectedPending = pending) }
                    }
                }
            }
        } finally {
            _state.update {
                if (it.pendingEdits[threadId] == pending) it.copy(pendingEdits = it.pendingEdits - threadId) else it
            }
        }
    }

    suspend fun switchVersion(to: Message, forBot: Bot) {
        val activeClient = client ?: return
        try {
            val leaf = activeClient.setActiveBranch(forBot.id, to.id, forBot.threadId)
            _state.update { it.apply(Frame.Thread(forBot.threadId, leaf)) }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
        }
    }

    suspend fun export(threadId: String, format: String): ExportedTranscript? {
        val activeClient = client ?: return null
        return try {
            val exported = activeClient.export(threadId, format)
            ExportedTranscript(exported.data, exported.filename, exported.contentType)
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            _actionError.value = readable(error)
            null
        }
    }

    suspend fun registerPhoneSelf(registration: PhoneRegistration) {
        val activeClient = client ?: throw APIError.Transport("Not connected.")
        activeClient.putPhoneSelf(registration)
    }

    suspend fun unregisterPhoneSelf() {
        val activeClient = client ?: return
        activeClient.deletePhoneSelf()
    }

    suspend fun pollPhoneJob(): PhoneJob? {
        val activeClient = client ?: throw APIError.Transport("Not connected.")
        return activeClient.pollPhoneJob()
    }

    suspend fun leasePhoneJob(jobId: String): Boolean {
        val activeClient = client ?: throw APIError.Transport("Not connected.")
        return activeClient.leasePhoneJob(jobId)
    }

    suspend fun submitPhoneJobResult(jobId: String, result: PhoneJobResult) {
        val activeClient = client ?: throw APIError.Transport("Not connected.")
        activeClient.submitPhoneJobResult(jobId, result)
    }

    private suspend fun perform(quietly: Boolean = false, body: suspend (CompanionClient) -> Unit): Boolean {
        val activeClient = client ?: return false
        val connectionId = _connection.value?.id
        try {
            body(activeClient)
            return true
        } catch (error: APIError) {
            if (error.isUnauthorized || error.isE2eHardStop()) {
                if (error.isE2eHardStop()) E2eTunnels.closeFor(activeClient.connection, null)
                gate.withLock {
                    // Only the live computer's 401 may mark this session revoked.
                    if (connectionId != null && _connection.value?.id == connectionId) {
                        _status.value = Status.Unauthorized
                    }
                }
            } else if (error.isNetworkFailure) {
                probeConnection()
                if (!quietly) _actionError.value = actionNetworkMessage()
            } else if (!quietly) {
                _actionError.value = readable(error)
            }
        } catch (error: Throwable) {
            if (error is CancellationException) throw error
            if (!quietly) _actionError.value = readable(error)
        }
        return false
    }

    companion object {
        const val FOREGROUND_MAX_RECONNECT_DELAY_SECONDS = 15L
        const val BACKGROUND_MAX_RECONNECT_DELAY_SECONDS = 120L
        const val ALWAYS_ON_MAX_RECONNECT_DELAY_SECONDS = 30L
        private const val METADATA_REFRESH_COOLDOWN_MS = 5 * 60_000L
        private const val ROUTINE_RUNS_WINDOW_MS = 14L * 24 * 60 * 60_000
        const val STORAGE_UNAVAILABLE_MESSAGE =
            "This phone couldn't read its saved connection just now."
        const val SPENT_QR_MESSAGE =
            "That pairing code was already used. Start pairing again on your computer and rescan the new QR code."
        const val THREAD_GONE_MESSAGE = "That thread is no longer on your computer."

        /** High-entropy QR token — distinct from a retryable six-digit code. */
        fun isQrCredential(credential: String): Boolean =
            credential.startsWith("omb_pair_") ||
                !(credential.length == 6 && credential.all { it in '0'..'9' })
    }
}

private fun Throwable.isE2eHardStop(): Boolean {
    var current: Throwable? = this
    var depth = 0
    while (current != null && depth < 16) {
        if (current is com.openmausbot.companion.core.e2e.E2eHardStop) return true
        current = current.cause
        depth++
    }
    return false
}

/** Thrown only when another pairing redemption is already running. */
class PairingInProgressException : IllegalStateException("Another pairing attempt is already in progress.")

/** Thrown when a burned QR credential is presented again. */
class SpentPairingCredentialException : IllegalStateException(Session.SPENT_QR_MESSAGE)

/** What became of an in-chat Claude Code update. */
sealed interface ClaudeUpdateResult {
    data class Updated(val version: String) : ClaudeUpdateResult
    data class Failed(val message: String) : ClaudeUpdateResult
}

enum class AddressUpdate { Saved, Invalid, OtherServer }
