package com.openmausbot.companion.ui

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.exifinterface.media.ExifInterface
import com.openmausbot.companion.R
import com.openmausbot.companion.core.AttachmentPolicy
import com.openmausbot.companion.core.PendingMessageAttachment
import com.openmausbot.companion.core.UiLanguage
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * What the composer decides about attachments, with no Android in it — the
 * rules half of the attachment code `ios/App/ChatView.swift` gained in #695.
 */
object AttachmentImportRules {
    fun tooMany(lang: UiLanguage = UiLanguage.EN): String = lang.pick(
        en = "Send up to ${AttachmentPolicy.MAXIMUM_ITEMS} items at a time.",
        zh = "一次最多发送 ${AttachmentPolicy.MAXIMUM_ITEMS} 个附件。",
    )

    fun unreadable(name: String, lang: UiLanguage = UiLanguage.EN): String = lang.pick(
        en = "OpenMausBot couldn't read $name. Try exporting it to Files first.",
        zh = "OpenMausBot 无法读取$name。请先将它导出到“文件”应用再试。",
    )

    fun unsupported(name: String, lang: UiLanguage = UiLanguage.EN): String = lang.pick(
        en = "$name isn't a supported attachment. Try an image, PDF, text, Word, Excel, or PowerPoint file.",
        zh = "不支持附件$name。请换成图片、PDF、文本、Word、Excel 或 PowerPoint 文件。",
    )

    fun tooLarge(name: String, limitBytes: Int, lang: UiLanguage = UiLanguage.EN): String = lang.pick(
        en = "$name is larger than the ${formatBytes(limitBytes.toLong())} remaining attachment limit.",
        zh = "$name 超过了剩余的附件上限 ${formatBytes(limitBytes.toLong(), lang)}。",
    )

    /** `Photo.jpg` for one, `Photo 2.jpg` for the second of several. */
    fun photoName(index: Int, count: Int, extension: String): String =
        if (count == 1) "Photo.$extension" else "Photo ${index + 1}.$extension"

    fun extensionForImageMime(mime: String): String = when (AttachmentPolicy.normalizedMime(mime)) {
        "image/png" -> "png"
        "image/gif" -> "gif"
        "image/webp" -> "webp"
        else -> "jpg"
    }

    /** Whatever the 50 MB total has left after what is already attached. */
    fun remainingBytes(attached: List<PendingMessageAttachment>): Int =
        max(0, AttachmentPolicy.MAXIMUM_TOTAL_BYTES - attached.sumOf { it.data.size })

    /** The most one more item of this kind may read: its own cap, or the total's remainder. */
    fun readLimit(kind: PendingMessageAttachment.Kind, remainingBytes: Int): Int {
        val itemLimit = when (kind) {
            PendingMessageAttachment.Kind.IMAGE -> AttachmentPolicy.MAXIMUM_IMAGE_BYTES
            PendingMessageAttachment.Kind.FILE -> AttachmentPolicy.MAXIMUM_FILE_BYTES
        }
        return min(itemLimit, remainingBytes)
    }

    fun canAdd(attached: Int, preparing: Boolean, sending: Boolean): Boolean =
        attached < AttachmentPolicy.MAXIMUM_ITEMS && !preparing && !sending

    /** `canSend` in the Swift: text or an attachment, and nothing in flight. */
    fun canSend(draft: String, attached: Int, preparing: Boolean, sending: Boolean, busy: Boolean = false): Boolean =
        (draft.isNotBlank() || attached > 0) && !preparing && !sending

    /** `ByteCountFormatter` with `.file`: KB/MB with one decimal, bytes below a kilobyte. */
    fun formatBytes(bytes: Long, lang: UiLanguage = UiLanguage.EN): String = when {
        bytes < 1_000 -> lang.pick(en = "$bytes bytes", zh = "$bytes 字节")
        bytes < 1_000_000 -> String.format(Locale.ROOT, "%.0f KB", bytes / 1_000.0)
        bytes < 1_000_000_000 -> String.format(Locale.ROOT, "%.1f MB", bytes / 1_000_000.0)
        else -> String.format(Locale.ROOT, "%.2f GB", bytes / 1_000_000_000.0)
    }
}

class AttachmentImportException(message: String) : Exception(message)

/**
 * Reading what the pickers hand back into app-owned bytes. Every read is
 * bounded by what the policy has room for: a provider can lie about a size, so
 * the stream is read one byte past the allowance and refused, never trusted.
 */
object AttachmentImport {
    private const val PHOTO_MAX_PIXELS = 3_072

    /** A document (or an image) from the system file picker. */
    fun readDocument(
        resolver: ContentResolver,
        uri: Uri,
        remainingBytes: Int,
        lang: UiLanguage = UiLanguage.EN,
    ): PendingMessageAttachment {
        val name = safeName(displayName(resolver, uri) ?: lang.pick(en = "that file", zh = "该文件"))
        val mime = AttachmentPolicy.normalizedMime(
            resolver.getType(uri)?.takeIf { it.isNotBlank() && it != "*/*" }
                ?: mimeForName(name)
                ?: "application/octet-stream",
        )
        val kind = AttachmentPolicy.kindForMime(mime) ?: throw AttachmentImportException(AttachmentImportRules.unsupported(name, lang))
        val limit = AttachmentImportRules.readLimit(kind, remainingBytes)
        val data = when (val result = readBounded(resolver, uri, limit)) {
            is BoundedRead.Bytes -> result.data
            BoundedRead.TooLarge -> throw AttachmentImportException(AttachmentImportRules.tooLarge(name, limit, lang))
            BoundedRead.Unreadable -> throw AttachmentImportException(AttachmentImportRules.unreadable(name, lang))
        }
        if (data.isEmpty()) throw AttachmentImportException(AttachmentImportRules.unreadable(name, lang))
        return PendingMessageAttachment(data = data, name = name, mime = mime, kind = kind)
    }

    /**
     * A picture from the photo picker. A supported type within its limit
     * travels as it is; anything else — HEIC, a 40 MB PNG — is re-encoded as
     * JPEG the way the Share target does, so the picker never refuses a photo
     * the computer could have shown.
     */
    fun readPhoto(
        resolver: ContentResolver,
        uri: Uri,
        index: Int,
        count: Int,
        remainingBytes: Int,
        lang: UiLanguage = UiLanguage.EN,
    ): PendingMessageAttachment {
        val label = if (count == 1) lang.pick(en = "that photo", zh = "该照片") else lang.pick(en = "photo ${index + 1}", zh = "第 ${index + 1} 张照片")
        val declared = AttachmentPolicy.normalizedMime(resolver.getType(uri).orEmpty())
        val limit = AttachmentImportRules.readLimit(PendingMessageAttachment.Kind.IMAGE, remainingBytes)
        when (val result = readBounded(resolver, uri, limit)) {
            is BoundedRead.Bytes -> {
                val raw = result.data
                if (raw.isNotEmpty() && declared in AttachmentPolicy.IMAGE_MIME_TYPES) {
                    val extension = AttachmentImportRules.extensionForImageMime(declared)
                    return PendingMessageAttachment(
                        data = raw,
                        name = AttachmentImportRules.photoName(index, count, extension),
                        mime = declared,
                        kind = PendingMessageAttachment.Kind.IMAGE,
                    )
                }
            }
            BoundedRead.Unreadable -> throw AttachmentImportException(AttachmentImportRules.unreadable(label, lang))
            BoundedRead.TooLarge -> Unit
        }
        val jpeg = transcodeJpeg(resolver, uri)
            ?: throw AttachmentImportException(AttachmentImportRules.unsupported(label, lang))
        if (jpeg.size > limit) throw AttachmentImportException(AttachmentImportRules.tooLarge(label, limit, lang))
        return PendingMessageAttachment(
            data = jpeg,
            name = AttachmentImportRules.photoName(index, count, "jpg"),
            mime = "image/jpeg",
            kind = PendingMessageAttachment.Kind.IMAGE,
        )
    }

    private sealed interface BoundedRead {
        data class Bytes(val data: ByteArray) : BoundedRead
        data object TooLarge : BoundedRead
        data object Unreadable : BoundedRead
    }

    private fun readBounded(resolver: ContentResolver, uri: Uri, limit: Int): BoundedRead {
        val input = runCatching { resolver.openInputStream(uri) }.getOrNull() ?: return BoundedRead.Unreadable
        input.use { source ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(64 * 1_024)
            var copied = 0
            while (true) {
                val read = source.read(buffer)
                if (read < 0) break
                if (copied + read > limit) return BoundedRead.TooLarge
                out.write(buffer, 0, read)
                copied += read
            }
            return BoundedRead.Bytes(out.toByteArray())
        }
    }

    private fun transcodeJpeg(resolver: ContentResolver, uri: Uri): ByteArray? {
        fun open(): InputStream? = runCatching { resolver.openInputStream(uri) }.getOrNull()
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        (open() ?: return null).use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / sample > PHOTO_MAX_PIXELS) sample *= 2
        val decoded = open()?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: return null
        val orientation = open()?.use { stream ->
            runCatching {
                ExifInterface(stream).getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL,
                )
            }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL
        val matrix = Matrix()
        val transformApplied = when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> { matrix.setScale(-1f, 1f); true }
            ExifInterface.ORIENTATION_ROTATE_180 -> { matrix.setRotate(180f); true }
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> { matrix.setRotate(180f); matrix.postScale(-1f, 1f); true }
            ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.setRotate(90f); matrix.postScale(-1f, 1f); true }
            ExifInterface.ORIENTATION_ROTATE_90 -> { matrix.setRotate(90f); true }
            ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.setRotate(-90f); matrix.postScale(-1f, 1f); true }
            ExifInterface.ORIENTATION_ROTATE_270 -> { matrix.setRotate(-90f); true }
            else -> false
        }
        val rotated = if (transformApplied) {
            runCatching {
                Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
                    .also { if (it !== decoded) decoded.recycle() }
            }.getOrDefault(decoded)
        } else {
            decoded
        }
        val out = ByteArrayOutputStream()
        val written = rotated.compress(Bitmap.CompressFormat.JPEG, 90, out)
        rotated.recycle()
        return if (written) out.toByteArray() else null
    }

    private fun displayName(resolver: ContentResolver, uri: Uri): String? {
        if (uri.scheme == ContentResolver.SCHEME_FILE) return uri.lastPathSegment
        val cursor = runCatching {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        }.getOrNull()
        cursor?.use {
            if (it.moveToFirst()) {
                val column = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (column >= 0) it.getString(column)?.let { name -> return name }
            }
        }
        return uri.lastPathSegment
    }

    private fun mimeForName(name: String): String? {
        val extension = name.substringAfterLast('.', "").lowercase()
        if (extension.isEmpty()) return null
        return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
            ?: SharePolicy.mimeForExtension(extension)
    }

    private fun safeName(raw: String): String = sanitizePreviewFilename(raw, "file")
}

internal class AttachmentPickers(val photos: () -> Unit, val files: () -> Unit)

/** The phone's own pickers, filling [draft]. */
@Composable
internal fun rememberAttachmentPickers(draft: ChatDraftHolder.Attachments): AttachmentPickers {
    val lang = LocalAppStrings.current.lang
    val resolver = LocalContext.current.contentResolver
    val haptics = rememberHaptics()
    val scope = rememberCoroutineScope()
    // A notification can change owners while the system picker is open.
    // Its result still belongs to the draft that launched it.
    var target by remember { mutableStateOf(draft) }

    fun add(uris: List<Uri>, read: (index: Int, remaining: Int) -> PendingMessageAttachment) {
        val into = target
        if (uris.isEmpty() || into.preparing.value || into.sending.value) return
        val existing = into.items.toList()
        if (uris.size > AttachmentPolicy.MAXIMUM_ITEMS - existing.size) {
            into.error.value = AttachmentImportRules.tooMany(lang)
            return
        }
        into.preparing.value = true
        into.error.value = null
        scope.launch {
            try {
                val imported = mutableListOf<PendingMessageAttachment>()
                for (index in uris.indices) {
                    val remaining = AttachmentImportRules.remainingBytes(existing + imported)
                    val candidate = withContext(Dispatchers.IO) { read(index, remaining) }
                    AttachmentPolicy.validate(existing + imported + candidate)
                    imported += candidate
                }
                into.items += imported
                haptics.play(HapticCue.SELECT)
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                into.error.value = error.message ?: lang.pick(en = "Couldn't add that attachment.", zh = "无法添加该附件。")
            } finally {
                into.preparing.value = false
            }
        }
    }

    val photos = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(AttachmentPolicy.MAXIMUM_ITEMS),
    ) { uris ->
        add(uris) { index, remaining -> AttachmentImport.readPhoto(resolver, uris[index], index, uris.size, remaining, lang) }
    }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        add(uris) { index, remaining -> AttachmentImport.readDocument(resolver, uris[index], remaining, lang) }
    }
    return AttachmentPickers(
        photos = {
            target = draft
            photos.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
        },
        files = {
            target = draft
            files.launch(arrayOf("*/*"))
        },
    )
}

/** What waits above the composer, in a row that scrolls sideways. */
@Composable
internal fun PendingAttachmentRow(
    attachments: List<PendingMessageAttachment>,
    enabled: Boolean,
    onRemove: (PendingMessageAttachment) -> Unit,
    onPreview: (PendingMessageAttachment) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        attachments.forEach { attachment ->
            PendingAttachmentChip(attachment, enabled, onRemove = { onRemove(attachment) }, onPreview = { onPreview(attachment) })
        }
    }
}

/** One attachment waiting above the composer — `PendingAttachmentChip` in `AttachmentViews.swift`. */
@Composable
private fun PendingAttachmentChip(
    attachment: PendingMessageAttachment,
    enabled: Boolean,
    onRemove: () -> Unit,
    onPreview: (() -> Unit)? = null,
) {
    val lang = LocalAppStrings.current.lang
    val outline = secondaryTint.copy(alpha = 0.10f)
    Row(
        modifier = Modifier
            .widthIn(max = 280.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(outline)
            .border(1.dp, outline, RoundedCornerShape(14.dp))
            .then(if (onPreview != null) Modifier.clickable(enabled = enabled, onClick = onPreview) else Modifier)
            .padding(start = 7.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AttachmentThumbnail(attachment)
        Column(modifier = Modifier.weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = attachment.name,
                style = MaterialTheme.typography.labelLarge,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = AttachmentImportRules.formatBytes(attachment.data.size.toLong(), lang),
                style = MaterialTheme.typography.labelSmall,
                color = secondaryTint,
            )
        }
        TouchTarget(
            onClick = onRemove,
            enabled = enabled,
            contentDescription = lang.pick(en = "Remove ${attachment.name}", zh = "移除${attachment.name}"),
        ) {
            Box(
                modifier = Modifier
                    .size(24.dp)
                    .background(secondaryTint.copy(alpha = 0.12f), CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.Filled.Close,
                    contentDescription = null,
                    tint = secondaryTint,
                    modifier = Modifier.size(12.dp),
                )
            }
        }
    }
}

@Composable
private fun AttachmentThumbnail(attachment: PendingMessageAttachment) {
    val shape = RoundedCornerShape(8.dp)
    val bitmap = produceState<ImageBitmap?>(null, attachment.id) {
        if (attachment.kind == PendingMessageAttachment.Kind.IMAGE) {
            value = withContext(Dispatchers.Default) { decodeAttachmentImage(attachment.data, 256) }
        }
    }.value
    if (bitmap != null) {
        Image(
            bitmap = bitmap,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            modifier = Modifier.size(34.dp).clip(shape).semantics { contentDescription = "" },
        )
    } else {
        Box(
            modifier = Modifier
                .size(34.dp)
                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), shape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_attach_file),
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
