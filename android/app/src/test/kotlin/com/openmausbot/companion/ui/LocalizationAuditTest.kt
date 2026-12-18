package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.storage.AppLanguage
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LocalizationAuditTest {

    @Test
    fun `AppStrings has non-blank translations for EN and ZH`() {
        val en = AppStrings.forLanguage(AppLanguage.EN)
        val zh = AppStrings.forLanguage(AppLanguage.ZH)

        assertEquals(UiLanguage.EN, en.lang)
        assertEquals(UiLanguage.ZH, zh.lang)

        for (field in AppStrings::class.java.declaredFields) {
            if (field.type == String::class.java) {
                field.isAccessible = true
                val enVal = field.get(en) as String
                val zhVal = field.get(zh) as String
                assertTrue("EN string ${field.name} should not be blank", enVal.isNotBlank())
                assertTrue("ZH string ${field.name} should not be blank", zhVal.isNotBlank())
            }
        }
        assertNotEquals(zh.settings, en.settings)
        assertNotEquals(zh.mainLabel, en.mainLabel)
        assertEquals("设置", zh.settings)
    }

    @Test
    fun `language codes round-trip and zh is offered`() {
        assertEquals(AppLanguage.ZH, AppLanguage.fromCode("zh"))
        assertEquals(AppLanguage.ZH, AppLanguage.fromCode("ZH"))
        assertEquals(AppLanguage.EN, AppLanguage.fromCode("en"))
        assertEquals("简体中文", AppLanguage.ZH.displayName)
        assertEquals(UiLanguage.ZH, AppLanguage.ZH.ui)
        assertEquals(listOf(AppLanguage.EN, AppLanguage.ZH), AppLanguage.entries.toList())
    }

    @Test
    fun `values and values-zh declare the same string keys`() {
        val resDir = listOf(
            File("src/main/res"),
            File("app/src/main/res"),
        ).firstOrNull { it.isDirectory } ?: return
        fun keys(file: File): Set<String> =
            Regex("<string\\s+name=\"([^\"]+)\"").findAll(file.readText())
                .map { it.groupValues[1] }
                .toSet()
        val en = keys(File(resDir, "values/strings.xml"))
        val zh = keys(File(resDir, "values-zh/strings.xml"))
        assertTrue("values/strings.xml should declare strings", en.isNotEmpty())
        assertEquals("values-zh must declare same keys as values; missing=${en - zh} extra=${zh - en}", en, zh)
    }

    @Test
    fun `UI sources do not use fragile mainLabel string comparison for language detection`() {
        val uiDir = listOf(
            File("src/main/kotlin/com/openmausbot/companion/ui"),
            File("app/src/main/kotlin/com/openmausbot/companion/ui"),
        ).firstOrNull { it.isDirectory } ?: return

        val offenders = uiDir.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .filter { it.readText().contains("mainLabel ==") }
            .map { it.name }
            .toList()

        assertTrue(
            "Found fragile language check using mainLabel == in: $offenders",
            offenders.isEmpty(),
        )
    }
}
