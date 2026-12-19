package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.UiLanguage

/**
 * A bot's computer, watch-only — the rules behind `ios/App/ComputerView.swift`.
 *
 * The harness screenshots a working bot every few seconds and pushes the frame to
 * any client that asked for it. This is that and nothing more: no clicking, no
 * typing, no control. Watching is the useful half on a phone — you want to know
 * what it is doing, not to do it yourself on a screen the size of a playing card.
 */
object ComputerPolicy {
    fun idleExplanation(lang: UiLanguage): String = lang.pick(
        en = "This bot's computer is only captured while it is working.",
        zh = "这个机器人的电脑仅在工作时才会获取屏幕画面。",
    )

    fun confirmTitle(lang: UiLanguage): String =
        lang.pick(en = "Open live cloud desktop?", zh = "打开实时云桌面？")

    fun confirmMessage(lang: UiLanguage): String = lang.pick(
        en = "This gives this phone full control of the cloud computer, including anything signed in inside it.",
        zh = "这会让这部手机完全控制云电脑，包括其中所有已登录的账号。",
    )

    fun vncNote(lang: UiLanguage): String = lang.pick(
        en = "Interactive VNC session. Access must be enabled for this phone in the computer's Phone settings.",
        zh = "交互式 VNC 会话。需要在电脑的手机设置中为这部手机开启访问权限。",
    )

    fun openDesktop(lang: UiLanguage): String =
        lang.pick(en = "Open live cloud desktop", zh = "打开实时云桌面")

    /**
     * A VPS-backed bot is `"cloud"` too, but the server refuses to mint an
     * interactive desktop for it — no button beats a dead one. An older harness
     * never sends `cloudBackend`, so null keeps the button.
     *
     * Local VM and "this Mac" show the preview and no join button at all (§10).
     */
    fun showsCloudDesktop(bot: Bot): Boolean =
        bot.computer == "cloud" && bot.cloudBackend != "vps"

    /**
     * Busy is the difference between "the picture is a moment old" and "the
     * picture is however it was left" — worth saying, because a still frame looks
     * identical either way.
     */
    fun statusLabel(bot: Bot, lang: UiLanguage): String =
        if (bot.busy == true) lang.pick(en = "Preview", zh = "预览") else lang.pick(en = "Idle", zh = "待机")

    fun waitingHeadline(bot: Bot, lang: UiLanguage): String =
        if (bot.busy == true) {
            lang.pick(en = "Waiting for a frame…", zh = "正在等待画面…")
        } else {
            lang.pick(en = "Nothing to show yet", zh = "暂无可显示的内容")
        }

    /** An idle bot is not being screenshotted at all, so say so. */
    fun explainsIdle(bot: Bot): Boolean = bot.busy != true

    const val FRAME_WAIT_TIMEOUT_MS: Long = 9_000L

    enum class WaitingState { IDLE, LOADING, TIMED_OUT }

    fun waitingState(bot: Bot, timedOut: Boolean): WaitingState = when {
        bot.busy != true -> WaitingState.IDLE
        timedOut -> WaitingState.TIMED_OUT
        else -> WaitingState.LOADING
    }

    fun showsLoadingSpinner(bot: Bot, timedOut: Boolean): Boolean =
        waitingState(bot, timedOut) == WaitingState.LOADING
}

/**
 * One screen watcher, acquired and released exactly once.
 *
 * Frames are hundreds of kilobytes of base64 each, so `Session` only asks for
 * them while something is watching, and it counts watchers to decide. A count
 * that drifts is the failure mode: one leaked increment leaves the stream pulling
 * screenshots forever, and one extra decrement turns them off under a screen that
 * is still open. Backgrounding does not touch the count — `Session.disconnect`
 * stops the stream and the reconnect resumes with screens still on, which is what
 * iOS does too, since `onDisappear` does not fire on a phone going to sleep.
 */
internal class ScreenWatch(
    private val start: (String) -> Unit,
    private val stop: (String) -> Unit,
) {
    private var watching: String? = null

    /** Watch [botId], releasing any bot already being watched. */
    fun watch(botId: String) {
        if (watching == botId) return
        release()
        watching = botId
        start(botId)
    }

    /** Idempotent: a second call releases nothing a second time. */
    fun release() {
        val current = watching ?: return
        watching = null
        stop(current)
    }
}
