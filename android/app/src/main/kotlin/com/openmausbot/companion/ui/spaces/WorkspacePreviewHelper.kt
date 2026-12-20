package com.openmausbot.companion.ui.spaces

import androidx.compose.ui.graphics.Color
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.ui.FilePreviewItem
import com.openmausbot.companion.ui.FilePreviewKind
import com.openmausbot.companion.ui.FilePreviewRules
import com.openmausbot.companion.ui.PreviewSource
import com.openmausbot.companion.ui.WorkspaceFile

internal val WORKSPACE_COLORS = mapOf(
    "ansi6" to Color(0xFF22A99A),
    "ansi3" to Color(0xFFE3814F),
    "ansi4" to Color(0xFF5B8DEF),
    "ansi5" to Color(0xFF8B7CF6),
    "ansi2" to Color(0xFF3FAE6A),
    "ansi1" to Color(0xFFD9649A),
)

internal fun workspaceAccentColor(raw: String): Color {
    WORKSPACE_COLORS[raw]?.let { return it }
    if (raw.startsWith("#")) {
        runCatching { return Color(android.graphics.Color.parseColor(raw)) }
    }
    return WORKSPACE_COLORS.getValue("ansi6")
}

internal suspend fun loadWorkspaceFilePreview(
    session: Session,
    path: String,
    cwd: String? = null,
    machine: String? = null,
    highlightLine: Int? = null,
): Result<FilePreviewItem> = session.withExternalAgents {
    val filename = Spaces.leafName(path).ifBlank { "file" }
    val image = FilePreviewRules.kind("", filename) == FilePreviewKind.IMAGE
    val preview = if (image) null else fsFile(path = path, cwd = cwd, machine = machine)
    if (preview != null && !preview.binary) {
        FilePreviewItem.fromText(
            filename = filename,
            content = preview.content,
            contentType = preview.mimeType?.takeIf { it.isNotBlank() } ?: "text/plain",
            subtitlePath = preview.relativePath?.takeIf { it.isNotBlank() } ?: preview.path.ifBlank { path },
            highlightLine = highlightLine,
            source = if (preview.truncated) WorkspaceFile(path, cwd, machine, connection.id) else PreviewSource.Complete,
            remoteSizeBytes = preview.size,
        )
    } else {
        val dl = fsRaw(path = path, cwd = cwd, machine = machine)
        val detected = FilePreviewRules.kind(dl.contentType, dl.filename)
        FilePreviewItem(
            file = null,
            filename = dl.filename,
            contentType = dl.contentType,
            data = dl.data,
            subtitlePath = preview?.relativePath ?: path,
            forceKind = if (image || detected == FilePreviewKind.IMAGE) null else FilePreviewKind.OTHER,
            remoteSizeBytes = preview?.size,
        )
    }
}

internal suspend fun Session.loadFullFile(source: WorkspaceFile): Result<ByteArray> = withExternalAgents {
    check(connection.id == source.connectionId) { "Reconnect to the original computer and try again." }
    fsRaw(path = source.path, cwd = source.cwd, machine = source.machine).data
}
