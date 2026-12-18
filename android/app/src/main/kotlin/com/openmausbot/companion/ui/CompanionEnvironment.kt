package com.openmausbot.companion.ui

import androidx.compose.runtime.Stable
import androidx.compose.runtime.staticCompositionLocalOf
import com.openmausbot.companion.audio.VoicePreviewPlayer
import com.openmausbot.companion.audio.VoiceNotePlayer
import com.openmausbot.companion.avatar.AvatarImageStore
import com.openmausbot.companion.core.ExportedTranscript
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.dictation.SpeechDictation
import java.net.URI
import com.openmausbot.companion.discovery.CompanionDiscovery
import com.openmausbot.companion.permissions.CompanionPermissions
import com.openmausbot.companion.sharing.ShareInbox
import com.openmausbot.companion.storage.OnboardingPreferences
import com.openmausbot.companion.storage.ChatPreferences
import com.openmausbot.companion.storage.DeviceConnectorPreferences
import com.openmausbot.companion.ui.spaces.SpacesRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Camera access, as the scanner needs to reason about it. */
enum class CameraAccess { UNKNOWN, GRANTED, DENIED }

/**
 * Camera permission is asked for at the moment the user opens the scanner and
 * never before — the app is usable without a camera (Bonjour list, typed
 * address), so a launch-time prompt would be asking for something most sessions
 * never use.
 */
class CameraPermissionController(
    private val isGranted: () -> Boolean,
    private val request: () -> Unit,
) {
    private val _access = MutableStateFlow(if (isGranted()) CameraAccess.GRANTED else CameraAccess.UNKNOWN)
    val access: StateFlow<CameraAccess> = _access.asStateFlow()

    /** Ask once; the OS shows the sheet only while the answer is still unknown. */
    fun ensure() {
        if (isGranted()) {
            _access.value = CameraAccess.GRANTED
            return
        }
        request()
    }

    fun onResult(granted: Boolean) {
        _access.value = if (granted) CameraAccess.GRANTED else CameraAccess.DENIED
    }

    /** Recover immediately when the user returns from Settings having granted it. */
    fun refresh() {
        if (isGranted()) _access.value = CameraAccess.GRANTED
    }
}

/**
 * Microphone permission for composer dictation and call mode. Asked only when
 * a caller needs it, through [PermissionRequests] so the asked-flag has a
 * single owner. Several screens can be waiting at once — the call screen and
 * the composer's mic button both reach for [ensure] — so the controller keeps
 * every callback and broadcasts the one system answer to all of them.
 *
 * The pending list is drained (snapshot, then clear) before any callback runs:
 * a callback is allowed to call [ensure] itself, and that re-entrant waiter
 * belongs to the next round, not the one being delivered.
 */
class MicPermissionController(
    private val isGranted: () -> Boolean,
    private val request: () -> Unit,
) {
    private val pending = mutableListOf<(Boolean) -> Unit>()

    /**
     * Deliver the result to [onResult] immediately when the permission is
     * already held. Otherwise join the current waiting round and raise the
     * system prompt only when this caller opened that round — a second caller
     * must not put a second OS dialog on screen.
     */
    fun ensure(onResult: (Boolean) -> Unit) {
        if (isGranted()) {
            onResult(true)
            return
        }
        val opensRound = pending.isEmpty()
        pending += onResult
        if (opensRound) request()
    }

    /** Answer the waiting round once; every callback in the snapshot hears it. */
    fun onResult(granted: Boolean) {
        val waiting = drain()
        waiting.forEach { it(granted) }
    }

    fun refresh() {
        // No published state — SpeechDictation re-checks grant on each start.
        if (isGranted()) onResult(granted = true)
    }

    /**
     * Drop a single waiting callback — a screen that left before the system
     * answered, so a late result neither touches disposed state nor keeps the
     * screen's lambda alive. Removing the last waiter empties the round: the
     * next [ensure] is a fresh round and raises its own prompt.
     */
    fun cancel(onResult: (Boolean) -> Unit) {
        pending.remove(onResult)
    }

    private fun drain(): List<(Boolean) -> Unit> {
        val snapshot = pending.toList()
        pending.clear()
        return snapshot
    }
}

/**
 * The SwiftUI `@EnvironmentObject` analogue: the long-lived objects every screen
 * reaches for, provided once at the top of the composition.
 */
@Stable
class CompanionEnvironment(
    val session: Session,
    val permissions: CompanionPermissions,
    val discovery: CompanionDiscovery,
    /**
     * The three durable first-run markers. The same instance [Session] writes
     * the pending marker into when a pairing commits, so the root router reads
     * what the commit wrote without a second copy of the truth.
     */
    val onboarding: OnboardingPreferences,
    /** Phone-local transcript and composer presentation choices. */
    val chatPreferences: ChatPreferences,
    val camera: CameraPermissionController,
    val mic: MicPermissionController,
    val notifications: NotificationPermissionController,
    /** Bounded in-memory avatar bytes/bitmaps; cleared on sign-out. */
    val avatars: AvatarImageStore,
    /** One-at-a-time TTS preview; bind to the profile screen lifecycle. */
    val voicePreview: VoicePreviewPlayer,
    /** One-at-a-time transcript voice notes; app-scoped, pauses in place. */
    val voiceNotes: VoiceNotePlayer,
    /** Composer dictation; bind to the chat screen lifecycle. */
    val dictation: SpeechDictation,
    /**
     * Volatile composer drafts keyed by [com.openmausbot.companion.core.Chat.id].
     * Survives Computer navigation without entering saved state.
     */
    val chatDrafts: ChatDraftHolder,
    /** Fires the activity's `RequestMultiplePermissions` launcher. */
    val requestPermissions: (Array<String>) -> Unit,
    /** Opens the OS app-settings page, for a permission the user denied. */
    val openAppSettings: () -> Unit,
    /** Hands an exported transcript to the share sheet; null on success. */
    val shareTranscript: (ExportedTranscript, ShareFormat) -> String?,
    /** Opens a freshly minted cloud-desktop URL in Custom Tabs; null on success. */
    val openCloudDesktop: (URI) -> String?,
    /** Inbound share copied off the sending app's Intent. */
    val shareInbox: ShareInbox,
    /** Whether [com.openmausbot.companion.lifecycle.AlwaysOnConnectionService] is enabled. */
    val alwaysOnEnabled: StateFlow<Boolean>,
    /** Flips the always-on setting and starts/stops the service to match. */
    val onToggleAlwaysOn: () -> Unit,
    /** Opt-in toggles for Android Connector tools. */
    val deviceConnectorPreferences: DeviceConnectorPreferences? = null,
    /** App-scoped external-agent / workspace repository; optional for lightweight tests. */
    val spacesRepository: SpacesRepository? = null,
)

val LocalCompanion = staticCompositionLocalOf<CompanionEnvironment> {
    error("CompanionEnvironment was not provided")
}
