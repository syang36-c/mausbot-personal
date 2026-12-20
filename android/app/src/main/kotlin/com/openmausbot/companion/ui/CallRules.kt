package com.openmausbot.companion.ui

import android.media.AudioDeviceInfo
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.CompanionState
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.core.forTask

/** What an audio-route update should do with the platform's communication device. */
sealed class CallAudioRoute {
    data class SetDevice(val type: Int) : CallAudioRoute()
    data object ClearDevice : CallAudioRoute()
    data object None : CallAudioRoute()
}

/**
 * Pure routing decisions for an active call. The change listener fires when
 * `setCommunicationDevice` lands, so choosing "already there" must produce
 * [CallAudioRoute.None] and leave the device alone.
 */
object CallAudioRules {
    val earpiecePreference: List<Int> = listOf(
        AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
    )

    fun routeAction(
        availableTypes: List<Int>,
        currentType: Int?,
        useSpeaker: Boolean,
    ): CallAudioRoute {
        val target = if (useSpeaker) {
            availableTypes.firstOrNull { it == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        } else {
            earpiecePreference.firstNotNullOfOrNull { preferred ->
                availableTypes.firstOrNull { it == preferred }
            }
        }
        return when {
            target != null && target != currentType -> CallAudioRoute.SetDevice(target)
            target == null && !useSpeaker && currentType != null -> CallAudioRoute.ClearDevice
            else -> CallAudioRoute.None
        }
    }
}

/** Where a call is — `CallView.Phase` on iOS. */
enum class CallPhase { LISTENING, SENDING, WORKING, SPEAKING }

/** What the call does next, decided from what just changed. */
sealed class CallAction {
    /** A pending approval or question: announce it, then listen. */
    data class Announce(val text: String) : CallAction()

    /** A reply landed: read it, then listen. */
    data class SayReply(val text: String) : CallAction()

    /** An activity chip the harness phrased for a voice: read it, then keep working. */
    data class SayChip(val text: String) : CallAction()

    /** The bot went busy while the mic was open: close it and wait. */
    data object StopListeningAndWork : CallAction()

    /** The bot went idle with nothing to say: open the mic. */
    data object Listen : CallAction()

    data object None : CallAction()
}

/**
 * The call loop's decisions, with no audio in them — the rules half of
 * `ios/App/CallView.swift`.
 *
 * Half-duplex on purpose: the microphone is live only while the bot is not
 * speaking. A recognizer that hears even a little of the bot's own voice
 * sends it back as a message, and the two of them talk forever.
 */
object CallRules {
    /** The live record of the thread the call was started on — never the bot's main thread when a task was chosen. */
    fun target(state: CompanionState, bot: Bot): Bot = state.bot(bot.id)?.forTask(bot.threadId) ?: bot

    /** The turn ends this long after the transcript last changed — the desktop's endpointer. */
    const val ENDPOINT_GAP_MILLIS: Long = 850L

    fun phaseText(phase: CallPhase, name: String, lang: UiLanguage = UiLanguage.EN): String = when (phase) {
        CallPhase.LISTENING -> lang.pick(en = "Listening…", zh = "正在聆听…")
        CallPhase.SENDING -> lang.pick(en = "Sending…", zh = "正在发送…")
        CallPhase.WORKING -> lang.pick(en = "$name is working…", zh = "${name} 工作中…")
        CallPhase.SPEAKING -> lang.pick(en = "Speaking", zh = "正在说话…")
    }

    fun noVoiceNote(name: String, lang: UiLanguage = UiLanguage.EN): String =
        lang.pick(
            en = "Set up voice on your computer to hear $name.",
            zh = "要听到 $name 的声音，请在电脑上设置语音。",
        )

    fun microphonePermissionNote(lang: UiLanguage = UiLanguage.EN): String =
        lang.pick(
            en = "Microphone permission is needed to start a voice call.",
            zh = "开始语音通话需要麦克风权限。",
        )

    fun microphoneDeniedNote(lang: UiLanguage = UiLanguage.EN): String =
        lang.pick(
            en = "Microphone permission was denied, so the call cannot start.",
            zh = "麦克风权限被拒绝，无法开始通话。",
        )

    /**
     * Approvals and questions are announced, not answered by voice: saying
     * "yes" to a permission is not the kind of thing to infer from a sentence
     * that happened to contain the word.
     */
    fun announcement(name: String, isPermission: Boolean): String =
        "$name ${if (isPermission) "is asking for permission" else "has a question"}. Open the chat to answer it."

    /**
     * `react()` in the Swift. [fresh] are the messages that arrived since the
     * last look; [pendingCard] the newest unanswered card; [announced] the
     * request ids already spoken.
     */
    fun react(
        name: String,
        fresh: List<Message>,
        pendingCard: Message?,
        announced: Set<String>,
        phase: CallPhase,
        busy: Boolean,
        speakerSpeaking: Boolean,
    ): CallAction {
        val request = pendingCard?.card?.requestId
        if (pendingCard != null && request != null && request !in announced && phase != CallPhase.SPEAKING) {
            return CallAction.Announce(announcement(name, pendingCard.card?.tool != null))
        }
        val reply = fresh.lastOrNull {
            it.role == Message.Role.BOT && it.kind == Message.Kind.TEXT && !it.text.isNullOrBlank()
        }
        if (reply != null) return CallAction.SayReply(reply.text.orEmpty())
        val chip = fresh.lastOrNull { it.kind == Message.Kind.ACTIVITY && it.tool?.spoken != null }
        if (chip != null && phase == CallPhase.WORKING) return CallAction.SayChip(chip.tool?.spoken.orEmpty())
        if (busy) {
            return if (phase == CallPhase.LISTENING || phase == CallPhase.SENDING) {
                CallAction.StopListeningAndWork
            } else {
                CallAction.None
            }
        }
        if ((phase == CallPhase.WORKING || phase == CallPhase.SENDING) && !speakerSpeaking) return CallAction.Listen
        return CallAction.None
    }
}

internal enum class CallMode {
    WAITING, STARTING, LIVE, TURN, START_FAILED, ENDED;

    val ended: Boolean get() = this == ENDED || this == START_FAILED

    val allowsTurns: Boolean get() = this == TURN

    fun dictation(heard: String) = if (allowsTurns) heard.trim() else null

    fun canInterrupt(phase: CallPhase) = allowsTurns && phase == CallPhase.SPEAKING

    /** Backgrounding stops the recognizer without a callback; a call still showing "Listening" has to start it again. */
    fun resumesListening(phase: CallPhase, capturing: Boolean) = allowsTurns && phase == CallPhase.LISTENING && !capturing

    fun label(phaseLabel: String, muted: Boolean, lang: UiLanguage) = when {
        this == ENDED -> lang.pick(en = "Call ended", zh = "通话已结束")
        this == LIVE && muted -> lang.pick(en = "Muted", zh = "已静音")
        else -> phaseLabel
    }
}
