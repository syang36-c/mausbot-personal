package com.openmausbot.companion.ui

import com.openmausbot.companion.core.APIError
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.CompanionClient
import com.openmausbot.companion.core.CompanionEndpointKind
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.ConnectionAdvice
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.MessageDestination
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.UiLanguage
import java.net.URI

/**
 * The portable rules of inbound share — the Android half of
 * `ios/ShareExtension/ShareViewModel.swift` and `ShareItemLoader.swift`.
 *
 * Copying bytes and talking to ContentResolver stay in the sharing package.
 * What may be sent, where it may go, and the words the user sees when it
 * cannot, live here so the tests do not have to construct an Intent.
 */
object SharePolicy {
    const val MAXIMUM_ITEMS = 4
    const val MAXIMUM_TEXT_CHARACTERS = 100_000
    const val MAXIMUM_INSTRUCTION_CHARACTERS = 20_000
    const val MAXIMUM_TOTAL_ATTACHMENT_BYTES = 50 * 1_024 * 1_024
    const val MAXIMUM_IMAGE_BYTES = 10 * 1_024 * 1_024
    const val MAXIMUM_FILE_BYTES = CompanionClient.SHARE_FILE_MAX_BYTES
    const val MAXIMUM_URL_BYTES = 8_192

    val IMAGE_MIMES = setOf("image/png", "image/jpeg", "image/gif", "image/webp")
    val DOCUMENT_MIMES = setOf(
        "text/plain", "text/markdown", "text/csv", "text/tab-separated-values",
        "application/json", "application/pdf", "application/rtf", "text/rtf",
        "application/msword",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.ms-excel",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-powerpoint",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "application/vnd.oasis.opendocument.text",
        "application/vnd.oasis.opendocument.spreadsheet",
        "application/vnd.oasis.opendocument.presentation",
    )

    enum class StreamKind { IMAGE, FILE, URL, TEXT, IGNORE }

    data class ShareComputer(
        val id: String,
        val name: String,
        val routeLabel: String,
    )

    data class ShareDestination(
        val id: String,
        val name: String,
        val subtitle: String,
        val kind: Kind,
        val latestActivity: Double,
        val supportsImages: Boolean,
        val destination: MessageDestination,
    ) {
        enum class Kind { BOT, CHANNEL }
    }

    data class SharePreview(
        val textCount: Int = 0,
        val linkCount: Int = 0,
        val attachmentNames: List<String> = emptyList(),
        val imageCount: Int = 0,
        val ignoredCount: Int = 0,
    ) {
        val isEmpty: Boolean
            get() = textCount == 0 && linkCount == 0 && attachmentNames.isEmpty()
    }

    fun classifyStream(mime: String?, fileName: String?): StreamKind {
        val normalized = mime?.lowercase()?.substringBefore(';')?.trim().orEmpty()
        if (normalized in IMAGE_MIMES || normalized.startsWith("image/")) return StreamKind.IMAGE
        if (normalized in DOCUMENT_MIMES) return StreamKind.FILE
        val inferred = fileName?.substringAfterLast('.', "")?.lowercase()?.let(::mimeForExtension)
        if (inferred in IMAGE_MIMES) return StreamKind.IMAGE
        if (inferred in DOCUMENT_MIMES) return StreamKind.FILE
        if (normalized == "text/x-uri" || normalized == "text/uri-list") return StreamKind.URL
        if (normalized.startsWith("text/")) return StreamKind.TEXT
        return StreamKind.IGNORE
    }

    fun mimeForExtension(extension: String): String? = when (extension.lowercase()) {
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        "gif" -> "image/gif"
        "webp" -> "image/webp"
        "txt" -> "text/plain"
        "md" -> "text/markdown"
        "csv" -> "text/csv"
        "tsv" -> "text/tab-separated-values"
        "json" -> "application/json"
        "pdf" -> "application/pdf"
        "rtf" -> "application/rtf"
        "doc" -> "application/msword"
        "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        "xls" -> "application/vnd.ms-excel"
        "xlsx" -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        "ppt" -> "application/vnd.ms-powerpoint"
        "pptx" -> "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        "odt" -> "application/vnd.oasis.opendocument.text"
        "ods" -> "application/vnd.oasis.opendocument.spreadsheet"
        "odp" -> "application/vnd.oasis.opendocument.presentation"
        else -> null
    }

    fun validWebUrl(value: String): Boolean {
        val uri = runCatching { URI(value.trim()) }.getOrNull() ?: return false
        val scheme = uri.scheme?.lowercase()
        return (scheme == "http" || scheme == "https") &&
            !uri.host.isNullOrEmpty() &&
            value.toByteArray().size <= MAXIMUM_URL_BYTES
    }

    fun tooManyItems(providerCount: Int): Boolean = providerCount > MAXIMUM_ITEMS

    fun instructionValidationMessage(instruction: String, lang: UiLanguage): String? =
        if (instruction.length > MAXIMUM_INSTRUCTION_CHARACTERS) {
            lang.pick(
                en = "Keep the optional instruction under 20,000 characters.",
                zh = "可选的说明请控制在 20,000 个字符以内。",
            )
        } else {
            null
        }

    fun imageCompatibilityMessage(preview: SharePreview, destination: ShareDestination?, lang: UiLanguage): String? {
        if (preview.imageCount == 0 || destination == null || destination.supportsImages) return null
        return if (destination.kind == ShareDestination.Kind.CHANNEL) {
            lang.pick(
                en = "Every bot that may answer in this channel must use a model that supports images.",
                zh = "这个群聊里所有可能回答的机器人都必须使用支持图片的模型。",
            )
        } else {
            lang.pick(
                en = "${destination.name}'s current model doesn't support images. Choose another bot or share without the image.",
                zh = "${destination.name}当前的模型不支持图片。请换一个机器人，或不带图片分享。",
            )
        }
    }

    fun canSend(
        ready: Boolean,
        preview: SharePreview,
        destination: ShareDestination?,
        instruction: String,
    ): Boolean = ready &&
        destination != null &&
        !preview.isEmpty &&
        (preview.imageCount == 0 || destination.supportsImages) &&
        instruction.length <= MAXIMUM_INSTRUCTION_CHARACTERS

    fun computers(connections: List<Connection>, selected: Connection?, lang: UiLanguage): List<ShareComputer> =
        connections.map { connection ->
            ShareComputer(
                id = connection.id,
                name = connection.name,
                routeLabel = routeLabel(if (connection.id == selected?.id) selected else connection, lang),
            )
        }

    fun routeLabel(connection: Connection, lang: UiLanguage): String {
        // Until a client actually works this session, iOS shows "Automatic".
        val kind = connection.activeEndpoint?.kind ?: return lang.pick(en = "Automatic", zh = "自动")
        return when (kind) {
            CompanionEndpointKind.HOSTED -> lang.pick(en = "Secure HTTPS", zh = "安全 HTTPS")
            CompanionEndpointKind.TAILNET -> "Tailscale"
            CompanionEndpointKind.LAN, CompanionEndpointKind.BONJOUR -> lang.pick(en = "Local network", zh = "局域网")
        }
    }

    fun destinations(fleet: Fleet, imageCapableInstances: Set<String>, lang: UiLanguage): List<ShareDestination> {
        val botById = fleet.bots.associateBy(Bot::id)
        val bots = fleet.bots.filter { it.hidden != true }.map { bot ->
            val task = bot.tasks?.firstOrNull { it.threadId == bot.threadId }?.title
            ShareDestination(
                id = "bot:${bot.id}",
                name = bot.name,
                subtitle = task?.let { lang.pick(en = "Bot · $it", zh = "机器人 · $it") } ?: lang.pick(en = "Bot", zh = "机器人"),
                kind = ShareDestination.Kind.BOT,
                latestActivity = bot.messages?.maxOfOrNull { it.at } ?: bot.createdAt,
                supportsImages = bot.modelSelection.instanceId in imageCapableInstances,
                destination = MessageDestination.Bot(bot.id, bot.threadId),
            )
        }
        val channels = fleet.groups.map { room ->
            val task = room.tasks?.firstOrNull { it.threadId == room.threadId }?.title
            ShareDestination(
                id = "channel:${room.id}",
                name = room.name,
                subtitle = task?.let { lang.pick(en = "Channel · $it", zh = "群聊 · $it") } ?: lang.pick(en = "Channel", zh = "群聊"),
                kind = ShareDestination.Kind.CHANNEL,
                latestActivity = room.messages?.maxOfOrNull { it.at } ?: room.createdAt,
                supportsImages = roomSupportsImages(room, botById, imageCapableInstances),
                destination = MessageDestination.Room(room.id, room.threadId),
            )
        }
        return (bots + channels).sortedWith(
            compareByDescending<ShareDestination> { it.latestActivity }.thenBy { it.name.lowercase() },
        )
    }

    private fun roomSupportsImages(
        room: Room,
        botById: Map<String, Bot>,
        imageCapableInstances: Set<String>,
    ): Boolean = room.memberIds.isNotEmpty() && room.memberIds.all { id ->
        val instance = botById[id]?.modelSelection?.instanceId ?: return@all false
        instance in imageCapableInstances
    }

    fun rememberedSelection(destinations: List<ShareDestination>, rememberedId: String?): String? =
        rememberedId?.takeIf { id -> destinations.any { it.id == id } }
            ?: destinations.firstOrNull()?.id

    fun shouldPreservePreparedDelivery(error: Throwable): Boolean {
        val api = generateSequence(error) { it.cause }.filterIsInstance<APIError>().firstOrNull()
            ?: return true
        return when (api) {
            is APIError.Transport -> true
            is APIError.Status -> api.code == 408 || api.code == 429 || api.code >= 500
            APIError.BadUrl -> false
        }
    }

    fun isImageSupportUnavailable(error: Throwable): Boolean {
        val api = generateSequence(error) { it.cause }.filterIsInstance<APIError.Status>().firstOrNull()
        return api?.code == 404
    }

    fun destinationKey(connectionId: String): String = "share.last-destination.$connectionId"

    fun friendlyMessage(error: Throwable, computerName: String?, lang: UiLanguage): String {
        when (error) {
            is ShareLoadException -> return error.message ?: generic(lang)
        }
        val api = generateSequence(error) { it.cause }.filterIsInstance<APIError>().firstOrNull()
        if (api?.isUnauthorized == true) return pairingExpired(lang)
        // withPairedShareClient's three human Transport strings arrive as
        // APIError.Transport (core is out of scope). Pass those through at the
        // border instead of collapsing them into the generic offline line.
        if (api is APIError.Transport) shareTransportMessage(api.detail, lang)?.let { return it }
        if (api != null && isAmbiguousTransport(api)) {
            return computerName?.let { offline(it, lang) } ?: lang.pick(
                en = "Couldn't reach your computer. Keep OpenMausBot open and Phone access on, then try again.",
                zh = "连不上你的电脑。请保持 OpenMausBot 打开并开启手机访问，然后重试。",
            )
        }
        // Mirror ShareViewModel: raw exception text never reaches the sheet.
        return generic(lang)
    }

    /** Core's three human transport strings, in the UI language; null for any other detail. */
    private fun shareTransportMessage(detail: String, lang: UiLanguage): String? = when {
        detail == "Unlock this phone, then try sharing again." ->
            lang.pick(en = detail, zh = "请先解锁这部手机，然后再试一次分享。")
        detail == "This saved connection is no longer available on this phone. Remove it and pair again." ->
            lang.pick(en = detail, zh = "这部手机上已无法使用这个已保存的连接。请移除后重新配对。")
        detail.startsWith("Couldn't reach ") && detail.endsWith(OFFLINE_SUFFIX) ->
            offline(detail.removePrefix("Couldn't reach ").removeSuffix(OFFLINE_SUFFIX), lang)
        else -> null
    }

    private const val OFFLINE_SUFFIX = ". Keep OpenMausBot open and Phone access on, then try again."

    private fun isAmbiguousTransport(error: APIError): Boolean = when (error) {
        is APIError.Transport -> true
        is APIError.Status -> ConnectionAdvice.shouldRetryPairingOnAnotherRoute(error)
        APIError.BadUrl -> false
    }

    fun notPaired(lang: UiLanguage): String = lang.pick(
        en = "Open the OpenMausBot app once after updating. If this phone still isn't connected, pair it before sharing.",
        zh = "更新后请先打开一次 OpenMausBot。如果这部手机仍未连接，请先配对再分享。",
    )

    fun noDestinations(lang: UiLanguage): String = lang.pick(
        en = "There aren't any bots or channels to send this to yet. Create one on your computer first.",
        zh = "还没有可以发送的机器人或群聊。请先在电脑上创建一个。",
    )

    fun imageSupportUnavailable(lang: UiLanguage): String = lang.pick(
        en = "Update OpenMausBot on this computer before sharing images.",
        zh = "分享图片前，请先更新这台电脑上的 OpenMausBot。",
    )

    fun offline(name: String, lang: UiLanguage): String = lang.pick(
        en = "Couldn't reach $name. Keep OpenMausBot open and Phone access on, then try again.",
        zh = "连不上$name。请保持 OpenMausBot 打开并开启手机访问，然后重试。",
    )

    fun nothingSupported(lang: UiLanguage): String = lang.pick(
        en = "There isn't any text, link, image, or supported document to send.",
        zh = "没有可发送的文字、链接、图片或受支持的文档。",
    )

    fun tooManyItems(lang: UiLanguage): String =
        lang.pick(en = "Send up to 4 items at a time.", zh = "一次最多发送 4 项。")

    fun tooMuchText(lang: UiLanguage): String = lang.pick(
        en = "That text is too large to share. Send a shorter selection.",
        zh = "这段文字太长，无法分享。请选择短一些的内容。",
    )

    fun tooLarge(name: String, limitMb: Int, lang: UiLanguage): String =
        lang.pick(en = "$name is larger than $limitMb MB.", zh = "$name 超过了 $limitMb MB。")

    fun unsupportedDocument(name: String, lang: UiLanguage): String = lang.pick(
        en = "$name isn't a supported document. Try PDF, text, Word, Excel, or PowerPoint.",
        zh = "不支持文档$name。请换成 PDF、文本、Word、Excel 或 PowerPoint。",
    )

    fun unreadable(name: String, lang: UiLanguage): String = lang.pick(
        en = "OpenMausBot couldn't read $name. Try exporting it to Files first.",
        zh = "OpenMausBot 无法读取$name。请先将它导出到“文件”应用再试。",
    )

    fun sendTimedOut(lang: UiLanguage): String = lang.pick(
        en = "Sending took too long. Check your connection and try again.",
        zh = "发送用时过长。请检查网络连接后重试。",
    )

    fun generic(lang: UiLanguage): String = lang.pick(
        en = "OpenMausBot couldn't send this. Please try again.",
        zh = "OpenMausBot 无法发送这项内容，请重试。",
    )

    fun pairingExpired(lang: UiLanguage): String = lang.pick(
        en = "This phone's pairing has expired. Open OpenMausBot and pair it again.",
        zh = "这部手机的配对已失效。请打开 OpenMausBot 重新配对。",
    )

    fun ignoredCaption(count: Int, lang: UiLanguage): String = if (count == 1) {
        lang.pick(en = "1 unsupported item was left out.", zh = "已忽略 1 个不支持的项目。")
    } else {
        lang.pick(en = "$count unsupported items were left out.", zh = "已忽略 $count 个不支持的项目。")
    }

    fun previewChip(preview: SharePreview, lang: UiLanguage): List<String> = buildList {
        if (preview.linkCount > 0) {
            add(if (preview.linkCount == 1) lang.pick(en = "Link", zh = "链接") else lang.pick(en = "${preview.linkCount} links", zh = "${preview.linkCount} 个链接"))
        }
        if (preview.textCount > 0) {
            add(if (preview.textCount == 1) lang.pick(en = "Text", zh = "文字") else lang.pick(en = "${preview.textCount} text items", zh = "${preview.textCount} 段文字"))
        }
        addAll(preview.attachmentNames)
    }
}

class ShareLoadException(message: String) : Exception(message)
