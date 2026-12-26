package com.openmausbot.companion.core

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

@Serializable
data class NotificationFrame(
    val kind: String,
    val botId: String,
    val botName: String,
    val threadId: String,
    val title: String,
    val body: String,
    val id: String? = null,
    val todoId: String? = null,
    val ringId: String? = null,
    val attempt: Int? = null,
) {
    /** On a `reminder`: what its buttons answer. */
    val reminder: ReminderRef?
        get() = if (todoId != null && ringId != null && attempt != null) ReminderRef(todoId, ringId, attempt) else null

    /** A bot is stopped on the person: an approval, a question, a password or a sign-in. */
    val isBlocking: Boolean get() = kind in BLOCKING_KINDS
}

private val BLOCKING_KINDS = setOf("approval", "question", "secret", "sign-in")

/**
 * Accepts both the desktop server's object shape (`{ "kind": "...", "at": ... }`)
 * -> `true` and legacy boolean (`true`/`false`) or `null` values for `quiet`.
 */
object FlexibleQuietSerializer : KSerializer<Boolean?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): Boolean? {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("quiet can only be decoded from JSON")
        return when (val element = input.decodeJsonElement()) {
            is JsonNull -> null
            is JsonObject -> true
            is JsonPrimitive -> element.booleanOrNull
            else -> null
        }
    }

    override fun serialize(encoder: Encoder, value: Boolean?) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("quiet can only be encoded as JSON")
        output.encodeJsonElement(if (value == null) JsonNull else JsonPrimitive(value))
    }
}

/**
 * Accepts both the desktop server's string array (`["line1", "line2"]`) and
 * legacy single-string (`"line1"`) or `null` values for `tail`.
 */
object FlexibleTailSerializer : KSerializer<List<String>> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor

    override fun deserialize(decoder: Decoder): List<String> {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("tail can only be decoded from JSON")
        return when (val element = input.decodeJsonElement()) {
            is JsonNull -> emptyList()
            is JsonArray -> element.mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
            is JsonPrimitive -> element.contentOrNull?.takeIf { it.isNotEmpty() }?.let(::listOf) ?: emptyList()
            else -> emptyList()
        }
    }

    override fun serialize(encoder: Encoder, value: List<String>) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("tail can only be encoded as JSON")
        output.encodeJsonElement(JsonArray(value.map(::JsonPrimitive)))
    }
}

@Serializable
data class RuntimeEvent(
    val type: String,
    val threadId: String,
    val delta: String? = null,
    val streamKind: String? = null,
    val activity: String? = null,
    val tool: String? = null,
    val file: String? = null,
    val bytes: Long? = null,
    val itemId: String? = null,
    val target: String? = null,
    val detail: String? = null,
    @Serializable(with = FlexibleQuietSerializer::class)
    val quiet: Boolean? = null,
    @SerialName("tail")
    @Serializable(with = FlexibleTailSerializer::class)
    val tailLines: List<String> = emptyList(),
    val itemType: String? = null,
    val turnId: String? = null,
) {
    /** Backward-compatible single-line view of [tailLines]. */
    val tail: String? get() = tailLines.lastOrNull()
}

/** Latest live activity status for a running thread, matching the desktop store. */
data class ThreadRuntimeStatus(
    val activity: String? = null,
    val tool: String? = null,
    val file: String? = null,
    val target: String? = null,
    val detail: String? = null,
    val itemId: String? = null,
    val streamKind: String? = null,
    val quiet: Boolean = false,
    val tailLines: List<String> = emptyList(),
) {
    /** Backward-compatible single-line view of [tailLines]. */
    val tail: String? get() = tailLines.lastOrNull()
}

@Serializable(with = FrameSerializer::class)
sealed interface Frame {
    data class Hello(val cursor: String, val resumed: Boolean) : Frame
    data class Message(val threadId: String, val message: com.openmausbot.companion.core.Message) : Frame
    data class MessagePatch(val threadId: String, val message: com.openmausbot.companion.core.Message) : Frame
    data class Thread(val threadId: String, val activeLeafId: String?) : Frame
    /** `tasksPartial`: [bot] carries only its changed threads; the others stay as known. */
    data class Bot(val bot: com.openmausbot.companion.core.Bot, val tasksPartial: Boolean = false) : Frame
    data class BotDeleted(val botId: String) : Frame
    data class BotQueued(val queues: Map<String, List<QueuedSend>>) : Frame
    data class Room(val room: com.openmausbot.companion.core.Room) : Frame
    data class RoomDeleted(val groupId: String) : Frame
    data class DepartmentMeta(
        val departmentMeta: com.openmausbot.companion.core.DepartmentMeta = com.openmausbot.companion.core.DepartmentMeta(),
    ) : Frame

    /** The desktop's sidebar section order, whole. */
    data class Sections(val sections: List<String> = emptyList()) : Frame
    data class Notify(val notification: NotificationFrame) : Frame
    /** The computer's cards changed; the list is read again. */
    data object Cards : Frame
    /** A terminal has waited a minute for the person's answer. */
    data class TerminalWaits(val id: String, val agentId: String, val title: String) : Frame
    /** Notifications the person read here or in another app of theirs, [TerminalWaits] that no longer wait, and the rings of reminders already handled. */
    data class NotificationsRead(val threadId: String, val ids: List<String>) : Frame
    data class Screen(val botId: String, val png: String, val mime: String) : Frame
    data class Computer(val botId: String, val state: String) : Frame
    data object Config : Frame
    data class Runtime(val event: RuntimeEvent) : Frame
    data class DeviceToolRequest(
        val requestId: String,
        val tool: String,
        val args: JsonObject = JsonObject(emptyMap()),
    ) : Frame
    data class Unknown(val kind: String) : Frame

}

@Serializable
data class DeviceToolResult(
    val requestId: String,
    val ok: Boolean,
    val result: JsonObject? = null,
    val error: String? = null,
)

val Frame.threadId: String?
    get() = when (this) {
        is Frame.Message -> threadId
        is Frame.MessagePatch -> threadId
        is Frame.Thread -> threadId
        is Frame.Notify -> notification.threadId
        is Frame.NotificationsRead -> threadId
        is Frame.Runtime -> event.threadId
        else -> null
    }

object FrameSerializer : KSerializer<Frame> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("Frame")

    override fun deserialize(decoder: Decoder): Frame {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("Frame can only be decoded from JSON")
        val objectValue = input.decodeJsonElement().jsonObject
        val kind = objectValue.requiredString("kind")

        return when (kind) {
            "hello" -> Frame.Hello(
                cursor = objectValue.requiredString("cursor"),
                resumed = objectValue["resumed"]?.jsonPrimitive?.booleanOrNull ?: false,
            )
            "message" -> Frame.Message(
                threadId = objectValue.requiredString("threadId"),
                message = input.json.decodeFromJsonElement(
                    com.openmausbot.companion.core.Message.serializer(),
                    objectValue.required("message"),
                ),
            )
            "message.patch" -> Frame.MessagePatch(
                threadId = objectValue.requiredString("threadId"),
                message = input.json.decodeFromJsonElement(
                    com.openmausbot.companion.core.Message.serializer(),
                    objectValue.required("message"),
                ),
            )
            "thread" -> Frame.Thread(
                threadId = objectValue.requiredString("threadId"),
                activeLeafId = objectValue["activeLeafId"]?.jsonPrimitive?.contentOrNull,
            )
            "bot" -> Frame.Bot(
                input.json.decodeFromJsonElement(
                    com.openmausbot.companion.core.Bot.serializer(),
                    objectValue.required("bot"),
                ),
                tasksPartial = objectValue["tasksPartial"]?.jsonPrimitive?.booleanOrNull == true,
            )
            "bot.deleted" -> Frame.BotDeleted(objectValue.requiredString("botId"))
            "bot.queued" -> decodeBotQueued(objectValue) ?: Frame.Unknown(kind)
            "group" -> Frame.Room(input.json.decodeFromJsonElement(
                com.openmausbot.companion.core.Room.serializer(),
                objectValue.required("group"),
            ))
            "group.deleted" -> Frame.RoomDeleted(objectValue.requiredString("groupId"))
            "departmentMeta" -> Frame.DepartmentMeta(
                departmentMetaOrEmpty(objectValue["departmentMeta"]),
            )
            "sections" -> Frame.Sections(sectionNames(objectValue.required("sections")))
            "notify" -> Frame.Notify(input.json.decodeFromJsonElement(
                NotificationFrame.serializer(),
                objectValue.required("notification"),
            ))
            "cards" -> Frame.Cards
            "terminal.waits" -> Frame.TerminalWaits(
                id = objectValue.requiredString("id"),
                agentId = objectValue.requiredString("agentId"),
                title = objectValue.requiredString("title"),
            )
            "notifications.read" -> Frame.NotificationsRead(
                objectValue.requiredString("threadId"),
                objectValue.required("ids").jsonArray.mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            )
            "screen" -> Frame.Screen(
                botId = objectValue.requiredString("botId"),
                png = objectValue.requiredString("png"),
                mime = objectValue["mime"]?.jsonPrimitive?.contentOrNull ?: "image/png",
            )
            "computer" -> Frame.Computer(
                botId = objectValue.requiredString("botId"),
                state = objectValue["state"]?.jsonPrimitive?.contentOrNull ?: "",
            )
            "config" -> Frame.Config
            "runtime" -> Frame.Runtime(input.json.decodeFromJsonElement(
                RuntimeEvent.serializer(),
                objectValue.required("event"),
            ))
            "device.tool_request" -> Frame.DeviceToolRequest(
                requestId = objectValue.requiredString("requestId"),
                tool = objectValue.requiredString("tool"),
                args = objectValue["args"]?.jsonObject ?: JsonObject(emptyMap()),
            )
            else -> Frame.Unknown(kind)
        }
    }

    override fun serialize(encoder: Encoder, value: Frame) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("Frame can only be encoded as JSON")
        output.encodeJsonElement(value.toJsonObject(output))
    }
}

@Serializable(with = StreamFrameSerializer::class)
data class StreamFrame(val frame: Frame, val seq: Int? = null)

object StreamFrameSerializer : KSerializer<StreamFrame> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("StreamFrame")

    override fun deserialize(decoder: Decoder): StreamFrame {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("StreamFrame can only be decoded from JSON")
        val objectValue = input.decodeJsonElement().jsonObject
        return StreamFrame(
            frame = input.json.decodeFromJsonElement(FrameSerializer, objectValue),
            seq = objectValue["seq"]?.jsonPrimitive?.intOrNull,
        )
    }

    override fun serialize(encoder: Encoder, value: StreamFrame) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("StreamFrame can only be encoded as JSON")
        val frameObject = value.frame.toJsonObject(output)
        output.encodeJsonElement(buildJsonObject {
            frameObject.forEach { (key, element) -> put(key, element) }
            value.seq?.let { put("seq", it) }
        })
    }
}

private fun JsonObject.required(name: String) = this[name]
    ?: throw SerializationException("Frame is missing required field '$name'")

private fun JsonObject.requiredString(name: String): String =
    required(name).jsonPrimitive.contentOrNull
        ?: throw SerializationException("Frame field '$name' must be a string")

/**
 * A `departmentMeta` frame is decoration: a missing value, a null, or a
 * malformed colour entry must cost that entry alone, never the frame. Missing
 * or null becomes the empty meta; colours keep only real string values.
 */
internal fun departmentMetaOrEmpty(
    element: JsonElement?,
): com.openmausbot.companion.core.DepartmentMeta {
    if (element == null || element is JsonNull) return com.openmausbot.companion.core.DepartmentMeta()
    val objectValue = element as? JsonObject ?: return com.openmausbot.companion.core.DepartmentMeta()
    val colors = (objectValue["colors"] as? JsonObject).orEmpty().mapNotNull { (key, value) ->
        val primitive = value as? JsonPrimitive ?: return@mapNotNull null
        if (!primitive.isString) return@mapNotNull null
        key to primitive.content
    }.toMap()
    val ruleFloor = (objectValue["ruleFloor"] as? JsonPrimitive)
        ?.takeIf { it.isString }
        ?.content
    return com.openmausbot.companion.core.DepartmentMeta(colors = colors, ruleFloor = ruleFloor)
}

/**
 * A `sections` frame is the desktop's whole order. Entries that are not
 * strings, or that are blank, drop out one by one — one malformed name must
 * not cost the rest of the order — and duplicates keep their first place.
 */
internal fun sectionNames(element: JsonElement): List<String> {
    val array = element as? JsonArray ?: throw SerializationException("Frame field 'sections' must be an array")
    return array.mapNotNull { (it as? JsonPrimitive)?.takeIf { primitive -> primitive.isString }?.content }
        .map { it.trim() }
        .filter { it.isNotEmpty() }
        .distinct()
}

/**
 * A bot.queued frame is a wholesale snapshot of the server's steer queues.
 * A queues object this build cannot read is a broken frame, not the server
 * saying every queue is empty - reading it as one would retire every held
 * row on a glitch. Fall back to Unknown; the next frame or fleet snapshot
 * restates the truth. Bad entries inside a readable list still drop out
 * one by one.
 */
private fun decodeBotQueued(objectValue: JsonObject): Frame.BotQueued? = runCatching {
    Frame.BotQueued(
        queues = objectValue.required("queues").jsonObject.mapValues { (_, entries) ->
            entries.jsonArray.mapNotNull { element ->
                runCatching { element.jsonObject.queuedSendOrNull() }.getOrNull()
            }
        },
    )
}.getOrNull()

private fun Frame.toJsonObject(output: JsonEncoder): JsonObject = buildJsonObject {
    when (this@toJsonObject) {
        is Frame.Hello -> {
            put("kind", "hello")
            put("cursor", cursor)
            put("resumed", resumed)
        }
        is Frame.Message -> {
            put("kind", "message")
            put("threadId", threadId)
            put("message", output.json.encodeToJsonElement(com.openmausbot.companion.core.Message.serializer(), message))
        }
        is Frame.MessagePatch -> {
            put("kind", "message.patch")
            put("threadId", threadId)
            put("message", output.json.encodeToJsonElement(com.openmausbot.companion.core.Message.serializer(), message))
        }
        is Frame.Thread -> {
            put("kind", "thread")
            put("threadId", threadId)
            activeLeafId?.let { put("activeLeafId", it) }
        }
        is Frame.Bot -> {
            put("kind", "bot")
            put("bot", output.json.encodeToJsonElement(com.openmausbot.companion.core.Bot.serializer(), bot))
        }
        is Frame.BotDeleted -> {
            put("kind", "bot.deleted")
            put("botId", botId)
        }
        is Frame.BotQueued -> {
            put("kind", "bot.queued")
            put("queues", buildJsonObject {
                queues.forEach { (threadId, sends) ->
                    put(threadId, JsonArray(sends.map { it.toJsonObject() }))
                }
            })
        }
        is Frame.Room -> {
            put("kind", "group")
            put("group", output.json.encodeToJsonElement(com.openmausbot.companion.core.Room.serializer(), room))
        }
        is Frame.RoomDeleted -> {
            put("kind", "group.deleted")
            put("groupId", groupId)
        }
        is Frame.DepartmentMeta -> {
            put("kind", "departmentMeta")
            put(
                "departmentMeta",
                output.json.encodeToJsonElement(
                    com.openmausbot.companion.core.DepartmentMeta.serializer(),
                    departmentMeta,
                ),
            )
        }
        is Frame.Sections -> {
            put("kind", "sections")
            put("sections", JsonArray(sections.map(::JsonPrimitive)))
        }
        is Frame.Notify -> {
            put("kind", "notify")
            put("notification", output.json.encodeToJsonElement(NotificationFrame.serializer(), notification))
        }
        Frame.Cards -> put("kind", "cards")
        is Frame.TerminalWaits -> {
            put("kind", "terminal.waits")
            put("id", id)
            put("agentId", agentId)
            put("title", title)
        }
        is Frame.NotificationsRead -> {
            put("kind", "notifications.read")
            put("threadId", threadId)
            put("ids", JsonArray(ids.map(::JsonPrimitive)))
        }
        is Frame.Screen -> {
            put("kind", "screen")
            put("botId", botId)
            put("png", png)
            put("mime", mime)
        }
        is Frame.Computer -> {
            put("kind", "computer")
            put("botId", botId)
            put("state", state)
        }
        Frame.Config -> put("kind", "config")
        is Frame.Runtime -> {
            put("kind", "runtime")
            put("event", output.json.encodeToJsonElement(RuntimeEvent.serializer(), event))
        }
        is Frame.DeviceToolRequest -> {
            put("kind", "device.tool_request")
            put("requestId", requestId)
            put("tool", tool)
            put("args", args)
        }
        is Frame.Unknown -> put("kind", kind)
    }
}
