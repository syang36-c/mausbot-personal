package com.openmausbot.companion.ui.spaces

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Surface
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.text.TextLayoutResult
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.CompanionTheme
import com.openmausbot.companion.ui.PromptChoices
import com.openmausbot.companion.ui.StatusNote
import java.io.File
import kotlin.test.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w400dp-h890dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PermissionRequestTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>()

    private val request = "要执行这条命令：\n" + (1..24).joinToString("\n") { "cp build/output/file-$it.apk ~/release/ && \\" } + "\nrm -rf ~/release/old"

    private fun show(text: String, dark: Boolean = false) = compose.setContent {
        CompanionTheme(darkTheme = dark) {
            Surface(Modifier.fillMaxSize()) {
                Column {
                    StatusNote(text, failed = false, UiLanguage.ZH)
                    PromptChoices(listOf("1. Yes, proceed", "2. No"), enabled = true, UiLanguage.ZH, onChoose = {}, onCancel = {})
                }
            }
        }
    }

    private fun cutOff(text: String): Boolean {
        val laid = mutableListOf<TextLayoutResult>()
        compose.onNodeWithText(text).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(laid)
        return laid.single().didOverflowHeight
    }

    private fun aLongRequestScrollsToItsEnd(theme: String) {
        show(request, dark = theme == "dark")
        compose.waitForIdle()
        shoot("permission-long-$theme")
        assertFalse(cutOff(request))
        compose.onNodeWithText("下面还有，往下滑看完整").assertIsDisplayed()
        compose.onNodeWithText("2. No").assertIsDisplayed()
        repeat(4) { compose.onNodeWithText(request).performTouchInput { swipeUp() } }
        compose.waitForIdle()
        compose.onNodeWithText("下面还有，往下滑看完整").assertDoesNotExist()
        shoot("permission-end-$theme")
    }

    @Test
    fun aLongRequestScrollsToItsEnd() = aLongRequestScrollsToItsEnd("light")

    @Test
    fun aLongRequestScrollsToItsEndInTheDark() = aLongRequestScrollsToItsEnd("dark")

    @Test
    fun aShortRequestShowsWhole() {
        val short = "要执行这条命令：\ngit push origin main\n把分支推上去"
        show(short)
        assertFalse(cutOff(short))
        compose.onNodeWithText("下面还有，往下滑看完整").assertDoesNotExist()
    }

    private fun shoot(name: String) = compose.runOnIdle {
        val decor = compose.activity.window.decorView
        val bitmap = Bitmap.createBitmap(decor.width, decor.height, Bitmap.Config.ARGB_8888)
        decor.draw(Canvas(bitmap))
        val file = File("build/outputs/session-screenshots/$name.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }
}
