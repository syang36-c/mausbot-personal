package com.openmausbot.companion.core

enum class UiLanguage {
    EN,
    JA,
    ZH;

    fun pick(en: String, ja: String, zh: String): String = when (this) {
        EN -> en
        JA -> ja
        ZH -> zh
    }
}
