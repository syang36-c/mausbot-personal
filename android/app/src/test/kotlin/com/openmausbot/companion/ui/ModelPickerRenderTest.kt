package com.openmausbot.companion.ui

import com.openmausbot.companion.core.UiLanguage
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import com.openmausbot.companion.core.Instance
import com.openmausbot.companion.core.ModelCatalog
import com.openmausbot.companion.core.ModelOption
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.ProviderSnapshot
import com.openmausbot.companion.storage.AppLanguage
import kotlin.test.Test
import kotlin.test.assertTrue
import org.junit.Rule
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ModelPickerRenderTest {
    @get:Rule
    val compose = createComposeRule()

    private val deepseek = Instance(
        instanceId = "deepseek",
        driverKind = "deepseek",
        displayName = "DeepSeek",
        snapshot = ProviderSnapshot(state = "available"),
        models = ModelCatalog(
            defaultModel = "deepseek/deepseek-v4.1",
            options = listOf(
                ModelOption("deepseek/deepseek-v4.1", "DeepSeek V4.1"),
                ModelOption("deepseek/deepseek-r2", "DeepSeek R2"),
            ),
        ),
    )

    @Test
    fun `the model field keeps its label separate from the selected model`() {
        compose.setContent {
            CompanionTheme(darkTheme = false) {
                ChoicePicker(
                    label = "Model",
                    choices = listOf(VoiceChoice("test-model", "Test Model", null, true)),
                    selected = "test-model",
                    onSelect = {},
                )
            }
        }
        compose.onNodeWithText("Model").assertIsDisplayed()
        compose.onNodeWithText("Test Model").assertIsDisplayed()
    }

    @Test
    fun `the picker lists full model ids without provider badges`() {
        compose.setContent {
            CompanionTheme(darkTheme = false) {
                ModelPickerBody(
                    botBusy = false,
                    savedSelection = ModelSelection("deepseek", "deepseek/deepseek-v4.1"),
                    instances = listOf(deepseek),
                    modelsLoaded = true,
                    lang = UiLanguage.EN,
                    strings = AppStrings.forLanguage(AppLanguage.EN),
                    onSelect = { _, _ -> },
                    onDismiss = {},
                )
            }
        }
        compose.onNodeWithText("DeepSeek").assertIsDisplayed()
        compose.onNodeWithText("deepseek/deepseek-v4.1").assertIsDisplayed()
        compose.onNodeWithText("deepseek/deepseek-r2").assertIsDisplayed()
        // The alias is not what the row shows while a picker is open.
        assertTrue(compose.onAllNodesWithText("DeepSeek V4.1").fetchSemanticsNodes().isEmpty())
        assertTrue(compose.onAllNodesWithText("DeepSeek R2").fetchSemanticsNodes().isEmpty())
        // No provider badge (its fallback initial is a standalone "D") in the header or rows.
        assertTrue(compose.onAllNodesWithText("D").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun `the chat header pill shows the trailing model name and keeps its provider icon`() {
        val scene = WiringScene(language = AppLanguage.EN)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    ModelPickerPill(
                        bot = bot().copy(
                            modelSelection = ModelSelection("deepseek", "deepseek/deepseek-v4.1"),
                        ),
                        onClick = {},
                    )
                }
            }
        }
        compose.onNodeWithText("deepseek-v4.1").assertIsDisplayed()
        assertTrue(compose.onAllNodesWithText("deepseek/deepseek-v4.1").fetchSemanticsNodes().isEmpty())
        // The badge initial for "deepseek" stays on the pill.
        compose.onNodeWithText("D").assertIsDisplayed()
    }

    @Test
    fun `the chat header pill falls back to Model when the model name is blank`() {
        val scene = WiringScene(language = AppLanguage.EN)
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = false) {
                    ModelPickerPill(
                        bot = bot().copy(modelSelection = ModelSelection("deepseek", "")),
                        onClick = {},
                    )
                }
            }
        }
        compose.onNodeWithText("Model").assertIsDisplayed()
    }
}
