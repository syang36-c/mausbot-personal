package com.openmausbot.companion.ui.spaces

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.FsEntry
import com.openmausbot.companion.core.FsResolved
import com.openmausbot.companion.core.FsTreeResponse
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.AttachmentImportRules
import com.openmausbot.companion.ui.CenteredStatus
import com.openmausbot.companion.ui.FilePreviewItem
import com.openmausbot.companion.ui.FilePreviewKind
import com.openmausbot.companion.ui.FilePreviewRules
import com.openmausbot.companion.ui.InlineError
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.LocalCompanion
import com.openmausbot.companion.ui.RemoteImage
import com.openmausbot.companion.ui.ScreenHeader
import com.openmausbot.companion.ui.secondaryTint
import java.util.UUID
import kotlinx.coroutines.launch

/** A folder on one of the computer's machines that a message links to. */
internal data class LinkedFolder(val path: String, val machine: String?)

internal fun FsResolved.folder() = LinkedFolder(absolutePath, machine.ifBlank { null })

internal fun pathNotFound(path: String, lang: UiLanguage): String =
    lang.pick(en = "${Spaces.leafName(path)} isn't on the computer.", zh = "电脑上找不到 ${Spaces.leafName(path)}")

internal fun cannotOpen(path: String, error: Throwable, lang: UiLanguage): String =
    if (error is APIError.Status) lang.pick(en = "${Spaces.leafName(path)} can't be opened.", zh = "打不开 ${Spaces.leafName(path)}")
    else (error as? APIError)?.message(lang) ?: error.message.orEmpty()

/** What is in [folder]. A window over the conversation; Back goes up to [folder], then out. */
@Composable
internal fun FolderPage(folder: LinkedFolder, onBack: () -> Unit, onPreview: (FilePreviewItem) -> Unit) {
    val session = LocalCompanion.current.session
    val lang = LocalAppStrings.current.lang
    val scope = rememberCoroutineScope()
    val visit = remember { UUID.randomUUID().toString() }
    var at by remember { mutableStateOf("") }
    var tree by remember(at) { mutableStateOf<FsTreeResponse?>(null) }
    var failure by remember(at) { mutableStateOf<String?>(null) }
    var fileError by remember(at) { mutableStateOf<String?>(null) }
    var opening by remember { mutableStateOf(false) }
    val name = Spaces.leafName(at.ifEmpty { folder.path }).ifBlank { folder.path }
    LaunchedEffect(at) {
        session.withExternalAgents { fsTree(folder.path, at, folder.machine) }
            .onSuccess { tree = it }
            .onFailure { failure = cannotOpen(name, it, lang) }
    }

    fun open(entry: FsEntry) {
        if (entry.isDir) {
            at = entry.path
            return
        }
        if (opening) return
        opening = true
        fileError = null
        scope.launch {
            loadWorkspaceFilePreview(session, entry.path, folder.path, folder.machine)
                .onSuccess(onPreview)
                .onFailure { fileError = cannotOpen(entry.name, it, lang) }
            opening = false
        }
    }

    val back = { if (at.isEmpty()) onBack() else at = at.substringBeforeLast('/', "") }
    Dialog(
        onDismissRequest = back,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Surface(modifier = Modifier.fillMaxSize()) {
            Column(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
                ScreenHeader(title = name, onBack = back) {
                    if (opening) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                }
                fileError?.let { InlineError(it) { fileError = null } }
                val shown = tree
                if (shown == null) {
                    CenteredStatus(failure)
                    return@Column
                }
                val entries = shown.entries.sortedBy { it.name.lowercase() }
                val (folders, files) = entries.partition { it.isDir }
                val (pictures, others) = files.partition { FilePreviewRules.kind("", it.name) == FilePreviewKind.IMAGE }
                val wholeRow: (FsEntry) -> GridItemSpan = { GridItemSpan(PICTURES_IN_A_ROW) }
                val note = when {
                    entries.isEmpty() -> lang.pick(en = "This folder is empty.", zh = "这个文件夹是空的")
                    shown.truncated -> lang.pick(en = "Only the first ${entries.size} are shown.", zh = "东西太多，只列出前 ${entries.size} 个")
                    else -> null
                }
                LazyVerticalGrid(
                    columns = GridCells.Fixed(PICTURES_IN_A_ROW),
                    contentPadding = PaddingValues(vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    items(folders, key = { it.path }, span = { wholeRow(it) }) { FsEntryRow(it) { open(it) } }
                    items(pictures, key = { it.path }) { entry ->
                        val column = pictures.indexOf(entry) % PICTURES_IN_A_ROW
                        RemoteImage(
                            source = entry,
                            name = entry.name,
                            foreground = MaterialTheme.colorScheme.onSurface,
                            load = { session.folderFile(visit, folder.path, entry.path, folder.machine) },
                            onOpen = { file ->
                                onPreview(FilePreviewItem(file = null, filename = file.filename, contentType = file.contentType, data = file.data))
                            },
                            modifier = Modifier.padding(
                                start = if (column == 0) 16.dp else 4.dp,
                                end = if (column == PICTURES_IN_A_ROW - 1) 16.dp else 4.dp,
                                bottom = 4.dp,
                            ),
                            caption = listOfNotNull(entry.name, entry.size?.let { AttachmentImportRules.formatBytes(it, lang).replace(' ', '\u00A0') }).joinToString(" · "),
                        )
                    }
                    items(others, key = { it.path }, span = { wholeRow(it) }) { FsEntryRow(it) { open(it) } }
                    if (note != null) {
                        item(span = { GridItemSpan(PICTURES_IN_A_ROW) }) {
                            Text(note, style = MaterialTheme.typography.bodySmall, color = secondaryTint, modifier = Modifier.padding(16.dp))
                        }
                    }
                }
            }
        }
    }
}

private const val PICTURES_IN_A_ROW = 2
