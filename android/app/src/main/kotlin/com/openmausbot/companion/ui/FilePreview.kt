package com.openmausbot.companion.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipDescription
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.os.Build
import android.os.PersistableBundle
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import com.openmausbot.companion.core.DownloadedFile
import com.openmausbot.companion.core.LocalMessageLink
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.files.CodeDocumentView
import com.openmausbot.companion.ui.files.UnifiedDiffView
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.roundToInt
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** How a downloaded or workspace file is shown. */
enum class FilePreviewKind {
    /** Full-window, zoomable image preview. */
    IMAGE,
    /** Rendered in the app, the way a bot reply is. */
    MARKDOWN,
    /** Unified patch / git diff viewer. */
    DIFF,
    /** Line-numbered, syntax-highlighted code/structured text. */
    CODE,
    /** Plain readable text or logs. */
    TEXT,
    /** Handed to whatever app opens it — Android's Quick Look. */
    OTHER,
}

object FilePreviewRules {
    /** iOS reads 2 MB of a text file into the preview and says so. */
    const val TEXT_LIMIT_BYTES: Int = 2 * 1_024 * 1_024
    const val TRUNCATED_NOTE: String = "\n\n— Preview truncated. Share or open the file to read the rest. —"

    val IMAGE_EXTENSIONS: Set<String> = setOf("png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "heic", "avif")
    val DIFF_EXTENSIONS: Set<String> = setOf("diff", "patch")
    val CODE_EXTENSIONS: Set<String> = setOf(
        "json", "xml", "yaml", "yml", "toml", "ini", "cfg", "conf", "csv", "tsv",
        "html", "htm", "css", "scss", "less", "svg",
        "kt", "kts", "java", "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs",
        "c", "cc", "cpp", "h", "hpp", "cs", "swift", "sh", "bash", "zsh", "ps1", "sql",
        "vue", "svelte", "php", "r", "dart", "lua", "pl", "ex", "exs", "clj", "scala",
        "gradle", "properties", "env", "tf", "hcl", "proto", "graphql", "gql",
    )
    val CODE_BASENAMES: Set<String> = setOf(
        "makefile", "dockerfile", "cmakelists.txt", "gemfile", "rakefile",
        "procfile", ".gitignore", ".gitattributes", ".editorconfig", ".env",
    )

    fun truncatedNote(lang: UiLanguage): String = lang.pick(
        en = TRUNCATED_NOTE,
        zh = "\n\n— 预览已截断，请分享或用其他应用打开以查看全部内容。 —",
    )

    fun kind(contentType: String, filename: String): FilePreviewKind {
        val mime = contentType.substringBefore(';').trim().lowercase(Locale.ROOT)
        val base = filename.substringAfterLast('/').substringAfterLast('\\').lowercase(Locale.ROOT)
        val suffix = base.substringAfterLast('.', "")
        if (mime.startsWith("image/") && mime != "image/svg+xml" || suffix in IMAGE_EXTENSIONS) {
            return FilePreviewKind.IMAGE
        }
        if (mime == "text/markdown" || suffix == "md" || suffix == "markdown" || suffix == "mdx") {
            return FilePreviewKind.MARKDOWN
        }
        if (mime == "text/x-diff" || mime == "text/x-patch" || suffix in DIFF_EXTENSIONS) {
            return FilePreviewKind.DIFF
        }
        if (
            mime == "application/json" ||
            mime == "text/csv" ||
            mime == "text/tab-separated-values" ||
            mime == "application/xml" ||
            mime == "text/xml" ||
            mime == "application/javascript" ||
            mime == "text/javascript" ||
            mime == "application/typescript" ||
            mime == "application/x-yaml" ||
            mime == "text/html" ||
            mime == "image/svg+xml" ||
            suffix in CODE_EXTENSIONS ||
            base in CODE_BASENAMES
        ) {
            return FilePreviewKind.CODE
        }
        if (mime.startsWith("text/") || suffix in setOf("txt", "log", "rtf")) {
            return FilePreviewKind.TEXT
        }
        return FilePreviewKind.OTHER
    }

    fun text(data: ByteArray, lang: UiLanguage? = null): String {
        val visible = if (data.size > TEXT_LIMIT_BYTES) data.copyOf(TEXT_LIMIT_BYTES) else data
        val decoded = visible.toString(Charsets.UTF_8)
        val note = lang?.let(::truncatedNote) ?: TRUNCATED_NOTE
        return if (data.size > TEXT_LIMIT_BYTES) decoded + note else decoded
    }

    /** The name a bot's link points at, for the "Opening…" line. */
    fun nameForOpening(path: String): String =
        path.split('/', '\\').lastOrNull { it.isNotEmpty() }?.take(180) ?: "file"

    fun noViewer(filename: String, lang: UiLanguage = UiLanguage.EN): String = lang.pick(
        en = "No app on this phone can open $filename.",
        zh = "此手机上没有可打开 $filename 的应用。",
    )
}

/** Bounds shared by sent-image thumbnails, full-screen previews, and screenshots. */
object AttachmentImageRules {
    const val THUMBNAIL_EDGE: Int = 768
    const val FULL_SCREEN_EDGE: Int = 3_072
    const val LEGACY_INTERMEDIATE_PIXELS: Long = 12_000_000
    const val LEGACY_NEAR_TARGET_MAX_PIXELS: Long = 14_000_000

    /** Largest power-of-two sample whose decoded edge still reaches the requested size. */
    fun sampleSize(width: Int, height: Int, maximumEdge: Int): Int {
        if (width <= 0 || height <= 0 || maximumEdge <= 0) return 1
        var sample = 1
        val sourceEdge = max(width, height)
        while (sample <= Int.MAX_VALUE / 2) {
            val next = sample * 2
            if (sourceEdge / next < maximumEdge) break
            sample = next
        }
        return sample
    }

    /**
     * Android 8 must decode through BitmapFactory. Keep its intermediate under
     * a fixed pixel budget even when that requires one additional power-of-two
     * sample and a modest undershoot; a bounded sharp bitmap beats an OOM.
     */
    fun legacySampleSize(
        width: Int,
        height: Int,
        maximumEdge: Int,
        maximumPixels: Long = LEGACY_INTERMEDIATE_PIXELS,
    ): Int {
        if (width <= 0 || height <= 0 || maximumEdge <= 0 || maximumPixels <= 0) return 1
        var sample = sampleSize(width, height, maximumEdge)
        while (sample <= Int.MAX_VALUE / 2) {
            val pixels = sampledPixels(width, height, sample)
            val sampledEdge = max(sampledDimension(width, sample), sampledDimension(height, sample))
            val nearTarget = sampledEdge.toLong() * 4L <= maximumEdge.toLong() * 5L
            val budget = if (nearTarget) {
                maxOf(maximumPixels, LEGACY_NEAR_TARGET_MAX_PIXELS)
            } else {
                maximumPixels
            }
            if (pixels <= budget) break
            sample *= 2
        }
        return sample
    }

    private fun sampledDimension(value: Int, sample: Int): Int {
        val divisor = sample.toLong().coerceAtLeast(1)
        return ((value.toLong() + divisor - 1) / divisor).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
    }

    private fun sampledPixels(width: Int, height: Int, sample: Int): Long {
        return sampledDimension(width, sample).toLong() * sampledDimension(height, sample).toLong()
    }

    fun targetSize(width: Int, height: Int, maximumEdge: Int): IntSize {
        if (width <= 0 || height <= 0 || maximumEdge <= 0) return IntSize.Zero
        val scale = minOf(1f, maximumEdge.toFloat() / max(width, height).toFloat())
        return IntSize(
            (width * scale).roundToInt().coerceAtLeast(1),
            (height * scale).roundToInt().coerceAtLeast(1),
        )
    }
}

/** Decode budget for a screen frame, derived from its rendered width and aspect. */
object ScreenShotImageRules {
    private const val MAXIMUM_EDGE = 4_096

    fun maximumEdge(renderedWidthPixels: Int, sourceWidth: Int, sourceHeight: Int): Int {
        if (renderedWidthPixels <= 0 || sourceWidth <= 0 || sourceHeight <= 0) return 1
        val targetWidth = minOf(renderedWidthPixels, sourceWidth)
        val targetHeight = targetWidth.toFloat() * sourceHeight.toFloat() / sourceWidth.toFloat()
        return max(targetWidth.toFloat(), targetHeight).roundToInt().coerceIn(1, MAXIMUM_EDGE)
    }
}

/** Decode untrusted remote pixels off the main thread, at a bounded display size. */
internal fun decodeAttachmentImage(data: ByteArray, maximumEdge: Int): ImageBitmap? {
    if (data.isEmpty()) return null
    return try {
        val bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(data))) { decoder, info, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                val target = AttachmentImageRules.targetSize(info.size.width, info.size.height, maximumEdge)
                decoder.setTargetSize(target.width, target.height)
            }
        } else {
            decodeLegacyOrientedBitmap(data, maximumEdge)
        }
        bitmap?.asImageBitmap()
    } catch (_: OutOfMemoryError) {
        null
    } catch (_: Exception) {
        null
    }
}

/** Read the frame's source aspect first, then spend pixels on its actual on-screen width. */
internal fun decodeScreenShotImage(data: ByteArray, renderedWidthPixels: Int): ImageBitmap? {
    if (data.isEmpty()) return null
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val orientation = runCatching {
        ExifInterface(data.inputStream()).getAttributeInt(
            ExifInterface.TAG_ORIENTATION,
            ExifInterface.ORIENTATION_NORMAL,
        )
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
    val swapsAxes = orientation in setOf(
        ExifInterface.ORIENTATION_TRANSPOSE,
        ExifInterface.ORIENTATION_ROTATE_90,
        ExifInterface.ORIENTATION_TRANSVERSE,
        ExifInterface.ORIENTATION_ROTATE_270,
    )
    val displayWidth = if (swapsAxes) bounds.outHeight else bounds.outWidth
    val displayHeight = if (swapsAxes) bounds.outWidth else bounds.outHeight
    return decodeAttachmentImage(
        data,
        ScreenShotImageRules.maximumEdge(renderedWidthPixels, displayWidth, displayHeight),
    )
}

/** BitmapFactory ignores EXIF orientation on Android 8; repair those devices explicitly. */
private fun decodeLegacyOrientedBitmap(data: ByteArray, maximumEdge: Int): android.graphics.Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(data, 0, data.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val bitmap = BitmapFactory.decodeByteArray(
        data,
        0,
        data.size,
        BitmapFactory.Options().apply {
            inSampleSize = AttachmentImageRules.legacySampleSize(
                bounds.outWidth,
                bounds.outHeight,
                maximumEdge,
            )
        },
    ) ?: return null
    val orientation = runCatching {
        ExifInterface(data.inputStream()).getAttributeInt(
            ExifInterface.TAG_ORIENTATION,
            ExifInterface.ORIENTATION_NORMAL,
        )
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL)
    val matrix = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> { setRotate(180f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(-90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(-90f)
        }
    }
    val oriented = if (
        orientation == ExifInterface.ORIENTATION_NORMAL ||
        orientation == ExifInterface.ORIENTATION_UNDEFINED
    ) {
        bitmap
    } else {
        android.graphics.Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
            .also { if (it !== bitmap) bitmap.recycle() }
    }
    val target = AttachmentImageRules.targetSize(oriented.width, oriented.height, maximumEdge)
    if (target.width == oriented.width && target.height == oriented.height) return oriented
    return android.graphics.Bitmap.createScaledBitmap(oriented, target.width, target.height, true)
        .also { if (it !== oriented) oriented.recycle() }
}

/** A downloaded or in-memory workspace file ready to preview, copy, share, or open. */
class FilePreviewItem(
    val file: File?,
    val filename: String,
    val contentType: String,
    val data: ByteArray,
    val subtitlePath: String? = null,
    val highlightLine: Int? = null,
    val diffStats: Pair<Int, Int>? = null,
    val forceKind: FilePreviewKind? = null,
    val truncatedRemote: Boolean = false,
    val remoteSizeBytes: Long? = null,
) {
    val kind: FilePreviewKind get() = forceKind ?: FilePreviewRules.kind(contentType, filename)

    companion object {
        fun fromText(
            filename: String,
            content: String,
            contentType: String = "text/plain",
            subtitlePath: String? = null,
            highlightLine: Int? = null,
            diffStats: Pair<Int, Int>? = null,
            forceKind: FilePreviewKind? = null,
            truncatedRemote: Boolean = false,
            remoteSizeBytes: Long? = null,
        ): FilePreviewItem = FilePreviewItem(
            file = null,
            filename = sanitizePreviewFilename(filename, "file.txt"),
            contentType = contentType,
            data = content.toByteArray(Charsets.UTF_8),
            subtitlePath = subtitlePath,
            highlightLine = highlightLine,
            diffStats = diffStats,
            forceKind = forceKind,
            truncatedRemote = truncatedRemote,
            remoteSizeBytes = remoteSizeBytes,
        )
    }
}

/**
 * Where downloaded files live while they are on screen: one directory per
 * download under the app's cache, reachable through the FileProvider so a
 * viewer app can read exactly that file and nothing else.
 */
class FilePreviews(private val context: Context) {
    private val root: File get() = File(context.cacheDir, ROOT)
    private val lock = Any()
    private var current: File? = null
    private var generation: Long = 0

    /** Register synchronously before cancelling the previous coroutine. */
    fun beginRequest(): Long = synchronized(lock) { ++generation }

    suspend fun store(download: DownloadedFile, requestGeneration: Long): FilePreviewItem? {
        staleCleanupComplete.await()
        if (!isCurrent(requestGeneration)) return null
        val directory = File(root, UUID.randomUUID().toString()).apply { mkdirs() }
        val file = File(directory, download.filename)
        try {
            file.writeBytes(download.data)
        } catch (error: Throwable) {
            directory.deleteRecursively()
            throw error
        }
        var replaced: File? = null
        val accepted = synchronized(lock) {
            if (requestGeneration != generation) return@synchronized false
            replaced = current
            current = directory
            true
        }
        if (!accepted) {
            directory.deleteRecursively()
            return null
        }
        replaced?.deleteRecursively()
        return FilePreviewItem(file, download.filename, download.contentType, download.data)
    }

    /** Materialize an in-memory workspace preview onto cache disk before sharing or opening externally. */
    private suspend fun materializeFile(item: FilePreviewItem, overrideBytes: ByteArray? = null): File {
        if (overrideBytes == null) {
            item.file?.takeIf { it.exists() }?.let { return it }
        }
        staleCleanupComplete.await()
        val bytes = overrideBytes ?: item.data
        val directory = File(root, UUID.randomUUID().toString()).apply { mkdirs() }
        val target = File(directory, sanitizePreviewFilename(item.filename, "file"))
        try {
            target.writeBytes(bytes)
        } catch (error: Throwable) {
            directory.deleteRecursively()
            throw error
        }
        var replaced: File? = null
        synchronized(lock) {
            replaced = current
            current = directory
        }
        replaced?.deleteRecursively()
        return target
    }

    fun isCurrent(requestGeneration: Long): Boolean = synchronized(lock) { requestGeneration == generation }

    fun invalidateCurrent() {
        val discarded = synchronized(lock) {
            ++generation
            current.also { current = null }
        } ?: return
        cleanupScope.launch { discarded.deleteRecursively() }
    }

    fun dismiss(item: FilePreviewItem) {
        val directory = item.file?.parentFile ?: return
        synchronized(lock) {
            if (current == directory) current = null
        }
        directory.deleteRecursively()
    }

    /** Hand the file to the system. Returns the sentence to show when nothing will take it. */
    suspend fun openWithSystem(
        item: FilePreviewItem,
        lang: UiLanguage = UiLanguage.EN,
        overrideBytes: ByteArray? = null,
    ): String? {
        val uri = try {
            withContext(Dispatchers.IO) { contentUri(item, overrideBytes) }
        } catch (_: IOException) {
            return lang.pick(en = "Couldn't prepare ${item.filename} for opening.", zh = "无法准备打开 ${item.filename}。")
        }
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, item.contentType)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return launchChooser(intent, item.filename, FilePreviewRules.noViewer(item.filename, lang))
    }

    /** Share only the private content URI; neither the computer path nor its bearer token leaves the app. */
    suspend fun share(
        item: FilePreviewItem,
        lang: UiLanguage = UiLanguage.EN,
        overrideBytes: ByteArray? = null,
    ): String? {
        val uri = try {
            withContext(Dispatchers.IO) { contentUri(item, overrideBytes) }
        } catch (_: IOException) {
            return lang.pick(en = "Couldn't prepare ${item.filename} for sharing.", zh = "无法准备分享 ${item.filename}。")
        }
        val intent = Intent(Intent.ACTION_SEND)
            .setType(item.contentType)
            .putExtra(Intent.EXTRA_STREAM, uri)
            .putExtra(Intent.EXTRA_TITLE, item.filename)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        return launchChooser(
            intent,
            lang.pick(en = "Share ${item.filename}", zh = "分享 ${item.filename}"),
            lang.pick(
                en = "No app on this phone can share ${item.filename}.",
                zh = "此手机上没有可分享 ${item.filename} 的应用。",
            ),
        )
    }

    private suspend fun contentUri(item: FilePreviewItem, overrideBytes: ByteArray? = null) =
        FileProvider.getUriForFile(context, "${context.packageName}.$AUTHORITY_SUFFIX", materializeFile(item, overrideBytes))

    private fun launchChooser(intent: Intent, title: String, failure: String): String? {
        val chooser = Intent.createChooser(intent, title).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        if (context !is android.app.Activity) chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return try {
            context.startActivity(chooser)
            null
        } catch (_: ActivityNotFoundException) {
            failure
        } catch (_: SecurityException) {
            failure
        }
    }

    companion object {
        const val ROOT = "file-previews"
        const val AUTHORITY_SUFFIX = "transcripts"
        private val staleCleanupStarted = AtomicBoolean(false)
        private val staleCleanupComplete = CompletableDeferred<Unit>()
        private val cleanupScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

        /** One cleanup per process; stores share its barrier across instances. */
        fun startStaleCleanup(context: Context, scope: CoroutineScope) {
            if (!staleCleanupStarted.compareAndSet(false, true)) return
            val job = scope.launch(Dispatchers.IO) {
                File(context.cacheDir, ROOT).deleteRecursively()
            }
            job.invokeOnCompletion { staleCleanupComplete.complete(Unit) }
        }
    }
}

/** One native, full-window home for an image, code/diff file, markdown document, or downloaded file. */
@Composable
internal fun FilePreviewSheet(
    item: FilePreviewItem,
    onDismiss: () -> Unit,
    onShare: (suspend () -> String?)? = null,
    onOpen: (suspend () -> String?)? = null,
    onLoadFullBytes: (suspend () -> ByteArray?)? = null,
    onOpenComputerLink: ((String) -> Unit)? = null,
) {
    val cacheKey = item.file?.absolutePath ?: "${item.subtitlePath ?: item.filename}:${item.data.size}"
    var loadedFullItem by remember(cacheKey) { mutableStateOf<FilePreviewItem?>(null) }
    val activeItem = loadedFullItem ?: item
    var actionError by remember(cacheKey) { mutableStateOf<String?>(null) }
    var savedNotice by remember(cacheKey) { mutableStateOf<String?>(null) }
    var loadingFull by remember(cacheKey) { mutableStateOf(false) }
    var saving by remember(cacheKey) { mutableStateOf(false) }
    var softWrap by remember(cacheKey, activeItem.kind) {
        mutableStateOf(activeItem.kind == FilePreviewKind.TEXT)
    }
    var markdownRaw by remember(cacheKey) { mutableStateOf(false) }
    var copied by remember(cacheKey) { mutableStateOf(false) }
    val context = LocalContext.current
    val uriHandler = LocalUriHandler.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    val strings = LocalAppStrings.current
    val lang = strings.lang
    val ext = remember(activeItem.filename) { activeItem.filename.substringAfterLast('.', "").lowercase(Locale.ROOT) }
    val textContent = remember(cacheKey, loadedFullItem, activeItem.kind, lang) {
        when (activeItem.kind) {
            FilePreviewKind.MARKDOWN, FilePreviewKind.DIFF, FilePreviewKind.CODE, FilePreviewKind.TEXT ->
                FilePreviewRules.text(activeItem.data, lang)
            FilePreviewKind.IMAGE, FilePreviewKind.OTHER -> null
        }
    }

    val createDocumentLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument(activeItem.contentType.ifBlank { "application/octet-stream" }),
    ) { destUri ->
        if (destUri == null) return@rememberLauncherForActivityResult
        scope.launch {
            saving = true
            savedNotice = null
            actionError = null
            try {
                val bytes = if (activeItem.truncatedRemote && onLoadFullBytes != null) {
                    onLoadFullBytes() ?: activeItem.data
                } else {
                    activeItem.data
                }
                withContext(Dispatchers.IO) {
                    context.contentResolver.openOutputStream(destUri)?.use { out ->
                        out.write(bytes)
                        out.flush()
                    } ?: throw IOException("Output stream unavailable")
                }
                savedNotice = lang.pick(en = "Saved ${activeItem.filename}", zh = "已保存 ${activeItem.filename}")
            } catch (err: Throwable) {
                actionError = err.message ?: lang.pick(en = "Couldn't save file.", zh = "保存文件失败。")
            } finally {
                saving = false
            }
        }
    }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1_500)
            copied = false
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
            Column(modifier = Modifier.fillMaxSize().systemBarsPadding()) {
                // Compact top bar: Close + filename/subtitle + view mode chip
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp)
                        .padding(horizontal = 6.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    IconButton(onClick = onDismiss) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = strings.closeLabel,
                        )
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = item.filename,
                                style = MaterialTheme.typography.titleMedium,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                            )
                            item.diffStats?.let { (additions, deletions) ->
                                Row(
                                    modifier = Modifier
                                        .background(secondaryTint.copy(alpha = 0.12f), CircleShape)
                                        .padding(horizontal = 7.dp, vertical = 2.dp),
                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Text(
                                        "+$additions",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontFamily = FontFamily.Monospace,
                                        color = Color(MausPalette.argb("green")),
                                    )
                                    Text(
                                        "-$deletions",
                                        style = MaterialTheme.typography.labelSmall,
                                        fontFamily = FontFamily.Monospace,
                                        color = Color(MausPalette.argb("red")),
                                    )
                                }
                            }
                        }
                        item.subtitlePath?.takeIf { it.isNotBlank() && it != item.filename }?.let { sub ->
                            Text(
                                text = sub,
                                style = MaterialTheme.typography.labelSmall,
                                color = secondaryTint,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    when (item.kind) {
                        FilePreviewKind.MARKDOWN -> FilterChip(
                            selected = markdownRaw,
                            onClick = { markdownRaw = !markdownRaw },
                            label = {
                                Text(
                                    if (markdownRaw) {
                                        lang.pick(en = "Rendered", zh = "渲染")
                                    } else {
                                        lang.pick(en = "Raw", zh = "源码")
                                    },
                                )
                            },
                        )
                        FilePreviewKind.CODE, FilePreviewKind.TEXT, FilePreviewKind.DIFF -> FilterChip(
                            selected = softWrap,
                            onClick = { softWrap = !softWrap },
                            label = {
                                Text(
                                    if (softWrap) {
                                        lang.pick(en = "Wrapped", zh = "已换行")
                                    } else {
                                        lang.pick(en = "Wrap", zh = "换行")
                                    },
                                )
                            },
                        )
                        FilePreviewKind.IMAGE, FilePreviewKind.OTHER -> Unit
                    }
                }
                HorizontalDivider()
                if (activeItem.truncatedRemote) {
                    val sizeHint = activeItem.remoteSizeBytes?.let { " (${AttachmentImportRules.formatBytes(it, lang)})" }.orEmpty()
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(MaterialTheme.colorScheme.surfaceContainerLow)
                            .padding(horizontal = 16.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = lang.pick(
                                en = "Remote preview truncated$sizeHint.",
                                zh = "远程文件预览已截断$sizeHint。",
                            ),
                            style = MaterialTheme.typography.labelMedium,
                            color = secondaryTint,
                            modifier = Modifier.weight(1f),
                        )
                        if (onLoadFullBytes != null) {
                            TextButton(
                                enabled = !loadingFull,
                                onClick = {
                                    scope.launch {
                                        loadingFull = true
                                        actionError = null
                                        try {
                                            val full = onLoadFullBytes()
                                            if (full != null) {
                                                loadedFullItem = FilePreviewItem(
                                                    file = null,
                                                    filename = item.filename,
                                                    contentType = item.contentType,
                                                    data = full,
                                                    subtitlePath = item.subtitlePath,
                                                    highlightLine = item.highlightLine,
                                                    diffStats = item.diffStats,
                                                    forceKind = item.forceKind,
                                                    truncatedRemote = false,
                                                    remoteSizeBytes = full.size.toLong(),
                                                )
                                            } else {
                                                actionError = lang.pick(en = "Couldn't load full file.", zh = "读取完整文件失败。")
                                            }
                                        } finally {
                                            loadingFull = false
                                        }
                                    }
                                },
                            ) {
                                Text(
                                    if (loadingFull) lang.pick(en = "Loading…", zh = "加载中…")
                                    else lang.pick(en = "Load full file", zh = "加载完整文件"),
                                )
                            }
                        }
                    }
                }
                savedNotice?.let { notice ->
                    Text(
                        text = notice,
                        color = AppColors.status.success,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                    )
                }
                actionError?.let { message ->
                    Text(
                        text = message,
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                    )
                }

                Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                    when (activeItem.kind) {
                        FilePreviewKind.IMAGE -> FullScreenImage(activeItem)
                        FilePreviewKind.MARKDOWN -> {
                            val text = textContent.orEmpty()
                            if (markdownRaw) {
                                CodeDocumentView(
                                    text = text,
                                    extension = "md",
                                    syntaxHighlight = false,
                                    softWrap = true,
                                    highlightLine = activeItem.highlightLine,
                                )
                            } else {
                                SelectionContainer(modifier = Modifier.fillMaxSize()) {
                                    MarkdownText(
                                        source = text,
                                        openLink = { raw ->
                                            val resolved = LocalMessageLink.resolve(raw)
                                            when {
                                                resolved is LocalMessageLink.DesktopFile -> {
                                                    if (onOpenComputerLink != null) {
                                                        onOpenComputerLink(resolved.path)
                                                    } else {
                                                        actionError = lang.pick(
                                                            en = "Open links to other computer files from the original message.",
                                                            zh = "请在原消息中打开指向其他电脑文件的链接。",
                                                        )
                                                    }
                                                }
                                                resolved is LocalMessageLink.Web -> {
                                                    runCatching { uriHandler.openUri(resolved.url) }
                                                        .onFailure {
                                                            actionError = lang.pick(
                                                                en = "That link couldn't be opened on this phone.",
                                                                zh = "无法在此手机上打开该链接。",
                                                            )
                                                        }
                                                }
                                                onOpenComputerLink != null && ':' !in raw && !raw.startsWith("//") -> {
                                                    onOpenComputerLink(raw)
                                                }
                                                else -> Unit
                                            }
                                        },
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .verticalScroll(rememberScrollState())
                                            .padding(20.dp),
                                    )
                                }
                            }
                        }
                        FilePreviewKind.DIFF -> UnifiedDiffView(
                            diffText = textContent.orEmpty(),
                            softWrap = softWrap,
                        )
                        FilePreviewKind.CODE -> CodeDocumentView(
                            text = textContent.orEmpty(),
                            extension = ext.ifEmpty { activeItem.filename.lowercase(Locale.ROOT) },
                            syntaxHighlight = true,
                            softWrap = softWrap,
                            highlightLine = activeItem.highlightLine,
                        )
                        FilePreviewKind.TEXT -> CodeDocumentView(
                            text = textContent.orEmpty(),
                            extension = "txt",
                            syntaxHighlight = false,
                            softWrap = softWrap,
                            highlightLine = activeItem.highlightLine,
                        )
                        FilePreviewKind.OTHER -> GenericFilePreview(activeItem, lang)
                    }
                }

                // Thumb-zone bottom action bar
                HorizontalDivider()
                Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .navigationBarsPadding()
                            .padding(horizontal = 12.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (textContent != null) {
                            TextButton(
                                onClick = {
                                    scope.launch {
                                        val clipData = ClipData.newPlainText(activeItem.filename, textContent)
                                        if (isSensitivePreviewFilename(activeItem.subtitlePath ?: activeItem.filename)) {
                                            clipData.description.extras = PersistableBundle().apply {
                                                val key = if (Build.VERSION.SDK_INT >= 33) {
                                                    ClipDescription.EXTRA_IS_SENSITIVE
                                                } else {
                                                    "android.content.extra.IS_SENSITIVE"
                                                }
                                                putBoolean(key, true)
                                            }
                                        }
                                        clipboard.setClipEntry(ClipEntry(clipData))
                                        copied = true
                                    }
                                },
                            ) {
                                Text(
                                    text = if (copied) {
                                        lang.pick(en = "Copied", zh = "已复制")
                                    } else {
                                        lang.pick(en = "Copy", zh = "复制")
                                    },
                                    color = if (copied) AppColors.status.success else Color.Unspecified,
                                )
                            }
                        }
                        TextButton(
                            enabled = !saving,
                            onClick = { createDocumentLauncher.launch(activeItem.filename) },
                        ) {
                            Text(
                                if (saving) lang.pick(en = "Saving…", zh = "保存中…")
                                else lang.pick(en = "Save", zh = "保存"),
                            )
                        }
                        onShare?.let { shareAction ->
                            TextButton(onClick = { scope.launch { actionError = shareAction() } }) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Icon(
                                        imageVector = Icons.Filled.Share,
                                        contentDescription = null,
                                        modifier = Modifier.size(16.dp),
                                    )
                                    Text(strings.shareLabel)
                                }
                            }
                        }
                        onOpen?.let { openAction ->
                            TextButton(onClick = { scope.launch { actionError = openAction() } }) {
                                Text(lang.pick(en = "Open", zh = "打开"))
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FullScreenImage(item: FilePreviewItem) {
    val key = item.file?.absolutePath ?: item.filename
    var bitmap by remember(key) { mutableStateOf<ImageBitmap?>(null) }
    var finished by remember(key) { mutableStateOf(false) }
    LaunchedEffect(key, item.data.size) {
        bitmap = withContext(Dispatchers.Default) {
            decodeAttachmentImage(item.data, AttachmentImageRules.FULL_SCREEN_EDGE)
        }
        finished = true
    }

    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black).clipToBounds(),
        contentAlignment = Alignment.Center,
    ) {
        val image = bitmap
        when {
            image != null -> ZoomableImage(image, item.filename)
            !finished -> CircularProgressIndicator(color = Color.White, modifier = Modifier.size(28.dp))
            else -> Text(
                LocalAppStrings.current.lang.pick(en = "This image couldn't be displayed.", zh = "无法显示这张图片。"),
                color = Color.White,
            )
        }
    }
}

@Composable
private fun ZoomableImage(image: ImageBitmap, name: String) {
    var scale by remember(image) { mutableFloatStateOf(1f) }
    var offset by remember(image) { mutableStateOf(Offset.Zero) }
    var viewport by remember(image) { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(viewport) {
        offset = ImagePanRules.clamp(offset, scale, viewport, IntSize(image.width, image.height))
    }
    val transform = rememberTransformableState { zoomChange, panChange, _ ->
        val next = (scale * zoomChange).coerceIn(1f, 5f)
        scale = next
        offset = if (next == 1f) {
            Offset.Zero
        } else {
            ImagePanRules.clamp(offset + panChange, next, viewport, IntSize(image.width, image.height))
        }
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .onSizeChanged { viewport = it }
            .pointerInput(image) {
                detectTapGestures(
                    onDoubleTap = {
                        if (scale > 1.05f) {
                            scale = 1f
                            offset = Offset.Zero
                        } else {
                            scale = 2.5f
                            offset = ImagePanRules.clamp(offset, scale, viewport, IntSize(image.width, image.height))
                        }
                    },
                )
            },
    ) {
        Image(
            bitmap = image,
            contentDescription = name,
            contentScale = ContentScale.Fit,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = scale
                    scaleY = scale
                    translationX = offset.x
                    translationY = offset.y
                }
                .transformable(transform),
        )
        if (scale > 1.01f) {
            TextButton(
                onClick = {
                    scale = 1f
                    offset = Offset.Zero
                },
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(18.dp)),
            ) {
                Text(LocalAppStrings.current.lang.pick(en = "Reset", zh = "重置"), color = Color.White)
            }
        }
    }
}

/** Translation bounds for a ContentScale.Fit image after zoom. */
object ImagePanRules {
    fun clamp(offset: Offset, scale: Float, viewport: IntSize, image: IntSize): Offset {
        if (viewport.width <= 0 || viewport.height <= 0 || image.width <= 0 || image.height <= 0) {
            return Offset.Zero
        }
        val fit = minOf(
            viewport.width.toFloat() / image.width,
            viewport.height.toFloat() / image.height,
        )
        val renderedWidth = image.width * fit * scale
        val renderedHeight = image.height * fit * scale
        val maximumX = ((renderedWidth - viewport.width) / 2f).coerceAtLeast(0f)
        val maximumY = ((renderedHeight - viewport.height) / 2f).coerceAtLeast(0f)
        return Offset(
            offset.x.coerceIn(-maximumX, maximumX),
            offset.y.coerceIn(-maximumY, maximumY),
        )
    }
}

@Composable
private fun GenericFilePreview(item: FilePreviewItem, lang: UiLanguage) {
    val suffix = item.filename.substringAfterLast('.', "file").uppercase().take(8)
    val sizeBytes = item.remoteSizeBytes ?: item.data.size.toLong()
    Column(
        modifier = Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.weight(1f))
        Box(
            modifier = Modifier
                .size(88.dp)
                .background(MaterialTheme.colorScheme.primary.copy(alpha = 0.12f), RoundedCornerShape(22.dp)),
            contentAlignment = Alignment.Center,
        ) {
            Text(suffix, color = MaterialTheme.colorScheme.primary, fontWeight = FontWeight.Bold)
        }
        Text(
            text = item.filename,
            style = MaterialTheme.typography.titleLarge,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 18.dp),
        )
        Text(
            text = "${AttachmentImportRules.formatBytes(sizeBytes, lang)} · ${item.contentType}",
            color = secondaryTint,
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 6.dp),
        )
        Text(
            text = lang.pick(
                en = "Use Open below to view this file in a compatible app.",
                zh = "点击下方的“打开”，使用支持的应用查看此文件。",
            ),
            color = secondaryTint,
            textAlign = TextAlign.Center,
            modifier = Modifier.padding(top = 16.dp),
        )
        Spacer(Modifier.weight(1f))
    }
}

private val SENSITIVE_PREVIEW_FILENAME_RE = Regex(
    """(^|/|\\)(\.env(\..+)?|.*\.(key|pem|p12|pfx)|.*(secret|token|credential|password).*)$""",
    RegexOption.IGNORE_CASE,
)

private fun isSensitivePreviewFilename(pathOrName: String): Boolean =
    SENSITIVE_PREVIEW_FILENAME_RE.matches(pathOrName.trim())

internal fun sanitizePreviewFilename(raw: String, fallback: String): String {
    val leaf = raw.substringAfterLast('/').substringAfterLast('\\')
    val cleaned = buildString(leaf.length) {
        for (ch in leaf) {
            val isBidi = ch in '\u202A'..'\u202E' || ch in '\u2066'..'\u2069'
            when {
                ch.isISOControl() || isBidi -> append(' ')
                else -> append(ch)
            }
        }
    }.trim()
    if (cleaned.isEmpty() || cleaned == "." || cleaned == "..") return fallback
    val bytes = cleaned.toByteArray(Charsets.UTF_8)
    if (bytes.size <= 180) return cleaned
    val sb = StringBuilder()
    var byteCount = 0
    for (ch in cleaned) {
        val len = ch.toString().toByteArray(Charsets.UTF_8).size
        if (byteCount + len > 180) break
        sb.append(ch)
        byteCount += len
    }
    return sb.toString().ifBlank { fallback }
}
