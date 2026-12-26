package com.openmausbot.companion.core

import java.net.URI
import java.util.Base64
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.descriptors.element
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put

/** The one JSON configuration used for every sidecar payload. */
@OptIn(ExperimentalSerializationApi::class)
val CompanionJson = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    explicitNulls = false
}

@Serializable
data class SkillRequestCardData(
    val version: Int = 1,
    val requestId: String = "",
    val botId: String = "",
    val threadId: String = "",
    val stagedId: String = "",
    val action: String = "",
    val name: String = "",
    val gist: String = "",
    /** Optional so approval cards persisted by older desktop builds still decode. */
    val source: String? = null,
    /** The exact, secret-scrubbed instructions the approval enables. */
    val preview: String? = null,
    val sha256: String? = null,
    val warnings: List<String> = emptyList(),
    val createdAt: Long = 0L,
) {
    /**
     * A current client echoes this hash only after it can show the complete proposal. Legacy or
     * malformed cards remain visible but deny-only.
     */
    val reviewedSha256: String?
        get() = sha256?.takeIf { hash ->
            !preview.isNullOrEmpty() && hash.length == 64 && hash.all { character ->
                character in '0'..'9' || character in 'a'..'f' || character in 'A'..'F'
            }
        }
}

@Serializable
data class TeamMemoryRequest(val entryId: String = "", val forget: Boolean = false)

@Serializable
data class OutsideWrite(val kind: String = "")

@Serializable
data class OutboundRequest(
    val tool: String,
    val app: String? = null,
    val calls: List<OutboundCall> = emptyList(),
)

@Serializable
data class OutboundCall(val app: String? = null, val label: String, val review: OutboundReview? = null)

@Serializable
data class OutboundReview(
    val to: String? = null,
    val cc: String? = null,
    val bcc: String? = null,
    val subject: String? = null,
    val attachments: String? = null,
)

enum class CardAction(val behavior: String?) {
    ALLOW("allow"), ALWAYS_ALLOW("allow"), DENY("deny"), ANSWER("answer"), UNAVAILABLE(null),
}

data class CardChoice(val label: String, val action: CardAction)

@Serializable
data class OptionCard(
    val title: String = "",
    val subtitle: String = "",
    val options: List<String> = emptyList(),
    val answered: String? = null,
    val dismissed: Boolean? = null,
    val requestId: String? = null,
    val tool: String? = null,
    val held: String? = null,
    val allowKey: String? = null,
    /** Learned skills require a complete, hash-bound review before approval. */
    val skillRequest: SkillRequestCardData? = null,
    /**
     * The model's own questions and options (Claude's `AskUserQuestion`).
     * Present only on a structured ask; every other card leaves it null.
     */
    val questionRequest: QuestionRequestCardData? = null,
    /**
     * What an answered question was answered WITH. `answered` only records the
     * behavior once the harness settles a live ask, so without this a settled
     * question card would read "answer" instead of the reply.
     */
    val answeredText: String? = null,
    val expired: Boolean? = null,
    val stopped: Boolean? = null,
    val fixedOptions: Boolean? = null,
    val requestType: String? = null,
    val teamMemoryRequest: TeamMemoryRequest? = null,
    val outsideWrite: OutsideWrite? = null,
    val outboundRequest: OutboundRequest? = null,
    val reviewCommand: String? = null,
    val reviewReason: String? = null,
) {
    val isPending: Boolean
        get() = answered == null && dismissed != true && expired != true && stopped != true &&
            (requestId != null || options.isNotEmpty())
    val isPassiveOptions: Boolean
        get() = requestId == null && options.isNotEmpty()
    val isPermission: Boolean get() = requestType == "permission" || (tool != null && requestType != "question")

    /**
     * A structured ask draws its own card: the model posed real questions with
     * real options, and a flat row of buttons cannot say which question a tap
     * answered.
     */
    val questions: List<AskQuestion> get() = questionRequest?.questions.orEmpty()

    val choices: List<CardChoice> get() = options.map(::choice)

    val standingGrantKey: String?
        get() = allowKey?.takeIf {
            it.isNotBlank() && isPending && !requestId.isNullOrBlank() && isPermission &&
                skillRequest == null && teamMemoryRequest == null && outsideWrite == null &&
                choices.any { option -> option.action.behavior == "allow" }
        }

    fun choice(label: String): CardChoice {
        val action = when {
            !isPermission -> CardAction.ANSWER
            requestId.isNullOrBlank() -> CardAction.UNAVAILABLE
            teamMemoryRequest != null || outsideWrite != null ||
                tool == "propose_team_memory" || tool == "outside_write" -> proposalAction(label)
            isRefusal(label) -> CardAction.DENY
            outboundRequest?.calls?.isEmpty() == true -> CardAction.UNAVAILABLE
            skillRequest != null && skillRequest.reviewedSha256 == null -> CardAction.UNAVAILABLE
            skillRequest != null && label in skillActions -> CardAction.ALLOW
            tool == "mcp_server" && label in listOf("Turn on", "Change", "Remove") -> CardAction.ALLOW
            tool == "delete_bot" && label == "Delete bot" -> CardAction.ALLOW
            tool == "set_up_team" && label == "Apply setup" -> CardAction.ALLOW
            else -> providerAction(label)
        }
        val offered = if (action == CardAction.DENY && label !in options) {
            options.firstOrNull { it.trim().equals(label.trim(), ignoreCase = true) }
        } else null
        return CardChoice(offered ?: label, action)
    }

    private fun proposalAction(label: String): CardAction {
        val known = when (tool) {
            "propose_team_memory" -> outsideWrite == null && !teamMemoryRequest?.entryId.isNullOrBlank()
            "outside_write" -> teamMemoryRequest == null && outsideWrite?.kind in listOf("memory", "room-bulletin")
            else -> false
        }
        // Only these producers guarantee an affirmative followed by a refusal in every locale.
        if (!known || options.size != 2 || options.any { it.isBlank() } ||
            options[0].trim().equals(options[1].trim(), ignoreCase = true)
        ) return CardAction.UNAVAILABLE
        return when (label) {
            options[0] -> CardAction.ALLOW
            options[1] -> CardAction.DENY
            else -> CardAction.UNAVAILABLE
        }
    }

    fun responseBehavior(label: String): String? = choice(label).action.behavior

    fun shouldRememberPermission(option: CardChoice): Boolean =
        standingGrantKey != null && option.action == CardAction.ALWAYS_ALLOW

    companion object {
        private val skillActions = setOf("Enable", "Update", "Rename", "Delete", "Apply", "Turn on", "Turn off")

        private fun providerAction(choice: String): CardAction = when (choice.trim().lowercase()) {
            "allow", "allow once", "approve", "yes", "confirm" -> CardAction.ALLOW
            "always allow" -> CardAction.ALWAYS_ALLOW
            "deny", "cancel", "dismiss" -> CardAction.DENY
            else -> CardAction.UNAVAILABLE
        }

        fun responseBehavior(choice: String, isPermission: Boolean): String? =
            if (isPermission) providerAction(choice).behavior else "answer"

        fun isRefusal(choice: String): Boolean = providerAction(choice) == CardAction.DENY
    }
}

/** What a tapped notification opens. */
sealed interface NotificationTarget {
    @ConsistentCopyVisibility
    data class Thread internal constructor(val botId: String, val threadId: String) : NotificationTarget {
        fun requiresTaskSwitch(activeThreadId: String): Boolean = threadId != activeThreadId
    }

    data class Terminal(val agentId: String) : NotificationTarget

    companion object {
        fun from(botId: String?, threadId: String?): Thread? {
            if (botId.isNullOrBlank() || threadId.isNullOrBlank()) return null
            return Thread(botId, threadId)
        }

        fun from(payload: Map<String, String>): Thread? =
            from(payload["botId"], payload["threadId"])
    }
}

@Serializable
data class ToolStep(
    val activity: String? = null,
    val target: String? = null,
    val file: String? = null,
    val detail: String? = null,
)

/**
 * Accepts both the boolean older computers send for `tool.rescue` and the
 * object PC 0.1.206 sends with the notice's ids. Either present form means the
 * activity is a rescue notice; null stays absent.
 */
object FlexibleRescueSerializer : KSerializer<Boolean?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): Boolean? {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("tool.rescue can only be decoded from JSON")
        return when (val element = input.decodeJsonElement()) {
            is JsonNull -> null
            is JsonObject -> true
            is JsonPrimitive -> element.booleanOrNull
            else -> null
        }
    }

    override fun serialize(encoder: Encoder, value: Boolean?) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("tool.rescue can only be encoded as JSON")
        output.encodeJsonElement(if (value == null) JsonNull else JsonPrimitive(value))
    }
}

@Serializable
data class ToolActivity(
    val name: String = "",
    val ok: Boolean? = null,
    val spoken: String? = null,
    val setup: Boolean? = null,
    /**
     * The failed turn's Claude Code CLI is too old for the chosen model.
     * The phone offers to run Claude's updater on the computer, or shows
     * the command to run by hand. Older computers omit it.
     */
    val claudeUpdate: Boolean? = null,
    val itemId: String? = null,
    val label: String? = null,
    @Serializable(with = FlexibleRescueSerializer::class)
    val rescue: Boolean? = null,
    val step: ToolStep? = null,
    val summary: String? = null,
    val input: String? = null,
    /** Conversation pages and live frames cut a long output to a preview and set [clipped]; the rest is at `GET …/messages/:id/tool`. */
    val output: String? = null,
    val clipped: Boolean? = null,
    /** A failed MCP step explained in the reader's language. */
    val problem: String? = null,
)

@Serializable
data class ToolOutputResponse(val output: String)

/**
 * A compaction record: from this message on, rebuilds of the thread's
 * context carry [summary] instead of the earlier messages.
 */
@Serializable
data class Compaction(
    val summary: String = "",
    val tokensBefore: Int = 0,
) {
    val chipText: String
        get() = "Context compacted · ${"%,d".format(tokensBefore)} tokens summarised"
}

/**
 * The thread an activity chip opened — "Opened thread #Title on Scout" — so
 * the phone can go there. Newer computers only; a chip without one is just a
 * receipt.
 */
@Serializable
data class ThreadRef(
    val botId: String = "",
    val threadId: String = "",
    val title: String = "",
)

@Serializable
data class Sender(
    val botId: String = "",
    val name: String = "",
    val color: String = "",
)

@Serializable
data class Reaction(val emoji: String = "", val by: String = "")

@Serializable
data class CommChip(
    val groupId: String = "",
    val withBotId: String = "",
    val withName: String = "",
    val withColor: String = "",
)

/**
 * The envelope another bot in the workspace put on a `role == "user"` line:
 * `ask_bot`, `delegate_bot`, `start_thread`, or an incident report the desktop
 * stores as `{ botId, name, unattended: true, incident: { threadId, notified? } }`.
 * Such a line is never the person's own message — [peerAskContent] projects it
 * for display, except an incident report, which is written for the model and is
 * not shown: the failed activity row before it says the same to the person.
 */
@Serializable
data class PeerAsk(
    val botId: String = "",
    val name: String = "",
    val unattended: Boolean = false,
    val incident: Incident? = null,
) {
    @Serializable
    data class Incident(val threadId: String = "")
}

@Serializable
data class Message(
    val id: String,
    val role: Role = Role.BOT,
    val kind: Kind,
    val at: Double = 0.0,
    val text: String? = null,
    val card: OptionCard? = null,
    val tool: ToolActivity? = null,
    val threadRef: ThreadRef? = null,
    /** `kind == COMPACTION`: the record itself. */
    val compaction: Compaction? = null,
    val parentId: String? = null,
    val from: Sender? = null,
    /** Present when another bot in the workspace authored this `role == "user"` line. */
    val peerAsk: PeerAsk? = null,
    val reactions: List<Reaction>? = null,
    val comm: CommChip? = null,
    val hasImage: Boolean? = null,
    val png: String? = null,
    val mime: String? = null,
    /** Agent-generated images on text replies, including late message patches. */
    val attachments: List<MessageImageAttachment>? = null,
    /**
     * A user line the engine took INTO the turn that was already running,
     * rather than one that started a turn of its own.
     */
    val steered: Boolean? = null,
    /**
     * The steer-queue entry this user line drained from. It is how a client
     * showing the held message knows which row to retire when the real line
     * finally lands.
     */
    val queueId: String? = null,
    /** Completed provider turns can fold narration without guessing which reply is final. */
    val turnId: String? = null,
    val turnTerminal: Boolean? = null,
    /** `kind == WIDGET`: server-authored interactive widget payload. */
    val widget: WidgetPayload? = null,
    /** `kind == SECRET`: server-authored credential/password input card. */
    val secret: SecretCardPayload? = null,
    /** `kind == SIGNIN`: a site sign-in or a step the bot hands to the person. */
    val signIn: SignInCardPayload? = null,
    /** `kind == CONNECTOR`: an app or server the bot needs connected. */
    val connector: ConnectorCardPayload? = null,
    val serverCard: Boolean? = null,
    /** Set when the message or its turn was aborted/cancelled mid-flight. */
    val aborted: Boolean? = null,
    val cancelled: Boolean? = null,
) {
    @Serializable(with = MessageKindSerializer::class)
    enum class Kind { TEXT, OPTIONS, ACTIVITY, SCREEN, DIGEST, COMPACTION, WIDGET, SECRET, SIGNIN, CONNECTOR, UNKNOWN }

    @Serializable(with = MessageRoleSerializer::class)
    enum class Role { BOT, USER }
}

object MessageKindSerializer : KSerializer<Message.Kind> {
    override val descriptor = PrimitiveSerialDescriptor("Message.Kind", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): Message.Kind {
        val raw = if (decoder is JsonDecoder) {
            (decoder.decodeJsonElement() as? JsonPrimitive)?.takeIf { it.isString }?.content
        } else {
            runCatching { decoder.decodeString() }.getOrNull()
        }
        return when (raw) {
            "text" -> Message.Kind.TEXT
            "options" -> Message.Kind.OPTIONS
            "activity" -> Message.Kind.ACTIVITY
            "screen" -> Message.Kind.SCREEN
            "digest" -> Message.Kind.DIGEST
            "compaction" -> Message.Kind.COMPACTION
            "widget" -> Message.Kind.WIDGET
            "secret" -> Message.Kind.SECRET
            "signin" -> Message.Kind.SIGNIN
            "connector" -> Message.Kind.CONNECTOR
            else -> Message.Kind.UNKNOWN
        }
    }

    override fun serialize(encoder: Encoder, value: Message.Kind) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class SecretCardPayload(
    val target: String = "",
    val label: String = "",
    val description: String = "",
    val reason: String? = null,
    val placeholder: String? = null,
    val helpUrl: String? = null,
    val delivery: String? = null,
    val address: String? = null,
    val emailReading: String? = null,
    val requestKey: String? = null,
    val provided: Boolean? = null,
    val dismissed: Boolean? = null,
    val superseded: Boolean? = null,
    val stopped: Boolean? = null,
    val resumed: Boolean? = null,
    val savedAt: Double? = null,
    val error: String? = null,
) {
    val isCustom: Boolean get() = target == "customSecret"
    val isEmail: Boolean get() = delivery == "email"
    val isSaved: Boolean get() = provided == true || savedAt != null
    val isClosed: Boolean
        get() = dismissed == true || superseded == true || stopped == true || isSaved
    val isPending: Boolean get() = !isClosed
}

@Serializable
data class SignInCardPayload(
    val site: String = "",
    val reason: String? = null,
    val instruction: String? = null,
    val done: Boolean? = null,
    val cancelled: Boolean? = null,
    val expired: Boolean? = null,
    val superseded: Boolean? = null,
    val answeredInChat: Boolean? = null,
    val stopped: Boolean? = null,
    val error: String? = null,
) {
    val isHandoff: Boolean get() = !instruction.isNullOrBlank()
    val isPending: Boolean
        get() = done != true && cancelled != true && expired != true && superseded != true &&
            answeredInChat != true && stopped != true
}

@Serializable
data class ConnectorCardPayload(
    val label: String = "",
    val description: String = "",
    val status: String = "required",
    val alias: String? = null,
    val error: String? = null,
    val dismissed: Boolean? = null,
    val superseded: Boolean? = null,
    val resumed: Boolean? = null,
    val stopped: Boolean? = null,
) {
    val isConnected: Boolean get() = status == "connected"
    val isPending: Boolean
        get() = dismissed != true && superseded != true && stopped != true && resumed != true
}

object MessageRoleSerializer : KSerializer<Message.Role> {
    override val descriptor = PrimitiveSerialDescriptor("Message.Role", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): Message.Role {
        val raw = if (decoder is JsonDecoder) {
            (decoder.decodeJsonElement() as? JsonPrimitive)?.takeIf { it.isString }?.content
        } else {
            runCatching { decoder.decodeString() }.getOrNull()
        }
        return when (raw) {
            "user" -> Message.Role.USER
            else -> Message.Role.BOT
        }
    }

    override fun serialize(encoder: Encoder, value: Message.Role) {
        encoder.encodeString(value.name.lowercase())
    }
}

/**
 * Decodes a JSON array of [Message] element-by-element so one malformed entry
 * never drops the enclosing [Bot], [Room], or [ThreadPage]. When full decoding
 * fails for an element, basic fields (`id`, `parentId`, `at`, `role`, `kind`,
 * `text`, `from`) are salvaged so the `parentId` chain stays intact.
 */
object ResilientMessageListSerializer : KSerializer<List<Message>> {
    private val delegate = ListSerializer(Message.serializer())
    override val descriptor: SerialDescriptor = delegate.descriptor

    override fun deserialize(decoder: Decoder): List<Message> {
        val input = decoder as? JsonDecoder ?: return delegate.deserialize(decoder)
        val array = input.decodeJsonElement() as? JsonArray ?: return emptyList()
        val json = input.json
        return array.mapNotNull { item ->
            runCatching { json.decodeFromJsonElement(Message.serializer(), item) }
                .getOrElse { salvageMessage(json, item) }
        }
    }

    override fun serialize(encoder: Encoder, value: List<Message>) {
        delegate.serialize(encoder, value)
    }

    private fun salvageMessage(json: Json, element: JsonElement): Message? {
        val obj = element as? JsonObject ?: return null
        val id = (obj["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            ?.takeIf { it.isNotBlank() }
            ?: return null
        val parentId = (obj["parentId"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val at = (obj["at"] as? JsonPrimitive)?.doubleOrNull ?: 0.0
        val role = when ((obj["role"] as? JsonPrimitive)?.takeIf { it.isString }?.content) {
            "user" -> Message.Role.USER
            else -> Message.Role.BOT
        }
        val kind = when ((obj["kind"] as? JsonPrimitive)?.takeIf { it.isString }?.content) {
            "text" -> Message.Kind.TEXT
            "options" -> Message.Kind.OPTIONS
            "activity" -> Message.Kind.ACTIVITY
            "screen" -> Message.Kind.SCREEN
            "digest" -> Message.Kind.DIGEST
            "compaction" -> Message.Kind.COMPACTION
            "widget" -> Message.Kind.WIDGET
            "secret" -> Message.Kind.SECRET
            else -> Message.Kind.UNKNOWN
        }
        val text = (obj["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        val from = obj["from"]?.let { fromEl ->
            runCatching { json.decodeFromJsonElement(Sender.serializer(), fromEl) }.getOrNull()
        }
        // A broken peerAsk must never drop the message or claim it is the person's own:
        // only a decodable envelope is restored.
        val peerAsk = obj["peerAsk"]?.let { peerEl ->
            runCatching { json.decodeFromJsonElement(PeerAsk.serializer(), peerEl) }.getOrNull()
        }
        return Message(
            id = id,
            role = role,
            kind = kind,
            at = at,
            text = text,
            parentId = parentId,
            from = from,
            peerAsk = peerAsk,
        )
    }
}

/**
 * Decodes a JSON array of [BotTask] element-by-element inside `runCatching`,
 * skipping only unparseable items so a malformed task never drops its parent
 * [Bot] or [Room].
 */
object ResilientBotTaskListSerializer : KSerializer<List<BotTask>> {
    private val delegate = ListSerializer(BotTask.serializer())
    override val descriptor: SerialDescriptor = delegate.descriptor

    override fun deserialize(decoder: Decoder): List<BotTask> {
        val input = decoder as? JsonDecoder ?: return delegate.deserialize(decoder)
        val array = input.decodeJsonElement() as? JsonArray ?: return emptyList()
        val json = input.json
        return array.mapNotNull { item ->
            runCatching { json.decodeFromJsonElement(BotTask.serializer(), item) }.getOrNull()
        }
    }

    override fun serialize(encoder: Encoder, value: List<BotTask>) {
        delegate.serialize(encoder, value)
    }
}

@Serializable
data class ModelSelection(
    val instanceId: String = "",
    val model: String = "",
    /**
     * Optional reasoning effort passed through to engines that support it.
     * Older computers omit this field, which means the engine default — and a
     * null here is *omitted* on the wire, never sent as `null`, so an old
     * server's validator does not see a field it does not know.
     */
    val effort: String? = null,
)

/**
 * The bot that opened a thread, on itself or on a teammate. Absent — which is
 * every thread from an older computer — means the person opened it.
 */
@Serializable
data class ThreadOpener(
    val botId: String = "",
    val name: String = "",
    val delegationId: String? = null,
    val at: Double = 0.0,
    /** Set when a burst of bot-opened threads should stay out of the sidebar. */
    val burstId: String? = null,
)

/**
 * The bot that closed a thread with close_thread, once its result was read.
 * Absent means the thread is open; the computer clears it the moment a new
 * turn starts there, so a reopened thread simply loses the stamp.
 */
@Serializable
data class ThreadCloser(
    val botId: String = "",
    val name: String = "",
    val at: Double = 0.0,
)

/** A folder within one bot, in the order saved on the computer. */
@Serializable
data class BotProject(val id: String = "", val name: String = "", val emoji: String? = null)

@Serializable
data class BotTask(
    val threadId: String,
    val title: String = "",
    val createdAt: Double = 0.0,
    val modelSelection: ModelSelection? = null,
    val activity: String? = null,
    val busy: Boolean? = null,
    /** This thread's own turn is done and a dispatched teammate has not
     * settled yet (#1223): a wait, never work. Newer harnesses only. */
    val waitingOnTeammate: Boolean? = null,
    /** The name current desktops send. [waitingOnTeammate] is the older one. */
    val waitingForTeammates: Boolean? = null,
    val unread: Boolean? = null,
    val approvalMode: String? = null,
    val autoApprove: Boolean? = null,
    val alwaysAllow: List<String>? = null,
    val projectId: String? = null,
    val openedBy: ThreadOpener? = null,
    val closedBy: ThreadCloser? = null,
    /** The person put this thread away. Present means archived — a stamp of
     * 0 is still archived, because the task API accepts any epoch number. */
    val archivedAt: Double? = null,
    /** Bot-only internal execution. Keep it addressable, but out of thread pickers. */
    val routineRunId: String? = null,
    /** The person pinned this thread above the update-ordered list. */
    val pinned: Boolean? = null,
    /** Newest message time. Absent on older computers; the list uses createdAt. */
    val updatedAt: Double? = null,
    /** Desktop sidebar order. Absent on older computers, which still send [updatedAt]. */
    val lastThreadOrderAt: Double? = null,
    /**
     * Asleep until: 0 is the "until new activity" sentinel and never ticks,
     * while a future epoch-milliseconds timestamp sleeps only until it
     * passes. The server drops expired snoozes from snapshots; the phone
     * still checks the clock, because a live stream never refreshes one.
     */
    val snoozedUntil: Double? = null,
    val usage: TaskUsage? = null,
    /** The newest message on screen the last time the person read this conversation. */
    val lastReadMessageId: String? = null,
)

@Serializable
data class TaskUsage(
    val input: Long = 0,
    val output: Long = 0,
    /** The share of [input] the model re-read from cache. */
    val cachedInput: Long? = null,
    /** Null until any turn reported a cost. */
    val costUsd: Double? = null,
    val turns: Int = 0,
)

/** The time the thread list sorts and stamps by. Desktop order is
 * [lastThreadOrderAt], then the phone still falls back through [updatedAt]
 * for computers that have not sent the newer field. */
val BotTask.listStamp: Double
    get() = lastThreadOrderAt ?: updatedAt ?: createdAt

/** The thread list's quiet second line, worded as the desktop words it. */
fun BotTask.openedByLabel(lang: UiLanguage = UiLanguage.EN): String? =
    openedBy?.let { lang.pick(en = "opened by ${it.name}", zh = "由 ${it.name} 创建") }

/** A bot closed this thread and nothing has happened there since. */
val BotTask.isClosed: Boolean
    get() = closedBy != null

/** Archived is the presence of the stamp, not its value: archivedAt 0 counts. */
val BotTask.isArchived: Boolean
    get() = archivedAt != null

/**
 * Snoozed means asleep right now: 0 is the "until new activity" sentinel and
 * sleeps until woken, while a timestamp sleeps only until it passes
 * (`isSnoozed` in `SidebarThreadRow.tsx`).
 */
fun BotTask.isSnoozed(now: Long = System.currentTimeMillis()): Boolean =
    snoozedUntil != null && (snoozedUntil == 0.0 || snoozedUntil > now)

/**
 * The one line under a title: who closed it once a bot has, "Archived" while
 * it stays filed away, "Snoozed" while it sleeps, otherwise who opened it,
 * otherwise nothing. Closed wins because it is the newer fact; archived and
 * snoozed win over the opener because they explain why the row sits where
 * it does.
 */
fun BotTask.bylineLabel(now: Long = System.currentTimeMillis(), lang: UiLanguage = UiLanguage.EN): String? =
    when {
        closedBy != null -> lang.pick(en = "closed by ${closedBy.name}", zh = "由 ${closedBy.name} 关闭")
        isArchived -> lang.pick(en = "Archived", zh = "已归档")
        isSnoozed(now) -> lang.pick(en = "Snoozed", zh = "已稍后提醒")
        else -> openedByLabel(lang)
    }

@Serializable
data class Bot(
    val id: String,
    val threadId: String,
    val name: String = "",
    val title: String = "",
    val description: String = "",
    val notifications: Boolean = false,
    val color: String = "",
    val unread: Boolean = false,
    val modelSelection: ModelSelection = ModelSelection(),
    val createdAt: Double = 0.0,
    val avatarUrl: String? = null,
    val avatarCrop: AvatarCrop? = null,
    val busy: Boolean? = null,
    val activity: String? = null,
    /** A dispatched teammate has not settled; the bot waits, it does not work. */
    val waitingOnTeammate: Boolean? = null,
    val pinned: Boolean? = null,
    val hidden: Boolean? = null,
    /** Desktop sidebar section. Missing or blank means the built-in Bots area. */
    val section: String? = null,
    val chiefOfStaff: Boolean? = null,
    /** ask, auto, full, or custom; null when paired to an older harness. */
    val approvalMode: String? = null,
    val autoApprove: Boolean? = null,
    val alwaysAllow: List<String>? = null,
    val computer: String? = null,
    val cloudBackend: String? = null,
    val speakReplies: Boolean? = null,
    val voice: String? = null,
    val mascotExpression: String? = null,
    /**
     * Which body from the mascot body catalog this bot wears. Absent (an older
     * harness included) means the shipped `cursor` silhouette.
     */
    val mascotBody: String? = null,
    val mascotMaterial: String? = null,
    val mascotBodyColor: String? = null,
    val mascotFaceColor: String? = null,
    @Serializable(with = ResilientBotTaskListSerializer::class)
    val tasks: List<BotTask>? = null,
    @Serializable(with = ResilientMessageListSerializer::class)
    val messages: List<Message>? = null,
    val activeLeafId: String? = null,
    val hasMore: Boolean? = null,
    val projects: List<BotProject>? = null,
    val cwd: String? = null,
    val paused: Boolean? = null,
    val soul: String? = null,
    /** Desktop main thread. [forTask] overwrites [threadId] with the open thread and leaves this. */
    val mainThreadId: String? = null,
)

/** Project only task-local controls; the original fleet record stays profile-global. */
fun Bot.forTask(requestedThreadId: String): Bot? {
    val task = tasks?.firstOrNull { it.threadId == requestedThreadId }
    if (task == null) return takeIf { threadId == requestedThreadId }
    val selected = threadId == requestedThreadId
    return copy(
        threadId = requestedThreadId,
        modelSelection = task.modelSelection ?: modelSelection,
        busy = task.busy ?: if (selected) busy else false,
        activity = task.activity ?: if (selected) activity else null,
        waitingOnTeammate = when {
            task.waitingForTeammates == true || task.waitingOnTeammate == true -> true
            task.waitingForTeammates == null && task.waitingOnTeammate == null ->
                if (selected) waitingOnTeammate else null
            else -> false
        },
        unread = task.unread ?: if (selected) unread else false,
        approvalMode = task.approvalMode ?: task.autoApprove?.let { if (it) "auto" else "ask" } ?: approvalMode,
        autoApprove = task.autoApprove ?: autoApprove,
        alwaysAllow = task.alwaysAllow ?: alwaysAllow,
        messages = if (selected) messages else null,
        activeLeafId = if (selected) activeLeafId else null,
        hasMore = if (selected) hasMore else null,
    )
}

@Serializable(with = AvatarCropSerializer::class)
enum class AvatarCrop { MASCOT, CIRCLE, ROUNDED, SQUARE }

object AvatarCropSerializer : KSerializer<AvatarCrop> {
    override val descriptor = PrimitiveSerialDescriptor("AvatarCrop", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): AvatarCrop {
        val raw = decoder.decodeString()
        return AvatarCrop.entries.firstOrNull { it.name.lowercase() == raw }
            ?: AvatarCrop.MASCOT
    }

    override fun serialize(encoder: Encoder, value: AvatarCrop) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class GroupResponder(val kind: String = "auto", val botId: String? = null)

/**
 * What the desktop's sidebar-sections meta route says about departments.
 * Deliberately minimal: only the per-section accent names and the rule-floor
 * label are kept. Anything else the computer sends (member emails and the
 * like) is ignored by [CompanionJson], never stored.
 */
@Serializable
data class DepartmentMeta(
    /** Section name to one of the twelve `MAUS_COLOR_NAMES`. */
    val colors: Map<String, String> = emptyMap(),
    val ruleFloor: String? = null,
)

@Serializable
data class Room(
    val id: String,
    val threadId: String,
    val name: String,
    val memberIds: List<String> = emptyList(),
    val defaultResponder: GroupResponder = GroupResponder("auto"),
    val bulletin: String = "",
    val unread: Boolean = false,
    val createdAt: Double = 0.0,
    val dm: Boolean? = null,
    /** Desktop sidebar section. Missing or blank means the built-in Channels area. */
    val section: String? = null,
    /**
     * How the desktop opens this room. `"department"` marks a department group
     * chat outright; older computers omit it, so membership still falls back
     * to the section rule.
     */
    val defaultKind: String? = null,
    val busyBotId: String? = null,
    /** Independent user conversations in this channel. DMs omit this field. */
    @Serializable(with = ResilientBotTaskListSerializer::class)
    val tasks: List<BotTask>? = null,
    @Serializable(with = ResilientMessageListSerializer::class)
    val messages: List<Message>? = null,
    val hasMore: Boolean? = null,
    /** Desktop's room-level working flag; older computers omit it. */
    val working: Boolean = false,
)

@Serializable(with = FleetSerializer::class)
data class Fleet(
    val bots: List<Bot>,
    val groups: List<Room>,
    /**
     * Held sends for every bot thread, the same snapshot the bot.queued
     * frames carry. Older computers omit it; a missing or unreadable field
     * reads as absent, never as an empty queue.
     */
    val botQueuedMessages: Map<String, List<QueuedSend>>? = null,
    /** Held sends per room conversation; a computer that omits it says nothing about them. */
    val roomQueuedMessages: Map<String, List<QueuedSend>>? = null,
    /** Department order and colours the list was drawn in. */
    val sections: List<String> = emptyList(),
    val departmentMeta: DepartmentMeta = DepartmentMeta(),
)

object FleetSerializer : KSerializer<Fleet> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("Fleet")

    override fun deserialize(decoder: Decoder): Fleet {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("Fleet can only be decoded from JSON")
        val objectValue = input.decodeJsonElement().jsonObject

        fun <T> lossyArray(name: String, decode: (kotlinx.serialization.json.JsonElement) -> T): List<T> {
            val element = objectValue[name] ?: return emptyList()
            if (element is JsonNull) return emptyList()
            val array = element as? JsonArray
                ?: throw SerializationException("Fleet.$name must be an array")
            return array.mapNotNull { runCatching { decode(it) }.getOrNull() }
        }

        return Fleet(
            bots = lossyArray("bots") { input.json.decodeFromJsonElement(Bot.serializer(), it) },
            groups = lossyArray("groups") { input.json.decodeFromJsonElement(Room.serializer(), it) },
            // One malformed entry must not cost the whole fleet: the roster
            // is worth more than the queue note beside it.
            botQueuedMessages = runCatching {
                objectValue["botQueuedMessages"]?.jsonObject?.mapValues { (_, entries) ->
                    entries.jsonArray.mapNotNull { element ->
                        runCatching { element.jsonObject.queuedSendOrNull() }.getOrNull()
                    }
                }
            }.getOrNull(),
            roomQueuedMessages = runCatching {
                objectValue["roomQueuedMessages"]?.jsonObject?.mapValues { (_, entries) ->
                    entries.jsonArray.mapNotNull { element ->
                        runCatching { element.jsonObject.queuedSendOrNull() }.getOrNull()
                    }
                }
            }.getOrNull(),
            sections = objectValue["sections"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty(),
            departmentMeta = objectValue["departmentMeta"]
                ?.let { input.json.decodeFromJsonElement(DepartmentMeta.serializer(), it) } ?: DepartmentMeta(),
        )
    }

    override fun serialize(encoder: Encoder, value: Fleet) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("Fleet can only be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            put("bots", JsonArray(value.bots.map { output.json.encodeToJsonElement(Bot.serializer(), it) }))
            put("groups", JsonArray(value.groups.map { output.json.encodeToJsonElement(Room.serializer(), it) }))
            value.botQueuedMessages?.let { queues ->
                put("botQueuedMessages", buildJsonObject {
                    queues.forEach { (threadId, sends) ->
                        put(threadId, JsonArray(sends.map { it.toJsonObject() }))
                    }
                })
            }
            value.roomQueuedMessages?.let { queues ->
                put("roomQueuedMessages", buildJsonObject {
                    queues.forEach { (threadId, sends) ->
                        put(threadId, JsonArray(sends.map { it.toJsonObject() }))
                    }
                })
            }
            put("sections", JsonArray(value.sections.map(::JsonPrimitive)))
            put("departmentMeta", output.json.encodeToJsonElement(DepartmentMeta.serializer(), value.departmentMeta))
        })
    }
}

@Serializable
data class ThreadPage(
    @Serializable(with = ResilientMessageListSerializer::class)
    val messages: List<Message> = emptyList(),
    val hasMore: Boolean? = null,
    val activeLeafId: String? = null,
)

@Serializable
data class SearchHit(
    val threadId: String,
    val messageId: String,
    val at: Double,
    val role: Message.Role,
    val kind: Message.Kind,
    val snippet: String,
    val matchStart: Int,
    val matchLength: Int,
    val botId: String? = null,
    val groupId: String? = null,
    val name: String,
    val task: String? = null,
    val onActivePath: Boolean,
) {
    val id: String get() = "$threadId:$messageId"
}

data class TranscriptExport(val data: ByteArray, val filename: String, val contentType: String)

@Serializable
data class PairedDevice(
    val id: String,
    val name: String,
    val createdAt: Double,
    val lastSeenAt: Double,
)

@Serializable(with = PairResponseSerializer::class)
data class PairResponse(
    val token: String,
    val device: PairedDevice,
    val serverName: String,
    val hosts: List<String>? = null,
    val endpoints: List<CompanionEndpoint>? = null,
)

/**
 * Pairing has already minted the durable token by the time this body arrives. Endpoint metadata
 * is therefore lossy per element: a future kind or malformed advisory route cannot discard the
 * usable token and legacy host fields beside it.
 */
object PairResponseSerializer : KSerializer<PairResponse> {
    override val descriptor: SerialDescriptor = JsonObject.serializer().descriptor

    override fun deserialize(decoder: Decoder): PairResponse {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("PairResponse must be decoded from JSON")
        val value = input.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("PairResponse must be a JSON object")
        val json = input.json
        val token = json.decodeFromJsonElement<String>(
            value["token"] ?: throw SerializationException("PairResponse.token is required"),
        )
        val device = json.decodeFromJsonElement<PairedDevice>(
            value["device"] ?: throw SerializationException("PairResponse.device is required"),
        )
        val serverName = json.decodeFromJsonElement<String>(
            value["serverName"] ?: throw SerializationException("PairResponse.serverName is required"),
        )
        val hosts = value["hosts"]?.takeUnless { it is JsonNull }?.let {
            json.decodeFromJsonElement<List<String>>(it)
        }
        val endpoints = when (val element = value["endpoints"]) {
            null -> null
            is JsonArray -> element.mapNotNull { candidate ->
                runCatching { json.decodeFromJsonElement<CompanionEndpoint>(candidate) }.getOrNull()
            }
            // The field is advisory and the token already exists. A malformed container is
            // discarded just like malformed entries, but is handled explicitly rather than
            // becoming an empty array through a nullable cast.
            else -> emptyList()
        }
        return PairResponse(token, device, serverName, hosts, endpoints)
    }

    override fun serialize(encoder: Encoder, value: PairResponse) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("PairResponse must be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            put("token", value.token)
            put("device", output.json.encodeToJsonElement(value.device))
            put("serverName", value.serverName)
            value.hosts?.let { put("hosts", output.json.encodeToJsonElement(it)) }
            value.endpoints?.let { put("endpoints", output.json.encodeToJsonElement(it)) }
        })
    }
}

/** Non-secret connection snapshot returned by GET /api/companion/endpoints. */
@Serializable(with = CompanionConnectionMetadataSerializer::class)
data class CompanionConnectionMetadata(
    val serverName: String,
    val hosts: List<String>? = null,
    val endpoints: List<CompanionEndpoint>,
)

/**
 * Refresh metadata also drops malformed individual routes, but unlike PairResponse it is a
 * replacement snapshot. With no usable route the whole response is rejected so callers retain
 * their last known-good connection.
 */
object CompanionConnectionMetadataSerializer : KSerializer<CompanionConnectionMetadata> {
    override val descriptor: SerialDescriptor = JsonObject.serializer().descriptor

    override fun deserialize(decoder: Decoder): CompanionConnectionMetadata {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("Companion connection metadata must be JSON")
        val value = input.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("Companion connection metadata must be a JSON object")
        val json = input.json
        val serverName = json.decodeFromJsonElement<String>(
            value["serverName"]
                ?: throw SerializationException("Companion connection metadata needs serverName"),
        )
        val hosts = value["hosts"]?.takeUnless { it is JsonNull }?.let {
            json.decodeFromJsonElement<List<String>>(it)
        }
        val decoded = (value["endpoints"] as? JsonArray).orEmpty().mapNotNull { element ->
            runCatching { json.decodeFromJsonElement<CompanionEndpoint>(element) }.getOrNull()
        }
        val endpoints = decoded.withIndex()
            .sortedWith(compareBy<IndexedValue<CompanionEndpoint>> { it.value.priority }.thenBy { it.index })
            .map { it.value }
            .distinctBy { it.url }
            .take(8)
        if (endpoints.isEmpty()) {
            throw SerializationException(
                "Companion endpoint metadata must contain at least one valid route.",
            )
        }
        return CompanionConnectionMetadata(serverName, hosts, endpoints)
    }

    override fun serialize(encoder: Encoder, value: CompanionConnectionMetadata) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("Companion connection metadata must be JSON")
        output.encodeJsonElement(buildJsonObject {
            put("serverName", value.serverName)
            value.hosts?.let { put("hosts", output.json.encodeToJsonElement(it)) }
            put("endpoints", output.json.encodeToJsonElement(value.endpoints))
        })
    }
}

@Serializable(with = CloudDesktopSessionSerializer::class)
data class CloudDesktopSession(val url: URI)

object CloudDesktopSessionSerializer : KSerializer<CloudDesktopSession> {
    @Serializable
    private data class Wire(@SerialName("joinUrl") val joinUrl: String)

    override val descriptor: SerialDescriptor = Wire.serializer().descriptor

    override fun deserialize(decoder: Decoder): CloudDesktopSession {
        val raw = Wire.serializer().deserialize(decoder).joinUrl
        val parsed = runCatching { URI(raw) }.getOrNull()
        if (parsed == null || !parsed.scheme.equals("https", ignoreCase = true) || parsed.host.isNullOrEmpty()) {
            throw SerializationException("Cloud desktop URL must be HTTPS with a host")
        }
        return CloudDesktopSession(parsed)
    }

    override fun serialize(encoder: Encoder, value: CloudDesktopSession) {
        Wire.serializer().serialize(encoder, Wire(value.url.toASCIIString()))
    }
}

@Serializable
data class ProviderSnapshot(
    val state: String,
    val reason: String? = null,
    val authenticated: Boolean? = null,
    val version: String? = null,
) {
    val isAvailable: Boolean get() = state == "available"
}

@Serializable
data class ModelOption(val id: String, val label: String, val effortLevels: List<String>? = null)

@Serializable
data class ModelCatalog(
    @SerialName("default") val defaultModel: String,
    val options: List<ModelOption>,
)

@Serializable
data class Instance(
    val instanceId: String,
    val driverKind: String,
    val displayName: String? = null,
    val snapshot: ProviderSnapshot,
    val models: ModelCatalog,
    /** Older computers omit capabilities; omission is intentionally not permission. */
    val capabilities: InstanceCapabilities? = null,
) {
    val id: String get() = instanceId
}

/**
 * The small, phone-safe part of an engine's capabilities. Missing capabilities
 * or effort levels mean the engine offers no reasoning control.
 */
@Serializable
data class InstanceCapabilities(
    val images: Boolean? = null,
    val effortLevels: List<String>? = null,
    /**
     * The engine can take a message into a turn that is already running.
     * Engines without it hold mid-turn sends until the turn settles, which is
     * a different promise and deserves different words in the composer.
     */
    val queueing: Boolean? = null,
)

@Serializable
data class InstanceList(val instances: List<Instance>)

/**
 * A reply split into utterances the computer can voice, and whether it can
 * voice them at all — `POST /api/tts/prepare`.
 */
@Serializable
data class PreparedSpeech(val ready: Boolean, val utterances: List<String>)

/**
 * Which engine actually speaks. `VoiceProvider` in `server/tts/index.ts`;
 * [wire] is the exact string the config write carries, and [fromWire] applies
 * the server's own fallback: a missing field — an older desktop that predates
 * the choice — and a provider this build has never heard of both mean
 * ElevenLabs, keeping an unrecognised engine from being explained with copy
 * written for a different one.
 */
enum class VoiceProvider(val wire: String) {
    ELEVENLABS("elevenlabs"),
    FISH("fish"),
    SYSTEM("system"),
    CHATTERBOX("chatterbox");

    companion object {
        fun fromWire(value: String?): VoiceProvider = entries.firstOrNull { it.wire == value } ?: ELEVENLABS
    }
}

@Serializable
data class ConfigFlag(
    val configured: Boolean,
    val apiKeyConfigured: Boolean? = null,
    val ready: Boolean? = null,
    val voice: String? = null,
    /**
     * The voice engine, absent on desktops older than the built-in provider.
     * Read it through `ConfigStatus.voiceProvider`, which applies the
     * server's own fallback; nothing should compare this string directly.
     */
    val provider: String? = null,
)

@Serializable
data class Profile(val name: String, val email: String)

@Serializable
data class LiveConfigStatus(
    val configured: Boolean = false,
    val provider: String? = null,
    val voice: String? = null,
    val idleMinutes: Int? = null,
)

@Serializable
data class LiveCallInfo(
    val callId: String,
    val status: String = "connecting",
    val endReason: String? = null,
    val error: String? = null,
)

@Serializable
data class LiveGeminiSession(
    val session_id: String,
    val ws_url: String? = null,
    val token: String? = null,
    val model: String? = null,
)

@Serializable
data class LiveTransport(
    val type: String,
    val relayToken: String? = null,
    val session: LiveGeminiSession? = null,
    val sdp: String? = null,
)

@Serializable
data class LiveSessionResponse(
    val call: LiveCallInfo,
    val transport: LiveTransport,
)

@Serializable
data class LiveRelayCommand(
    val type: String? = null,
    val delegationId: String? = null,
    val content: String? = null,
    val kind: String? = null,
)

@Serializable
data class LiveRelayResponse(
    val closed: Boolean = false,
    val commands: List<LiveRelayCommand> = emptyList(),
)

@Serializable
data class ConfigStatus(
    val composio: ConfigFlag? = null,
    val box: ConfigFlag? = null,
    val tts: ConfigFlag? = null,
    val live: LiveConfigStatus? = null,
    val imageGen: ConfigFlag? = null,
    val profile: Profile? = null,
) {
    /**
     * "This engine can speak", not "a key is on file" — under the built-in
     * provider `providerConfigured` in `server/tts/index.ts` reports whether
     * the computer has usable voices, and no credential exists at all. The
     * flag stays provider-neutral; only the reason behind it changes.
     */
    val isTTSConfigured: Boolean
        get() = tts?.configured == true || tts?.apiKeyConfigured == true

    val hasWorkspaceDefaultVoice: Boolean
        get() = !tts?.voice.isNullOrBlank()

    fun canSpeak(agentVoice: String?): Boolean =
        isTTSConfigured && (!agentVoice.isNullOrBlank() || hasWorkspaceDefaultVoice)

    /**
     * `voiceProvider(cfg)` in `server/tts/index.ts`: only a known, exact wire
     * value selects its engine. Everything else falls back to ElevenLabs
     * through [VoiceProvider.fromWire], which is the server's own rule.
     */
    val voiceProvider: VoiceProvider
        get() = VoiceProvider.fromWire(tts?.provider)
}

object ConnectedAppsRules {
    const val MAX_ACCOUNT_ALIAS_LENGTH = 64
    const val MAX_ACCOUNTS_PER_CONNECTOR = 5
    const val PRIMARY_ACCOUNT_LABEL = "Primary account"

    val firstAccountAlias: String? = null

    fun additionalAccountAlias(input: String): String? =
        trimmedAlias(input)?.take(MAX_ACCOUNT_ALIAS_LENGTH)

    fun canAddAnotherAccount(accounts: List<ConnectorAccount>): Boolean =
        accounts.size < MAX_ACCOUNTS_PER_CONNECTOR

    internal fun trimmedAlias(input: String?): String? =
        input?.trim { it.isWhitespace() }?.takeIf { it.isNotEmpty() }
}

@Serializable
data class ConnectorCard(
    val slug: String,
    val label: String,
    val blurb: String,
    val logo: String? = null,
    val domain: String? = null,
) {
    val id: String get() = slug
}

@Serializable
data class ConnectorAccount(
    val id: String,
    val alias: String? = null,
    val status: String,
) {
    val displayName: String
        get() = ConnectedAppsRules.trimmedAlias(alias) ?: ConnectedAppsRules.PRIMARY_ACCOUNT_LABEL

    val isActive: Boolean
        get() = status.trim { it.isWhitespace() }.uppercase() == "ACTIVE"
}

@Serializable
data class ConnectorStatus(
    val connected: Boolean,
    val pending: Boolean? = null,
    val status: String? = null,
    val accounts: List<ConnectorAccount>? = null,
)

@Serializable
data class ConnectorCatalog(
    val configured: Boolean,
    val mode: String? = null,
    val source: String? = null,
    val cards: List<ConnectorCard>,
)

@Serializable
data class ConnectorStatuses(
    val configured: Boolean,
    val services: Map<String, ConnectorStatus>,
    /**
     * "ok", "unavailable", or absent on a desktop that predates the field.
     * Read it through `isAuthoritative`; nothing should compare it directly.
     */
    val credentialStore: String? = null,
) {
    /**
     * Whether `services` is an inventory or an admission of ignorance.
     *
     * `server/index.ts` answers an unreadable Composio credential store with
     * an empty map *and* `credentialStore: "unavailable"`, because not being
     * able to read the store means we do not know what is connected — which
     * is not the same as knowing nothing is. An empty map that arrives this
     * way must never be shown as "nothing is connected"; every account may
     * still be live on the computer.
     *
     * Only that exact string withdraws the claim. "ok" is authoritative, and
     * so is a missing field: a desktop old enough not to send it would
     * otherwise have every answer treated as unknowable.
     */
    val isAuthoritative: Boolean
        get() = credentialStore != "unavailable"
}

@Serializable(with = BotProfilePatchSerializer::class)
data class BotProfilePatch(
    val name: String? = null,
    val title: String? = null,
    val description: String? = null,
    val notifications: Boolean? = null,
    val avatarUrl: AvatarURL? = null,
    val avatarCrop: AvatarCrop? = null,
    val voice: String? = null,
    val speakReplies: Boolean? = null,
) {
    sealed interface AvatarURL {
        data class Set(val path: String) : AvatarURL
        data object Clear : AvatarURL
    }
}

object BotProfilePatchSerializer : KSerializer<BotProfilePatch> {
    private val fieldNames = setOf(
        "name",
        "title",
        "description",
        "notifications",
        "avatarUrl",
        "avatarCrop",
        "voice",
        "speakReplies",
    )

    override val descriptor = buildClassSerialDescriptor("BotProfilePatch") {
        element<String>("name", isOptional = true)
        element<String>("title", isOptional = true)
        element<String>("description", isOptional = true)
        element<Boolean>("notifications", isOptional = true)
        element<JsonElement>("avatarUrl", isOptional = true)
        element<String>("avatarCrop", isOptional = true)
        element<String>("voice", isOptional = true)
        element<Boolean>("speakReplies", isOptional = true)
    }

    override fun serialize(encoder: Encoder, value: BotProfilePatch) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("BotProfilePatch can only be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            value.name?.let { put("name", it) }
            value.title?.let { put("title", it) }
            value.description?.let { put("description", it) }
            value.notifications?.let { put("notifications", it) }
            when (val avatarUrl = value.avatarUrl) {
                is BotProfilePatch.AvatarURL.Set -> put("avatarUrl", avatarUrl.path)
                BotProfilePatch.AvatarURL.Clear -> put("avatarUrl", JsonNull)
                null -> Unit
            }
            value.avatarCrop?.let { put("avatarCrop", it.name.lowercase()) }
            value.voice?.let { put("voice", it) }
            value.speakReplies?.let { put("speakReplies", it) }
        })
    }

    override fun deserialize(decoder: Decoder): BotProfilePatch {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("BotProfilePatch can only be decoded from JSON")
        val value = input.decodeJsonElement().jsonObject
        val unknown = value.keys - fieldNames
        if (unknown.isNotEmpty()) {
            throw SerializationException("Unsupported profile field: ${unknown.first()}")
        }

        fun string(name: String): String? {
            val element = value[name] ?: return null
            if (element is JsonNull) throw SerializationException("$name must be a string")
            val primitive = element as? JsonPrimitive
                ?: throw SerializationException("$name must be a string")
            if (!primitive.isString) throw SerializationException("$name must be a string")
            return primitive.content
        }

        fun boolean(name: String): Boolean? {
            val element = value[name] ?: return null
            val primitive = element as? JsonPrimitive
                ?: throw SerializationException("$name must be true or false")
            return primitive.booleanOrNull
                ?: throw SerializationException("$name must be true or false")
        }

        val avatarUrl = when (val element = value["avatarUrl"]) {
            null -> null
            JsonNull -> BotProfilePatch.AvatarURL.Clear
            else -> BotProfilePatch.AvatarURL.Set(string("avatarUrl")!!)
        }
        val crop = string("avatarCrop")?.let { raw ->
            AvatarCrop.entries.firstOrNull { it.name.lowercase() == raw }
                ?: AvatarCrop.MASCOT
        }
        return BotProfilePatch(
            name = string("name"),
            title = string("title"),
            description = string("description"),
            notifications = boolean("notifications"),
            avatarUrl = avatarUrl,
            avatarCrop = crop,
            voice = string("voice"),
            speakReplies = boolean("speakReplies"),
        )
    }
}

@Serializable
data class Voice(
    val id: String,
    val label: String,
    val description: String? = null,
)

@Serializable
data class RoutineSchedule(
    val type: Kind,
    val at: Double? = null,
    val time: String? = null,
    val weekdays: List<Int>? = null,
    val everyMinutes: Int? = null,
    val anchorAt: Long? = null,
    /** A daily repeat runs no earlier than this instant (epoch ms). */
    val startsAt: Long? = null,
) {
    @Serializable(with = RoutineScheduleKindSerializer::class)
    enum class Kind { ONCE, DAILY, INTERVAL, UNKNOWN }

    companion object {
        fun once(atMillis: Double): RoutineSchedule = RoutineSchedule(Kind.ONCE, at = atMillis)

        fun daily(time: String, weekdays: List<Int>, startsAt: Long? = null): RoutineSchedule =
            RoutineSchedule(Kind.DAILY, time = time, weekdays = weekdays, startsAt = startsAt)

        fun interval(everyMinutes: Int, anchorAtMillis: Long): RoutineSchedule =
            RoutineSchedule(
                Kind.INTERVAL,
                everyMinutes = everyMinutes,
                anchorAt = anchorAtMillis,
            )
    }
}

object RoutineScheduleKindSerializer : KSerializer<RoutineSchedule.Kind> {
    override val descriptor = PrimitiveSerialDescriptor("RoutineSchedule.Kind", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): RoutineSchedule.Kind = when (decoder.decodeString()) {
        "once" -> RoutineSchedule.Kind.ONCE
        "daily" -> RoutineSchedule.Kind.DAILY
        "interval" -> RoutineSchedule.Kind.INTERVAL
        else -> RoutineSchedule.Kind.UNKNOWN
    }

    override fun serialize(encoder: Encoder, value: RoutineSchedule.Kind) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class Routine(
    val id: String,
    val name: String,
    val prompt: String,
    val botId: String,
    val runOn: String,
    val enabled: Boolean,
    val schedule: RoutineSchedule,
    /** Legacy calendar/display length retained for older desktop compatibility. */
    val durationMinutes: Int,
    /** Optional execution guard. Missing means the routine has no time limit. */
    val timeoutMinutes: Int? = null,
    /** Each run continues the previous run's conversation. Absent means every run starts fresh. */
    val sameConversation: Boolean? = null,
    val nextRunAt: Double? = null,
    val createdAt: Double,
    val updatedAt: Double,
) {
    val runLocation: RoutineRunLocation
        get() = RoutineRunLocation.entries.firstOrNull { it.wireValue == runOn }
            ?: RoutineRunLocation.MAUS

    fun canToggle(atMillis: Double = System.currentTimeMillis().toDouble()): Boolean = when (schedule.type) {
        RoutineSchedule.Kind.DAILY -> true
        RoutineSchedule.Kind.INTERVAL ->
            (schedule.everyMinutes ?: 0) in 5..1_440 && schedule.anchorAt != null
        RoutineSchedule.Kind.ONCE -> (schedule.at ?: Double.NEGATIVE_INFINITY) > atMillis
        RoutineSchedule.Kind.UNKNOWN -> false
    }
}

@Serializable
data class RoutineRun(
    val id: String,
    val routineId: String,
    val routineName: String,
    val prompt: String? = null,
    /** Legacy calendar/display length snapshot. */
    val durationMinutes: Int? = null,
    /** Optional execution-guard snapshot. */
    val timeoutMinutes: Int? = null,
    val botId: String,
    val runOn: String,
    val scheduledFor: Double,
    val status: String,
    val manual: Boolean,
    val triggerSource: String? = null,
    val threadId: String? = null,
    val startedAt: Double? = null,
    val finishedAt: Double? = null,
    val output: String? = null,
    val error: String? = null,
    val createdAt: Double,
    val seenAt: Double? = null,
)

@Serializable
data class RoutineInput(
    val name: String,
    val prompt: String,
    val botId: String,
    val runOn: String = "maus",
    val schedule: RoutineSchedule,
    /** Still required by older paired desktops; it is not the execution timeout. */
    val durationMinutes: Int = 30,
    /** A value replaces the stored limit; null leaves it unchanged on PATCH. */
    val timeoutMinutes: Int? = null,
    /** Interpreted by CompanionClient as an explicit JSON null. */
    @kotlinx.serialization.Transient val clearTimeout: Boolean = false,
)

@Serializable
enum class RoutineRunLocation(val wireValue: String) {
    @SerialName("maus")
    MAUS("maus"),

    @SerialName("cloud")
    CLOUD("cloud"),
}

data class RoutineRunAvailability(
    val cloudConfigured: Boolean,
    val cloudInstanceAvailable: Boolean,
) {
    constructor(config: ConfigStatus?, instances: List<Instance>) : this(
        cloudConfigured = config?.box?.configured == true,
        cloudInstanceAvailable = instances.any {
            it.driverKind == "boxAgent" && it.snapshot.isAvailable
        },
    )

    val cloudReady: Boolean get() = cloudConfigured && cloudInstanceAvailable

    fun canSelect(location: RoutineRunLocation, preserving: RoutineRunLocation): Boolean =
        location == RoutineRunLocation.MAUS || cloudReady || preserving == RoutineRunLocation.CLOUD
}

@Serializable
data class APIErrorBody(val error: String, val canOpenOutside: Boolean = false)

data class ScreenFrame(val png: String, val mime: String) {
    val data: ByteArray?
        get() = try {
            Base64.getDecoder().decode(png)
        } catch (_: IllegalArgumentException) {
            null
        }
}

@Serializable
data class CreatedBot(val bot: Bot)

@Serializable
data class CreatedRoom(val group: Room)

@Serializable
internal data class SearchResponse(val hits: List<SearchHit>)

@Serializable
internal data class MessageResponse(val message: Message)

@Serializable
internal data class EditResponse(val message: Message? = null)

@Serializable
internal data class ActiveBranchResponse(val activeLeafId: String)

@Serializable
internal data class BotResponse(val bot: Bot)

@Serializable
internal data class RoomResponse(val group: Room)

/** The narrow sidebar organizer route returns just the affected bots. */
@Serializable
internal data class SidebarSectionResponse(val section: String, val bots: List<Bot>)

@Serializable
internal data class VoiceListResponse(val voices: List<Voice>, val error: String? = null)

@Serializable
internal data class AttachmentResponse(val path: String, val mime: String, val bytes: Int)

@Serializable
internal data class FileUploadResponse(val path: String, val name: String, val mime: String, val bytes: Int)

@Serializable
internal data class GeneratedAvatarResponse(val avatarUrl: String, val bot: Bot)

@Serializable
internal data class ClaudeUpdateResponse(val version: String)

@Serializable
data class RoutinesResponse(val routines: List<Routine>, val runs: List<RoutineRun>)

@Serializable
internal data class RoutineResponse(val routine: Routine)

@Serializable
internal data class RoutineRunResponse(val run: RoutineRun)

@Serializable
internal data class ConnectorAuthorizationResponse(val url: String)

@Serializable
data class BotOverviewWho(val name: String, val title: String, val blurb: String, val soulLead: String)

@Serializable
data class BotOverviewRecent(val at: Double, val summary: String)

@Serializable
data class BotOverview(
    val who: BotOverviewWho,
    val does: List<String> = emptyList(),
    val reaches: List<String> = emptyList(),
    val wont: List<String> = emptyList(),
    val recent: List<BotOverviewRecent> = emptyList(),
)

/** Native server sessions returned by POST /api/auth/pair. */
@Serializable
data class ServerPairResponse(
    val token: String,
    val session: ServerSession,
    val environment: ServerEnvironment,
)

@Serializable
data class ServerSession(val id: String, val label: String, val scopes: List<String>)

@Serializable
data class ServerEnvironment(val environmentId: String, val label: String)

/** A file, image or voice attachment on a message. Unknown attachment kinds remain decodable and are not rendered. */
@Serializable
data class MessageImageAttachment(
    val kind: String = "",
    val path: String? = null,
    val mime: String? = null,
    /** `kind == "audio"`: the server's duration estimate, used until the player loads metadata. */
    val durationMs: Double? = null,
    /** `kind == "file"`: the original file name shown on the desktop file card; falls back to the path's basename. */
    val name: String? = null,
)

/** The conversation an inbox line came from; `groupId` is set when that is a room, whichever bot wrote it. */
@Serializable
data class InboxOrigin(
    val botId: String,
    val threadId: String,
    val title: String? = null,
    val groupId: String? = null,
    val messageId: String? = null,
)

@Serializable
data class InboxRow(
    val id: String,
    val kind: String? = null,
    val tab: String? = null,
    val origin: InboxOrigin? = null,
    val text: String? = null,
    val at: Double = 0.0,
    val unread: Boolean = false,
)

@Serializable
data class InboxView(
    val botId: String? = null,
    val threadId: String? = null,
    val rows: List<InboxRow> = emptyList(),
)

@Serializable
data class BotSkillItem(
    val name: String,
    val description: String = "",
    val enabled: Boolean = true,
    val editable: Boolean = false,
    val origin: String? = null,
    val source: String? = null,
)

@Serializable
data class BotSkillsResponse(
    val skills: List<BotSkillItem> = emptyList(),
)

@Serializable
data class BotMemoryFileResponse(
    val path: String? = null,
    val text: String = "",
    val exists: Boolean? = null,
)

@Serializable
data class BotMemoryTopicItem(
    val path: String,
    val title: String? = null,
    val description: String? = null,
)

@Serializable
data class BotMemoryMineResponse(
    val files: List<BotMemoryTopicItem> = emptyList(),
)

@Serializable
data class BotActivityRow(
    val id: String? = null,
    val threadId: String? = null,
    val tool: String? = null,
    val name: String? = null,
    val title: String? = null,
    val target: String? = null,
    val detail: String? = null,
    val outcome: String? = null,
    val status: String? = null,
    val at: String? = null,
    val timestamp: Double? = null,
    val ok: Boolean? = null,
)

@Serializable
data class BotActivityResponse(
    val rows: List<BotActivityRow> = emptyList(),
)

@Serializable
data class BotLibraryItem(
    val id: String? = null,
    val kind: String? = null,
    val title: String? = null,
    val name: String? = null,
    val url: String? = null,
    val path: String? = null,
    val threadId: String? = null,
    val messageId: String? = null,
    val at: Double? = null,
)

@Serializable
data class BotLibraryResponse(
    val pages: List<BotLibraryItem> = emptyList(),
    val apps: List<BotLibraryItem> = emptyList(),
    val files: List<BotLibraryItem> = emptyList(),
)

@Serializable
data class BrowserSiteItem(
    val domain: String? = null,
    val host: String? = null,
    val origin: String? = null,
    val name: String? = null,
    val signedIn: Boolean? = null,
)

@Serializable
data class BrowserSitesResponse(
    val sites: List<BrowserSiteItem> = emptyList(),
    val profile: String? = null,
)

@Serializable
data class StartFreshResponse(
    val ok: Boolean = true,
)

@Serializable
data class ShareTaskResponse(
    val url: String? = null,
    val id: String? = null,
)

@Serializable
data class RoomThreadPerson(
    val id: String? = null,
    val name: String? = null,
)

@Serializable
data class RoomThreadSpeaker(
    val botId: String? = null,
    val person: RoomThreadPerson? = null,
)

@Serializable
data class RoomThreadFirst(
    val text: String = "",
    val clipped: Boolean = false,
    val speaker: RoomThreadSpeaker? = null,
    val at: Double = 0.0,
)

@Serializable
data class RoomThreadSummary(
    val threadId: String,
    val first: RoomThreadFirst? = null,
    val replies: Int = 0,
    val lastReplyAt: Double? = null,
    val repliers: List<RoomThreadSpeaker> = emptyList(),
)

@Serializable
data class RoomThreadsSummaryResponse(
    val threads: List<RoomThreadSummary> = emptyList(),
)

@Serializable
data class QuickActionsResponse(
    val actions: List<String> = emptyList(),
    val pending: Boolean = false,
)

@Serializable
data class LimitWindowUsage(
    val window: String = "",
    val usedPercent: Double = 0.0,
    val resetsAt: Double? = null,
    val meter: String? = null,
)

@Serializable
data class EngineLimit(
    val engine: String,
    val name: String = "",
    val driver: String = "",
    val window: String? = null,
    val usedPercent: Double? = null,
    val resetsAt: Double? = null,
    val blocked: Boolean = false,
    val held: Boolean = false,
    val meter: String? = null,
    val windows: List<LimitWindowUsage> = emptyList(),
    val checkedAt: Double? = null,
)

@Serializable
data class EngineLimitsReport(
    val checkedAt: Double = 0.0,
    val engines: List<EngineLimit> = emptyList(),
)

/** `GET`/`POST /api/paused`: what the person paused. `all` is every bot; `heldBots` every bot taking no new work for any of them. */
@Serializable
data class PausedState(
    val bots: List<String> = emptyList(),
    val departments: List<String> = emptyList(),
    val all: Boolean = false,
    val heldBots: List<String> = emptyList(),
)

/** `GET /api/plan-usage` (server/plan-usage.ts): each subscription's windows. Times are ISO strings. */
@Serializable
data class PlanUsageReport(
    val fetchedAt: String = "",
    val providers: List<PlanProviderRow> = emptyList(),
)

@Serializable
data class PlanProviderRow(
    val id: String = "",
    val name: String = "",
    val driver: String = "",
    val ok: Boolean = false,
    val error: String? = null,
    val plan: String? = null,
    val fiveHour: PlanWindow = PlanWindow(),
    val weekly: PlanWindow = PlanWindow(),
    val extra: List<PlanExtra> = emptyList(),
)

@Serializable
data class PlanWindow(
    val available: Boolean = false,
    val usedPercent: Double? = null,
    val resetsAt: String? = null,
)

@Serializable
data class PlanExtra(
    val label: String = "",
    val usedPercent: Double = 0.0,
    val resetsAt: String? = null,
)

/** `GET /api/usage/insights?from&to&tz` (shared/usage-insights.ts), only the parts the phone shows. */
@Serializable
data class UsageInsights(
    val from: String = "",
    val to: String = "",
    val totals: UsageFigures = UsageFigures(),
    val bots: List<UsageFigures> = emptyList(),
    val models: List<UsageFigures> = emptyList(),
)

/** A period's totals, or one leaderboard entry (`key` is `bot:<id>`, `model:<engine>/<model>`). `costUsd` is null when nothing had a price. */
@Serializable
data class UsageFigures(
    val key: String = "",
    val label: String = "",
    val input: Long = 0,
    val cachedInput: Long = 0,
    val output: Long = 0,
    val turns: Int = 0,
    val errors: Int = 0,
    val costUsd: Double? = null,
)

@Serializable
data class SteerResponse(
    val ok: Boolean = false,
    val steered: Boolean = false,
    val queued: Boolean = false,
    val threadId: String? = null,
    val blockedBy: String? = null,
    val queueIds: List<String> = emptyList(),
)
