package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Message

/** What one tool step did: its name, input and output. A clipped output is fetched whole when the sheet opens. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ToolDetailSheet(threadId: String, message: Message, onDismiss: () -> Unit) {
    val tool = message.tool ?: return
    val session = LocalCompanion.current.session
    val lang = LocalAppStrings.current.lang
    var fullOutput by remember(message.id) { mutableStateOf<String?>(null) }
    var loading by remember(message.id) { mutableStateOf(tool.clipped == true) }
    LaunchedEffect(message.id, tool.clipped) {
        if (tool.clipped == true) {
            fullOutput = session.fetchToolOutput(threadId, message.id)
            loading = false
        }
    }
    val status = ActivityReceipt.status(tool.ok)
    val output = fullOutput ?: tool.output
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = tool.label ?: tool.name,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = ActivityReceipt.label(status, lang),
                style = MaterialTheme.typography.labelMedium,
                color = if (status == ActivityStatus.ERROR) MaterialTheme.colorScheme.error else secondaryTint,
            )
            tool.problem?.takeIf { status == ActivityStatus.ERROR }?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
            }
            if (tool.label != null && tool.label != tool.name) {
                ToolDetailBlock(lang.pick(en = "Tool", zh = "工具"), tool.name)
            }
            ToolDetailBlock(lang.pick(en = "Input", zh = "输入"), tool.input ?: tool.summary ?: tool.name)
            when {
                !output.isNullOrEmpty() -> ToolDetailBlock(lang.pick(en = "Output", zh = "输出"), output)
                else -> Text(
                    text = when (status) {
                        ActivityStatus.RUNNING -> lang.pick(en = "Waiting for output…", zh = "等待输出…")
                        else -> lang.pick(en = "No output", zh = "没有输出")
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
            }
            if (loading) {
                Text(lang.pick(en = "Loading the full output…", zh = "正在读取完整输出…"), style = MaterialTheme.typography.bodySmall, color = secondaryTint)
            } else if (tool.clipped == true && fullOutput == null) {
                Text(lang.pick(en = "Showing the start only; the full output couldn't be read.", zh = "只显示了开头，完整输出读取失败。"), style = MaterialTheme.typography.bodySmall, color = secondaryTint)
            }
        }
    }
}

@Composable
private fun ToolDetailBlock(title: String, body: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, style = MaterialTheme.typography.labelMedium, color = secondaryTint)
        SelectionContainer {
            Text(
                text = body,
                style = MaterialTheme.typography.bodySmall,
                fontFamily = FontFamily.Monospace,
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 32.dp)
                    .background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(10.dp))
                    .padding(10.dp),
            )
        }
    }
}
