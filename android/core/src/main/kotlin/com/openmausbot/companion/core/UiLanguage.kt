package com.openmausbot.companion.core

enum class UiLanguage {
    EN,
    ZH;

    fun pick(en: String, zh: String): String = when (this) {
        EN -> en
        ZH -> zh
    }
}
