package com.openmausbot.companion.ui.spaces

import androidx.compose.ui.graphics.Color
import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.ui.FilePreviewItem
import com.openmausbot.companion.ui.FilePreviewKind
import com.openmausbot.companion.ui.FilePreviewRules
import java.io.File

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
): Result<FilePreviewItem> {
    val filename = File(path).name.ifBlank { path.substringAfterLast('/').substringAfterLast('\\').ifBlank { "file" } }
    if (FilePreviewRules.kind("", filename) == FilePreviewKind.IMAGE) {
        return session.withExternalAgents { fsRaw(path = path, cwd = cwd, machine = machine) }
            .map { dl ->
                FilePreviewItem(
                    file = null,
                    filename = dl.filename,
                    contentType = dl.contentType,
                    data = dl.data,
                    subtitlePath = path,
                )
            }
    }
    val fileRes = session.withExternalAgents { fsFile(path = path, cwd = cwd, machine = machine) }
        .getOrElse { return Result.failure(it) }
    if (!fileRes.binary) {
        return Result.success(
            FilePreviewItem.fromText(
                filename = filename,
                content = fileRes.content,
                contentType = fileRes.mimeType?.takeIf { it.isNotBlank() } ?: "text/plain",
                subtitlePath = fileRes.relativePath?.takeIf { it.isNotBlank() } ?: fileRes.path.ifBlank { path },
                highlightLine = highlightLine,
                truncatedRemote = fileRes.truncated,
                remoteSizeBytes = fileRes.size,
            ),
        )
    }
    return session.withExternalAgents { fsRaw(path = path, cwd = cwd, machine = machine) }
        .map { dl ->
            FilePreviewItem(
                file = null,
                filename = dl.filename,
                contentType = dl.contentType,
                data = dl.data,
                subtitlePath = fileRes.relativePath ?: path,
                remoteSizeBytes = fileRes.size,
            )
        }
        .recoverCatching { err ->
            if (err is APIError) throw err
            throw err
        }
}
