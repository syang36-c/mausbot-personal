package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage

/**
 * "What this bot does", as rules — the copy behind [BotOverviewScreen].
 *
 * Everything the screen shows is server-authored prose (`who`, `does`,
 * `reaches`, `wont`, `recent`): there is nothing here to validate or compute,
 * only what to say. Section names and the empty-state copy for `does` and
 * `recent` match `ios/App/BotOverviewView.swift` — `reaches` and `wont` carry
 * no empty-state copy there either, so an empty list there is simply a header
 * with nothing under it, on both phones.
 */
object OverviewRules {
    fun title(name: String, lang: UiLanguage): String = lang.pick(en = "What $name does", zh = "${name}能做什么")

    fun emptyDoes(lang: UiLanguage): String = lang.pick(en = "Nothing scheduled or learned yet.", zh = "还没有计划或学到的内容。")
    fun emptyRecent(lang: UiLanguage): String = lang.pick(en = "No changes recorded yet.", zh = "还没有记录任何变更。")
    fun failed(lang: UiLanguage): String = lang.pick(en = "Couldn't load the overview.", zh = "无法加载概览。")

    fun who(lang: UiLanguage): String = lang.pick(en = "Who", zh = "身份")
    fun does(lang: UiLanguage): String = lang.pick(en = "Does", zh = "负责")
    fun reaches(lang: UiLanguage): String = lang.pick(en = "Can reach", zh = "可访问")
    fun wont(lang: UiLanguage): String = lang.pick(en = "Won't", zh = "不会")
    fun recent(lang: UiLanguage): String = lang.pick(en = "Recent changes", zh = "最近的变更")
}
