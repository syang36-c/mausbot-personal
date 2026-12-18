package com.openmausbot.companion.storage

import android.content.Context
import android.content.SharedPreferences
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.forTask
import com.openmausbot.companion.core.ActivityDetail
import com.openmausbot.companion.core.QuickReply
import com.openmausbot.companion.core.UiLanguage
import java.util.Locale
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class AppThemeMode(val wireValue: String) {
    SYSTEM("system"),
    LIGHT("light"),
    DARK("dark");

    companion object {
        fun fromWire(value: String?): AppThemeMode =
            entries.firstOrNull { it.wireValue == value?.lowercase() } ?: SYSTEM
    }
}

enum class ChatFontSize(val wireValue: String, val fontSp: Int, val lineHeightSp: Int) {
    SMALL("small", 13, 20),
    MEDIUM("medium", 15, 22),
    LARGE("large", 17, 24);

    companion object {
        fun fromWire(value: String?): ChatFontSize =
            entries.firstOrNull { it.wireValue == value?.lowercase() } ?: MEDIUM
    }
}

enum class AppLanguage(val code: String, val displayName: String, val ui: UiLanguage) {
    JA("ja", "日本語", UiLanguage.JA),
    EN("en", "English", UiLanguage.EN),
    ZH("zh", "简体中文", UiLanguage.ZH);

    companion object {
        fun fromCode(code: String?): AppLanguage = when (code?.lowercase()) {
            "ja" -> JA
            "en" -> EN
            "zh" -> ZH
            else -> when (Locale.getDefault().language) {
                "ja" -> JA
                "zh" -> ZH
                else -> EN
            }
        }
    }
}

/**
 * Phone-local controls for how a conversation is presented.
 *
 * These are intentionally separate from pairing and from the encrypted token
 * store: they are presentation choices, not capabilities of the paired
 * computer. One instance is placed in [CompanionEnvironment], so Settings and
 * an already-open chat observe the same values immediately.
 */
class ChatPreferences(
    private val prefs: SharedPreferences,
) {
    constructor(context: Context) : this(
        context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE),
    )

    private val _activityDetail = MutableStateFlow(
        prefs.getString(ACTIVITY_DETAIL, null)?.let(ActivityDetail::fromWire)
            ?: ActivityDetail.HIDDEN,
    )
    val activityDetail: StateFlow<ActivityDetail> = _activityDetail.asStateFlow()

    private val _language = MutableStateFlow(AppLanguage.fromCode(prefs.getString(LANGUAGE, null)))
    val language: StateFlow<AppLanguage> = _language.asStateFlow()

    private val _themeMode = MutableStateFlow(AppThemeMode.fromWire(prefs.getString(THEME_MODE, null)))
    val themeMode: StateFlow<AppThemeMode> = _themeMode.asStateFlow()

    private val _chatFontSize = MutableStateFlow(ChatFontSize.fromWire(prefs.getString(CHAT_FONT_SIZE, null)))
    val chatFontSize: StateFlow<ChatFontSize> = _chatFontSize.asStateFlow()

    private val _sendOnlyWithShiftEnter = MutableStateFlow(prefs.getBoolean(SEND_ONLY_WITH_SHIFT_ENTER, false))
    val sendOnlyWithShiftEnter: StateFlow<Boolean> = _sendOnlyWithShiftEnter.asStateFlow()

    private val _quickReplies = MutableStateFlow(loadQuickReplies(_language.value))
    val quickReplies: StateFlow<List<QuickReply>> = _quickReplies.asStateFlow()

    private fun loadQuickReplies(lang: AppLanguage): List<QuickReply> {
        val raw = prefs.getString(quickRepliesKey(lang), null)
        if (raw != null) return QuickReply.decode(raw)
        val legacy = prefs.getString(QUICK_REPLIES, null)
        if (legacy != null && lang == AppLanguage.EN) return QuickReply.decode(legacy)
        return defaultQuickReplies(lang)
    }

    fun setLanguage(lang: AppLanguage) {
        if (_language.value == lang && prefs.contains(LANGUAGE)) return
        prefs.edit().putString(LANGUAGE, lang.code).apply()
        _language.value = lang
        _quickReplies.value = loadQuickReplies(lang)
    }

    fun setActivityDetail(detail: ActivityDetail) {
        if (_activityDetail.value == detail && prefs.contains(ACTIVITY_DETAIL)) return
        prefs.edit().putString(ACTIVITY_DETAIL, detail.wireValue).apply()
        _activityDetail.value = detail
    }

    fun setThemeMode(mode: AppThemeMode) {
        if (_themeMode.value == mode && prefs.contains(THEME_MODE)) return
        prefs.edit().putString(THEME_MODE, mode.wireValue).apply()
        _themeMode.value = mode
    }

    fun setChatFontSize(size: ChatFontSize) {
        if (_chatFontSize.value == size && prefs.contains(CHAT_FONT_SIZE)) return
        prefs.edit().putString(CHAT_FONT_SIZE, size.wireValue).apply()
        _chatFontSize.value = size
    }

    fun setSendOnlyWithShiftEnter(enabled: Boolean) {
        if (_sendOnlyWithShiftEnter.value == enabled && prefs.contains(SEND_ONLY_WITH_SHIFT_ENTER)) return
        prefs.edit().putBoolean(SEND_ONLY_WITH_SHIFT_ENTER, enabled).apply()
        _sendOnlyWithShiftEnter.value = enabled
    }

    fun setQuickReplies(replies: List<QuickReply>) {
        // An encoded empty list is meaningful: it hides the chip row. Do not
        // turn it into an absent key, which QuickReply.decode correctly treats
        // as a first-run default.
        val lang = _language.value
        val key = quickRepliesKey(lang)
        val encoded = QuickReply.encode(replies)
        if (_quickReplies.value == replies && prefs.getString(key, null) == encoded) return
        val editor = prefs.edit().putString(key, encoded)
        if (lang == AppLanguage.EN) {
            editor.putString(QUICK_REPLIES, encoded)
        }
        editor.apply()
        _quickReplies.value = replies
    }

    fun resetQuickReplies() = setQuickReplies(defaultQuickReplies(_language.value))

    fun lastShareDestination(connectionId: String): String? =
        prefs.getString(destinationKey(connectionId), null)?.takeIf(String::isNotBlank)

    fun setLastShareDestination(connectionId: String, destinationId: String) {
        val key = destinationKey(connectionId)
        if (prefs.getString(key, null) == destinationId) return
        prefs.edit().putString(key, destinationId).apply()
    }

    /** Only a generic roster tap restores this preference; explicit links keep their target. */
    fun restoringThread(chat: Chat, connectionId: String?): Chat {
        if (chat !is Chat.BotChat || connectionId == null) return chat
        val threadId = prefs.getString(threadKey(connectionId, chat.id), null) ?: return chat
        return chat.bot.forTask(threadId)?.let(Chat::BotChat) ?: chat
    }

    fun rememberThread(chat: Chat, connectionId: String?) {
        if (chat !is Chat.BotChat || connectionId == null) return
        val key = threadKey(connectionId, chat.id)
        if (prefs.getString(key, null) != chat.threadId) {
            prefs.edit().putString(key, chat.threadId).apply()
        }
    }

    fun threadDraft(threadId: String): String =
        prefs.getString(threadDraftKey(threadId), null).orEmpty()

    fun saveThreadDraft(threadId: String, text: String) {
        val key = threadDraftKey(threadId)
        if (text.isEmpty()) {
            if (prefs.contains(key)) {
                prefs.edit().remove(key).apply()
            }
            return
        }
        if (prefs.getString(key, null) == text) return
        prefs.edit().putString(key, text).apply()
    }

    companion object {
        const val NAME = "openmaus.chat-preferences"
        const val FILE = "$NAME.xml"
        private const val ACTIVITY_DETAIL = "companion.prefs.activityDetail"
        private const val QUICK_REPLIES = "companion.prefs.quickReplies"
        private const val LANGUAGE = "companion.prefs.language"
        private const val THEME_MODE = "companion.prefs.themeMode"
        private const val CHAT_FONT_SIZE = "companion.prefs.chatFontSize"
        private const val SEND_ONLY_WITH_SHIFT_ENTER = "companion.prefs.sendOnlyWithShiftEnter"

        val JAPANESE_DEFAULT_QUICK_REPLIES: List<QuickReply> = listOf(
            QuickReply("default.ja.continue", "続けて", "続けてください", "next"),
            QuickReply("default.ja.summary", "要約して", "ここまでの内容を要約してください", "explain"),
            QuickReply("default.ja.diff", "差分を表示", "最新の git diff を表示してください", "diff"),
            QuickReply("default.ja.tests", "テスト実行", "自動テストを実行してください", "tests"),
        )

        val CHINESE_DEFAULT_QUICK_REPLIES: List<QuickReply> = listOf(
            QuickReply("default.zh.continue", "继续", "请继续", "next"),
            QuickReply("default.zh.summary", "总结一下", "请总结到目前为止的内容", "explain"),
            QuickReply("default.zh.diff", "查看差异", "请显示最新的 git diff", "diff"),
            QuickReply("default.zh.tests", "运行测试", "请运行所有自动化测试", "tests"),
        )

        fun defaultQuickReplies(lang: AppLanguage): List<QuickReply> = when (lang) {
            AppLanguage.JA -> JAPANESE_DEFAULT_QUICK_REPLIES
            AppLanguage.EN -> QuickReply.DEFAULTS
            AppLanguage.ZH -> CHINESE_DEFAULT_QUICK_REPLIES
        }

        private fun quickRepliesKey(lang: AppLanguage): String = "$QUICK_REPLIES.${lang.code}"

        private fun threadKey(connectionId: String, botId: String): String =
            "thread.last-opened.${connectionId.length}:$connectionId$botId"

        private fun threadDraftKey(threadId: String): String =
            "thread.draft.$threadId"

        private fun destinationKey(connectionId: String): String =
            "share.last-destination.$connectionId"
    }
}
