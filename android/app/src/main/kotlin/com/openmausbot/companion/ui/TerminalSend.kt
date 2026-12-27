package com.openmausbot.companion.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.ExternalAgentDetail
import com.openmausbot.companion.core.UiLanguage

/** Whether typed text answers what the terminal asks: it waits for an answer, and the person has the question in view. */
internal fun answersPrompt(detail: ExternalAgentDetail?, attention: String?, screenShown: Boolean): Boolean =
    attention == "blocked" && detail?.agent?.attention == "blocked" &&
        (detail.choices.isNotEmpty() || (screenShown && !detail.screenText.isNullOrBlank()))

/** How a working program is made to read a message at once, in words; null for one that has no way. As in `read-now.ts`. */
internal fun readNowWords(program: String, lang: UiLanguage): Pair<String, String>? = when (program) {
    "claude" -> lang.pick(en = "Read now", zh = "让它马上读") to
        lang.pick(en = "Moves a running command to the background and reads this first", zh = "正在跑的命令转到后台，它先读这条")
    "codex" -> lang.pick(en = "Interrupt and read now", zh = "打断它，马上读") to
        lang.pick(en = "Stops what it is doing, then reads this", zh = "它正在做的事会停下，先读这条")
    "antigravity" -> lang.pick(en = "Read after this step", zh = "做完这一步就读") to
        lang.pick(en = "Does not interrupt what it is doing", zh = "不会打断它正在做的事")
    else -> null
}

/** The oldest message a working terminal has not read, and the way to have it read at once. */
@Composable
internal fun UnreadMessageRow(text: String, words: Pair<String, String>?, enabled: Boolean, lang: UiLanguage, onReadNow: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 12.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(modifier = Modifier.weight(1f).padding(vertical = 4.dp)) {
            Text(
                lang.pick(en = "Not read yet: $text", zh = "还没读到：$text"),
                style = MaterialTheme.typography.bodyMedium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (words != null) Text(words.second, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
        }
        if (words != null) TextButton(onClick = onReadNow, enabled = enabled) { Text(words.first) }
    }
}

/** What a prompt or an open menu offers; [onCancel] is absent where no keys can be pressed. */
@Composable
internal fun PromptChoices(choices: List<String>, enabled: Boolean, lang: UiLanguage, onChoose: (String) -> Unit, onCancel: (() -> Unit)?) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(max = 360.dp)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        choices.forEach { choice ->
            OutlinedButton(onClick = { onChoose(choice) }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                Text(choice, modifier = Modifier.fillMaxWidth())
            }
        }
        if (onCancel != null) {
            TextButton(onClick = onCancel, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                Text(lang.pick(en = "Cancel", zh = "取消"))
            }
        }
    }
}

/** What a terminal waits for the person to allow, or why it failed: all of it, so nothing is agreed to unseen. */
@Composable
internal fun StatusNote(text: String, failed: Boolean, lang: UiLanguage) {
    Surface(
        color = (if (failed) MaterialTheme.colorScheme.errorContainer else AppColors.status.warningContainer).copy(alpha = 0.72f),
        contentColor = if (failed) MaterialTheme.colorScheme.onErrorContainer else AppColors.status.onWarningContainer,
        shape = RoundedCornerShape(10.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        val scroll = rememberScrollState()
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
            Text(text, style = MaterialTheme.typography.bodySmall, modifier = Modifier.heightIn(max = 220.dp).verticalScroll(scroll))
            if (scroll.canScrollForward) {
                Text(
                    lang.pick(en = "There is more; scroll down to read it all", zh = "下面还有，往下滑看完整"),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
        }
    }
}
