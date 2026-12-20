package com.openmausbot.companion.ui

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.LifecycleResumeEffect
import com.openmausbot.companion.OpenMausApp
import com.openmausbot.companion.R
import com.openmausbot.companion.audio.CallSpeaker
import com.openmausbot.companion.audio.GeminiLiveClient
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.lifecycle.CallForegroundService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Call mode — the bot on the line, on the phone. The port of
 * `ios/App/CallView.swift`, and deliberately HALF-DUPLEX for the same reason:
 * the microphone is live only while the bot is not speaking. Interrupting is
 * a tap instead.
 *
 * Turn-taking is the silence endpointer in [com.openmausbot.companion.dictation.SpeechDictation.listenForTurn]:
 * the turn ends [CallRules.ENDPOINT_GAP_MILLIS] after the transcript last
 * changed. Waiting is narrated — every activity chip the harness phrases for
 * a voice is read as it lands — so an agent turn of tool calls sounds like
 * someone working rather than a dropped call. Approvals and questions are
 * announced, not answered by voice; answering them happens in the chat.
 */
@Composable
internal fun CallScreen(
    bot: Bot,
    minimized: Boolean = false,
    onMinimize: () -> Unit = {},
    onExpand: () -> Unit = {},
    onDismiss: () -> Unit,
) {
    val environment = LocalCompanion.current
    val session = environment.session
    val microphone = environment.dictation
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val speaker = remember { CallSpeaker(context) }
    val state by session.state.collectAsState()
    val current = CallRules.target(state, bot)
    val messages = remember(state, current.threadId) { state.visibleTranscript(current.threadId) }
    val transcript by microphone.transcript.collectAsState()
    val microphoneError by microphone.error.collectAsState()
    val speaking by speaker.isSpeaking.collectAsState()

    var phase by remember { mutableStateOf(CallPhase.LISTENING) }
    var note by remember { mutableStateOf<String?>(null) }
    // Everything already on screen when the call starts has been read or
    // ignored — a call must not open by reciting the backlog.
    val spokenIds = remember { mutableSetOf<String>() }
    val announcedRequests = remember { mutableSetOf<String>() }
    var mode by remember { mutableStateOf(CallMode.WAITING) }
    var sayGeneration by remember { mutableStateOf(0) }
    var speakerOn by remember { mutableStateOf(UiPreferences.callSpeakerOn.value) }
    val latestSpeakerOn by rememberUpdatedState(speakerOn)
    var micAllowed by remember { mutableStateOf(environment.permissions.recordAudioGranted()) }
    var micDenied by remember { mutableStateOf(false) }
    var elapsedSeconds by remember { mutableStateOf(0) }
    var liveClient by remember { mutableStateOf<GeminiLiveClient?>(null) }
    var liveCallId by remember { mutableStateOf<String?>(null) }
    var liveMuted by remember { mutableStateOf(false) }
    var liveHeard by remember { mutableStateOf("") }
    var liveSaid by remember { mutableStateOf("") }
    var releaseAudioRef by remember { mutableStateOf<(() -> Unit)?>(null) }
    var hangUpActionRef by remember { mutableStateOf<(() -> Unit)?>(null) }
    val audioManager = remember(context) {
        context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    }

    fun applyAudioRoute(useSpeaker: Boolean) {
        val am = audioManager ?: return
        runCatching {
            am.mode = AudioManager.MODE_IN_COMMUNICATION
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val devices = am.availableCommunicationDevices
                val action = CallAudioRules.routeAction(
                    availableTypes = devices.map { it.type },
                    currentType = am.communicationDevice?.type,
                    useSpeaker = useSpeaker,
                )
                when (action) {
                    is CallAudioRoute.SetDevice -> devices
                        .firstOrNull { it.type == action.type }
                        ?.let { target -> am.setCommunicationDevice(target) }
                    CallAudioRoute.ClearDevice -> am.clearCommunicationDevice()
                    CallAudioRoute.None -> Unit
                }
            } else {
                @Suppress("DEPRECATION")
                am.isSpeakerphoneOn = useSpeaker
            }
        }
    }

    LaunchedEffect(mode.ended) {
        while (!mode.ended) {
            delay(1_000L)
            elapsedSeconds += 1
        }
    }

    LaunchedEffect(speakerOn) {
        applyAudioRoute(speakerOn)
    }

    DisposableEffect(current.id) {
        val prevMode = audioManager?.mode ?: AudioManager.MODE_NORMAL
        @Suppress("DEPRECATION")
        val prevSpeaker = audioManager?.isSpeakerphoneOn ?: false
        var audioReleased = false
        var mutedByFocusLoss = false
        val mainHandler = android.os.Handler(android.os.Looper.getMainLooper())
        val focusListener = AudioManager.OnAudioFocusChangeListener { focusChange ->
            when (focusChange) {
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT,
                AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                    if (!mode.ended) {
                        if (!liveMuted) {
                            mutedByFocusLoss = true
                            liveMuted = true
                            liveClient?.setMuted(true)
                        }
                        microphone.stop()
                        speaker.stop()
                    }
                }
                AudioManager.AUDIOFOCUS_GAIN -> {
                    if (mutedByFocusLoss && !mode.ended) {
                        mutedByFocusLoss = false
                        liveMuted = false
                        liveClient?.setMuted(false)
                    }
                }
                AudioManager.AUDIOFOCUS_LOSS -> {
                    mutedByFocusLoss = false
                    hangUpActionRef?.invoke()
                }
            }
        }
        val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build(),
            )
            .setOnAudioFocusChangeListener(focusListener, mainHandler)
            .build()
        runCatching { audioManager?.requestAudioFocus(focusRequest) }
        val commListener = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AudioManager.OnCommunicationDeviceChangedListener {
                applyAudioRoute(latestSpeakerOn)
            }.also { listener ->
                runCatching {
                    audioManager?.addOnCommunicationDeviceChangedListener(context.mainExecutor, listener)
                }
            }
        } else {
            null
        }
        val noisyReceiver = object : BroadcastReceiver() {
            override fun onReceive(ctx: Context?, intent: Intent?) {
                if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) {
                    applyAudioRoute(latestSpeakerOn)
                }
            }
        }
        runCatching {
            ContextCompat.registerReceiver(
                context,
                noisyReceiver,
                IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
                ContextCompat.RECEIVER_NOT_EXPORTED,
            )
        }
        fun releaseAudio() {
            if (audioReleased) return
            audioReleased = true
            runCatching { context.unregisterReceiver(noisyReceiver) }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && commListener != null) {
                runCatching { audioManager?.removeOnCommunicationDeviceChangedListener(commListener) }
            }
            runCatching { audioManager?.abandonAudioFocusRequest(focusRequest) }
            runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    audioManager?.clearCommunicationDevice()
                } else {
                    @Suppress("DEPRECATION")
                    audioManager?.isSpeakerphoneOn = prevSpeaker
                }
                audioManager?.mode = prevMode
            }
        }
        releaseAudioRef = ::releaseAudio
        applyAudioRoute(latestSpeakerOn)
        onDispose {
            releaseAudioRef = null
            CallForegroundService.stop(context)
            releaseAudio()
        }
    }

    fun listen() {
        if (!mode.allowsTurns) return
        phase = CallPhase.LISTENING
        note = null
        microphone.listenForTurn(CallRules.ENDPOINT_GAP_MILLIS) { heard ->
            val said = mode.dictation(heard) ?: return@listenForTurn
            if (said.isEmpty()) {
                listen()
            } else {
                phase = CallPhase.SENDING
                scope.launch { if (mode.allowsTurns) session.send(said, Chat.BotChat(current)) }
            }
        }
    }

    val strings = LocalAppStrings.current
    val lang = strings.lang

    val latestLang by rememberUpdatedState(lang)
    val onMicPermissionResult: (Boolean) -> Unit = remember {
        { granted: Boolean ->
            micAllowed = granted
            micDenied = !granted
            note = if (granted) null else CallRules.microphoneDeniedNote(latestLang)
        }
    }

    LaunchedEffect(Unit) {
        if (!environment.permissions.recordAudioGranted()) {
            note = CallRules.microphonePermissionNote(lang)
            environment.mic.ensure(onMicPermissionResult)
        }
    }

    // A denied microphone is fixed in Settings, not by asking again. Re-read
    // the grant whenever this screen resumes — including the return from
    // Settings — so a late grant starts the call without reopening it.
    LifecycleResumeEffect(Unit) {
        if (environment.permissions.recordAudioGranted()) {
            val wasBlocked = !micAllowed || micDenied
            micAllowed = true
            micDenied = false
            if (wasBlocked) note = null
        }
        if (mode.resumesListening(phase, microphone.isListening.value || microphone.isStarting.value)) listen()
        onPauseOrDispose {}
    }

    LaunchedEffect(micAllowed, current.id) {
        if (micAllowed && !mode.ended) CallForegroundService.start(context, current.name)
    }

    /**
     * Speak with the microphone closed, then return whether this call is
     * still the one that asked (an interrupt or hang-up bumps the generation).
     */
    suspend fun say(text: String): Boolean {
        if (!mode.allowsTurns) return false
        sayGeneration += 1
        val mine = sayGeneration
        phase = CallPhase.SPEAKING
        microphone.stop()
        return try {
            val prepared = session.prepareSpeech(text, current.voice)
            if (sayGeneration != mine) return false
            if (!prepared.ready) {
                note = CallRules.noVoiceNote(current.name)
                return sayGeneration == mine
            }
            val clips = ArrayList<ByteArray>(prepared.utterances.size)
            for (utterance in prepared.utterances) {
                if (sayGeneration != mine) return false
                clips += session.speak(utterance, current.voice)
            }
            if (sayGeneration != mine) return false
            speaker.speak(clips) && sayGeneration == mine
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            if (sayGeneration != mine) return false
            note = error.message ?: lang.pick(en = "Couldn't speak that.", zh = "无法播放语音。")
            sayGeneration == mine
        }
    }

    fun sayThenListen(text: String) {
        scope.launch {
            val stillMine = say(text)
            if (stillMine && phase == CallPhase.SPEAKING) listen()
        }
    }

    fun endCallResources() {
        if (mode.ended && liveClient == null && liveCallId == null) return
        mode = if (mode == CallMode.STARTING) CallMode.START_FAILED else CallMode.ENDED
        sayGeneration += 1
        microphone.stop()
        speaker.stop()
        liveClient?.close()
        liveClient = null
        CallForegroundService.stop(context)
        val idToEnd = liveCallId
        liveCallId = null
        releaseAudioRef?.invoke()
        if (idToEnd != null) {
            // Must outlive the composable scope which is cancelled on dismiss!
            val appScope = (context.applicationContext as? OpenMausApp)?.appScope
            appScope?.launch(kotlinx.coroutines.Dispatchers.IO) {
                session.endLiveCall(idToEnd)
            }
        }
    }

    LaunchedEffect(micAllowed) {
        if (!micAllowed || mode != CallMode.WAITING) return@LaunchedEffect
        mode = CallMode.STARTING
        spokenIds += messages.map { it.id }
        val liveCfg = session.configStatus()?.live
        if (mode.ended) return@LaunchedEffect
        val wantsGeminiLive = liveCfg?.provider == "gemini" || (liveCfg?.configured == true && liveCfg.provider == null)
        if (wantsGeminiLive || liveCfg == null) {
            phase = CallPhase.WORKING
            val attempt = runCatching { session.startLiveSession(current.id, current.threadId) }
            val res = attempt.getOrNull()
            if (mode.ended) {
                liveCallId = res?.call?.callId
                endCallResources()
                return@LaunchedEffect
            }
            val gemini = res?.transport?.session
            if (res != null && res.transport.type == "gemini" && gemini != null) {
                liveCallId = res.call.callId
                mode = CallMode.LIVE
                val client = GeminiLiveClient(
                    session = session,
                    liveSession = gemini,
                    relayToken = res.transport.relayToken,
                    onConnected = { if (mode == CallMode.LIVE) phase = CallPhase.LISTENING },
                    onSpeakingChanged = { isSpeaking ->
                        if (mode == CallMode.LIVE) phase = if (isSpeaking) CallPhase.SPEAKING else CallPhase.LISTENING
                    },
                    onHeard = { text ->
                        liveHeard = text
                        liveSaid = ""
                    },
                    onSaid = { text ->
                        liveSaid = text
                    },
                    onNotice = { msg -> if (mode == CallMode.LIVE) note = msg },
                    onEnded = ended@{ reason ->
                        if (mode != CallMode.LIVE) return@ended
                        endCallResources()
                        if (reason != "ended") {
                            note = when (reason) {
                                "connection_lost" -> lang.pick(en = "The call connection was lost.", zh = "通话连接已断开。")
                                "relay_unavailable" -> lang.pick(en = "The connection to the server was interrupted.", zh = "与服务器的连接已中断。")
                                "missing_session" -> lang.pick(en = "Couldn't start the voice call session.", zh = "无法开始语音通话会话。")
                                else -> lang.pick(en = "The call has ended.", zh = "通话已结束。")
                            }
                        }
                    },
                    lang = lang,
                )
                liveClient = client
                client.start()
                return@LaunchedEffect
            }
            res?.call?.callId?.let { id -> scope.launch { session.endLiveCall(id) } }
            if (wantsGeminiLive || attempt.isFailure) {
                // Never silently drop to fake STT+TTS when Gemini Live is configured or session start failed.
                endCallResources()
                val err = attempt.exceptionOrNull()?.message
                note = err ?: lang.pick(en = "Failed to start Gemini Live call.", zh = "无法开始 Gemini Live 通话。")
                return@LaunchedEffect
            }
        }
        mode = CallMode.TURN
        if (current.busy == true) phase = CallPhase.WORKING else listen()
    }

    LaunchedEffect(mode, messages, current.busy) {
        if (!mode.allowsTurns) return@LaunchedEffect
        val fresh = messages.filter { it.id !in spokenIds }
        spokenIds += fresh.map { it.id }
        val pendingCard = messages.lastOrNull { it.card?.isPending == true }
        when (val action = CallRules.react(
            name = current.name,
            fresh = fresh,
            pendingCard = pendingCard,
            announced = announcedRequests,
            phase = phase,
            busy = current.busy == true,
            speakerSpeaking = speaking,
        )) {
            is CallAction.Announce -> {
                pendingCard?.card?.requestId?.let { announcedRequests += it }
                sayThenListen(action.text)
            }
            is CallAction.SayReply -> sayThenListen(action.text)
            is CallAction.SayChip -> scope.launch {
                val stillMine = say(action.text)
                if (stillMine && phase == CallPhase.SPEAKING) phase = CallPhase.WORKING
            }
            CallAction.StopListeningAndWork -> {
                microphone.stop()
                phase = CallPhase.WORKING
            }
            CallAction.Listen -> listen()
            CallAction.None -> Unit
        }
    }

    LaunchedEffect(microphoneError) { if (mode.allowsTurns) microphoneError?.let { note = it } }

    fun hangUp() {
        endCallResources()
        onDismiss()
    }
    hangUpActionRef = ::hangUp

    LaunchedEffect(Unit) {
        CallForegroundService.endCallRequests.collect {
            hangUp()
        }
    }

    fun interrupt() {
        if (mode == CallMode.LIVE) {
            val next = !liveMuted
            liveMuted = next
            liveClient?.setMuted(next)
            return
        }
        if (!mode.canInterrupt(phase)) return
        sayGeneration += 1
        speaker.stop()
        listen()
    }

    DisposableEffect(Unit) {
        onDispose {
            endCallResources()
            // Leaving before the system sheet is answered must not keep this
            // screen's callback (or its state) alive for a later result.
            environment.mic.cancel(onMicPermissionResult)
        }
    }

    val tint = Color(MausPalette.argb(current.color))
    val liveActive = mode == CallMode.LIVE
    val micIcon = if (liveMuted) R.drawable.ic_mic_off else R.drawable.ic_mic
    val phaseText = when (phase) {
        CallPhase.LISTENING -> strings.callListening
        CallPhase.SPEAKING -> strings.callSpeaking
        CallPhase.SENDING -> strings.callSending
        CallPhase.WORKING -> if (liveActive) strings.callInProgress else CallRules.phaseText(phase, current.name, lang)
    }
    val phaseLabel = mode.label(phaseText, liveMuted, lang)
    val elapsedLabel = String.format("%02d:%02d", elapsedSeconds / 60, elapsedSeconds % 60)

    if (minimized) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = 12.dp, vertical = 6.dp)
                .zIndex(100f),
        ) {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surfaceContainerHigh,
                tonalElevation = 6.dp,
                shadowElevation = 10.dp,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(20.dp))
                    .clip(RoundedCornerShape(20.dp))
                    .clickable(onClick = onExpand),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    BotAvatar(
                        bot = current,
                        size = 34.dp,
                        state = if (phase == CallPhase.SPEAKING) MausState.HAPPY else MausState.IDLE,
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = current.name,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            text = "$phaseLabel · $elapsedLabel",
                            style = MaterialTheme.typography.bodySmall,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (liveActive) {
                        TouchTarget(
                            onClick = ::interrupt,
                            size = 38.dp,
                            contentDescription = if (liveMuted) strings.unmuteLabel else strings.muteLabel,
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(34.dp)
                                    .background(
                                        if (liveMuted) MaterialTheme.colorScheme.error.copy(alpha = 0.2f)
                                        else secondaryTint.copy(alpha = 0.16f),
                                        CircleShape,
                                    ),
                                contentAlignment = Alignment.Center,
                            ) {
                                Icon(
                                    painter = painterResource(micIcon),
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp),
                                )
                            }
                        }
                    }
                    TouchTarget(
                        onClick = ::hangUp,
                        size = 38.dp,
                        contentDescription = strings.hangUp,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .background(MaterialTheme.colorScheme.error, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_call_end),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onError,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
        }
        return
    }

    BackHandler(enabled = !minimized) { onMinimize() }
    val pulse = rememberInfiniteTransition(label = "speaking")
    val breathe by pulse.animateFloat(
        initialValue = 1f,
        targetValue = 1.06f,
        animationSpec = infiniteRepeatable(tween(600), RepeatMode.Reverse),
        label = "breathe",
    )
    val (leftIcon, leftLabel, leftEnabled) = if (liveActive) {
        Triple(
            micIcon,
            if (liveMuted) strings.unmuteLabel else strings.muteLabel,
            true,
        )
    } else {
        Triple(R.drawable.ic_pan_tool, strings.interruptAndSpeakLabel, mode.canInterrupt(phase))
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .zIndex(100f)
            .background(MaterialTheme.colorScheme.surface)
            .background(tint.copy(alpha = 0.18f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            )
            .systemBarsPadding(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .align(Alignment.TopCenter)
                .padding(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.Start,
        ) {
            ChromeButton(
                icon = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                contentDescription = strings.backLabel,
                onClick = onMinimize,
                size = 40.dp,
            )
        }
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Spacer(Modifier.weight(1f))
            BotAvatar(
                bot = current,
                size = 160.dp,
                state = if (phase == CallPhase.SPEAKING) MausState.HAPPY else MausState.forChat(Chat.BotChat(current), messages.lastOrNull()),
                contentDescription = current.name,
                modifier = Modifier.graphicsLayer {
                    val scale = if (phase == CallPhase.SPEAKING) breathe else 1f
                    scaleX = scale
                    scaleY = scale
                },
            )
            Text(text = current.name, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.SemiBold)
            Text(
                text = elapsedLabel,
                style = MaterialTheme.typography.labelLarge,
                color = secondaryTint,
            )
            Text(text = phaseLabel, style = MaterialTheme.typography.bodyLarge, color = secondaryTint)
                val displayTranscript = when {
                    liveActive && phase == CallPhase.SPEAKING && liveSaid.isNotEmpty() -> liveSaid
                    liveActive && liveHeard.isNotEmpty() -> liveHeard
                    mode.allowsTurns && transcript.isNotEmpty() && phase == CallPhase.LISTENING -> transcript
                    else -> ""
                }
                if (displayTranscript.isNotEmpty()) {
                    Text(
                        text = displayTranscript,
                        style = MaterialTheme.typography.bodyLarge,
                        textAlign = TextAlign.Center,
                        maxLines = 4,
                        modifier = Modifier.padding(horizontal = 28.dp),
                    )
                }
                note?.let {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.padding(horizontal = 28.dp),
                    ) {
                        Text(
                            text = it,
                            style = MaterialTheme.typography.bodyMedium,
                            color = AppColors.status.warning,
                            textAlign = TextAlign.Center,
                        )
                        if (micDenied) {
                            Button(onClick = environment.openAppSettings) {
                                Text(strings.lang.pick(en = "Open Settings", zh = "打开设置"))
                            }
                        }
                    }
                }
                Spacer(Modifier.weight(1f))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(28.dp),
                    modifier = Modifier.padding(bottom = 36.dp),
                ) {
                    TouchTarget(
                        onClick = {
                            val next = !speakerOn
                            speakerOn = next
                            UiPreferences.setCallSpeakerOn(context, next)
                            applyAudioRoute(next)
                        },
                        size = 68.dp,
                        enabled = !mode.ended,
                        contentDescription = if (speakerOn) strings.speakerOnLabel else strings.earpieceLabel,
                    ) {
                        Box(
                            modifier = Modifier
                                .size(68.dp)
                                .background(
                                    if (speakerOn) MaterialTheme.colorScheme.primary.copy(alpha = 0.25f)
                                    else secondaryTint.copy(alpha = 0.18f),
                                    CircleShape,
                                ),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(
                                    if (speakerOn) R.drawable.ic_volume_up else R.drawable.ic_volume_off,
                                ),
                                contentDescription = null,
                                modifier = Modifier.size(26.dp),
                            )
                        }
                    }
                    TouchTarget(
                        onClick = ::interrupt,
                        enabled = leftEnabled,
                        size = 68.dp,
                        contentDescription = leftLabel,
                        modifier = Modifier.graphicsLayer { alpha = if (leftEnabled) 1f else 0.35f },
                    ) {
                        Box(
                            modifier = Modifier
                                .size(68.dp)
                                .background(secondaryTint.copy(alpha = 0.18f), CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(leftIcon),
                                contentDescription = null,
                                modifier = Modifier.size(26.dp),
                            )
                        }
                    }
                    TouchTarget(onClick = ::hangUp, size = 68.dp, contentDescription = strings.hangUp) {
                        Box(
                            modifier = Modifier
                                .size(68.dp)
                                .background(MaterialTheme.colorScheme.error, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                painter = painterResource(R.drawable.ic_call_end),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.onError,
                                modifier = Modifier.size(28.dp),
                            )
                        }
                    }
                }
            }
        }
    }
