package com.openmausbot.companion.core

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.floatOrNull
import kotlinx.serialization.json.intOrNull

/**
 * Interactive server-authored widget attached to `kind: "widget"` messages
 * (`show_widget` / `update_widget`).
 *
 * [root] is intentionally kept as [JsonObject] so unknown/future widget node
 * types or attributes can never fail message deserialization; UI renderers
 * inspect it through [parsedRoot] / [parseWidgetNode].
 */
@Serializable
data class WidgetPayload(
    val v: Int = 1,
    val root: JsonObject? = null,
    val rev: Int = 0,
    val settled: WidgetSettled? = null,
) {
    val parsedRoot: WidgetNode? get() = root?.let(::parseWidgetNode)
}

@Serializable
data class WidgetSettled(
    val ref: String = "",
    val label: String = "",
    val tone: String? = null,
    val at: Long? = null,
    val sendId: String? = null,
    val values: Map<String, JsonElement>? = null,
    val other: Map<String, String>? = null,
    val queueId: String? = null,
)

@Serializable
data class WidgetAction(
    val type: String = "",
    val payload: JsonObject? = null,
)

@Serializable
data class WidgetActionRequest(
    val messageId: String,
    val ref: String,
    val rev: Int = 0,
    val values: Map<String, JsonElement>? = null,
    val other: Map<String, String>? = null,
)

data class WidgetStatus(
    val text: String = "",
    val icon: String? = null,
)

data class WidgetButtonConfig(
    val label: String = "",
    val action: WidgetAction? = null,
)

data class WidgetSelectOption(
    val value: String,
    val label: String,
    val description: String? = null,
    val disabled: Boolean = false,
)

data class WidgetChartSeries(
    val type: String = "bar",
    val dataKey: String = "",
    val label: String? = null,
    val color: String? = null,
    val stack: String? = null,
)

/**
 * Typed view over a widget tree node parsed from [WidgetPayload.root].
 * Unknown fields remain accessible via [raw].
 */
data class WidgetNode(
    val type: String,
    val id: String? = null,
    val title: String? = null,
    val caption: String? = null,
    val meta: String? = null,
    val status: WidgetStatus? = null,
    val confirm: WidgetButtonConfig? = null,
    val cancel: WidgetButtonConfig? = null,
    val size: String? = null,
    val padding: String? = null,
    val gap: Int? = null,
    val align: String? = null,
    val justify: String? = null,
    val wrap: Boolean? = null,
    val direction: String? = null,
    val flex: Float? = null,
    val value: JsonElement? = null,
    val label: String? = null,
    val style: String? = null,
    val variant: String? = null,
    val color: String? = null,
    val weight: String? = null,
    val textAlign: String? = null,
    val truncate: Boolean? = null,
    val maxLines: Int? = null,
    val italic: Boolean? = null,
    val lineThrough: Boolean? = null,
    val submit: Boolean? = null,
    val disabled: Boolean? = null,
    val block: Boolean? = null,
    val required: Boolean? = null,
    val name: String? = null,
    val placeholder: String? = null,
    val defaultValue: JsonElement? = null,
    val defaultChecked: Boolean? = null,
    val allowOther: Boolean? = null,
    val clearable: Boolean? = null,
    val inputType: String? = null,
    val rows: Int? = null,
    val min: Double? = null,
    val max: Double? = null,
    val step: Double? = null,
    val src: String? = null,
    val alt: String? = null,
    val fit: String? = null,
    val iconStart: String? = null,
    val iconEnd: String? = null,
    val pill: Boolean? = null,
    val header: Boolean? = null,
    val colSpan: Int? = null,
    val rowSpan: Int? = null,
    val limit: Int? = null,
    val onClickAction: WidgetAction? = null,
    val onSubmitAction: WidgetAction? = null,
    val options: List<WidgetSelectOption> = emptyList(),
    val children: List<WidgetNode> = emptyList(),
    val data: List<JsonObject> = emptyList(),
    val series: List<WidgetChartSeries> = emptyList(),
    val xAxis: String? = null,
    val showLegend: Boolean? = null,
    val raw: JsonObject = JsonObject(emptyMap()),
) {
    val stringValue: String? get() = (value as? JsonPrimitive)?.content
    val doubleValue: Double? get() = (value as? JsonPrimitive)?.doubleOrNull
    val booleanValue: Boolean? get() = (value as? JsonPrimitive)?.booleanOrNull

    val defaultStringValue: String? get() = (defaultValue as? JsonPrimitive)?.content
    val defaultStringList: List<String>?
        get() = (defaultValue as? JsonArray)
            ?.mapNotNull { (it as? JsonPrimitive)?.content }
}

/**
 * Safely parse a raw [JsonObject] into a [WidgetNode] without throwing on
 * missing fields, unexpected types, or unknown node types.
 */
fun parseWidgetNode(json: JsonObject): WidgetNode {
    fun str(key: String): String? = (json[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    fun strOrPrimitive(key: String): String? = (json[key] as? JsonPrimitive)?.let {
        if (it.isString) it.content else it.content.takeIf { c -> c != "null" }
    }
    fun bool(key: String): Boolean? = (json[key] as? JsonPrimitive)?.booleanOrNull
    fun intVal(key: String): Int? = (json[key] as? JsonPrimitive)?.intOrNull
    fun floatVal(key: String): Float? = (json[key] as? JsonPrimitive)?.floatOrNull
    fun doubleVal(key: String): Double? = (json[key] as? JsonPrimitive)?.doubleOrNull

    val status = when (val rawStatus = json["status"]) {
        is JsonObject -> WidgetStatus(
            text = (rawStatus["text"] as? JsonPrimitive)?.content.orEmpty(),
            icon = (rawStatus["icon"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
        )
        is JsonPrimitive -> rawStatus.takeIf { it.isString }?.content?.let { WidgetStatus(text = it) }
        else -> null
    }

    val confirm = (json["confirm"] as? JsonObject)?.let(::parseWidgetButtonConfig)
    val cancel = (json["cancel"] as? JsonObject)?.let(::parseWidgetButtonConfig)
    val onClickAction = (json["onClickAction"] as? JsonObject)?.let(::parseWidgetAction)
    val onSubmitAction = (json["onSubmitAction"] as? JsonObject)?.let(::parseWidgetAction)

    val options = (json["options"] as? JsonArray).orEmpty().mapNotNull(::parseWidgetSelectOption)
    val children = (json["children"] as? JsonArray).orEmpty()
        .mapNotNull { it as? JsonObject }
        .map(::parseWidgetNode)

    val data = (json["data"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
    val series = (json["series"] as? JsonArray).orEmpty()
        .mapNotNull { it as? JsonObject }
        .map(::parseWidgetChartSeries)

    val xAxis = when (val rawXAxis = json["xAxis"]) {
        is JsonPrimitive -> rawXAxis.takeIf { it.isString }?.content
        is JsonObject -> (rawXAxis["dataKey"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        else -> null
    }

    return WidgetNode(
        type = str("type").orEmpty(),
        id = str("id"),
        title = str("title"),
        caption = str("caption"),
        meta = str("meta"),
        status = status,
        confirm = confirm,
        cancel = cancel,
        size = strOrPrimitive("size"),
        padding = strOrPrimitive("padding"),
        gap = intVal("gap"),
        align = str("align"),
        justify = str("justify"),
        wrap = bool("wrap"),
        direction = str("direction"),
        flex = floatVal("flex"),
        value = json["value"],
        label = str("label"),
        style = str("style"),
        variant = str("variant"),
        color = str("color"),
        weight = str("weight"),
        textAlign = str("textAlign"),
        truncate = bool("truncate"),
        maxLines = intVal("maxLines"),
        italic = bool("italic"),
        lineThrough = bool("lineThrough"),
        submit = bool("submit"),
        disabled = bool("disabled"),
        block = bool("block"),
        required = bool("required"),
        name = str("name"),
        placeholder = str("placeholder"),
        defaultValue = json["defaultValue"],
        defaultChecked = bool("defaultChecked"),
        allowOther = bool("allowOther"),
        clearable = bool("clearable"),
        inputType = str("inputType"),
        rows = intVal("rows"),
        min = doubleVal("min"),
        max = doubleVal("max"),
        step = doubleVal("step"),
        src = str("src"),
        alt = str("alt"),
        fit = str("fit"),
        iconStart = str("iconStart"),
        iconEnd = str("iconEnd"),
        pill = bool("pill"),
        header = bool("header"),
        colSpan = intVal("colSpan"),
        rowSpan = intVal("rowSpan"),
        limit = intVal("limit"),
        onClickAction = onClickAction,
        onSubmitAction = onSubmitAction,
        options = options,
        children = children,
        data = data,
        series = series,
        xAxis = xAxis,
        showLegend = bool("showLegend"),
        raw = json,
    )
}

private fun parseWidgetAction(json: JsonObject): WidgetAction = WidgetAction(
    type = (json["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty(),
    payload = json["payload"] as? JsonObject,
)

private fun parseWidgetButtonConfig(json: JsonObject): WidgetButtonConfig = WidgetButtonConfig(
    label = (json["label"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty(),
    action = (json["action"] as? JsonObject)?.let(::parseWidgetAction),
)

private fun parseWidgetSelectOption(element: JsonElement): WidgetSelectOption? = when (element) {
    is JsonPrimitive -> element.takeIf { it.isString }?.content?.let {
        WidgetSelectOption(value = it, label = it)
    }
    is JsonObject -> {
        val value = (element["value"] as? JsonPrimitive)?.content
        val label = (element["label"] as? JsonPrimitive)?.content ?: value
        if (value == null && label == null) {
            null
        } else {
            WidgetSelectOption(
                value = value ?: label.orEmpty(),
                label = label ?: value.orEmpty(),
                description = (element["description"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
                disabled = (element["disabled"] as? JsonPrimitive)?.booleanOrNull ?: false,
            )
        }
    }
    else -> null
}

private fun parseWidgetChartSeries(json: JsonObject): WidgetChartSeries = WidgetChartSeries(
    type = (json["type"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: "bar",
    dataKey = (json["dataKey"] as? JsonPrimitive)?.takeIf { it.isString }?.content.orEmpty(),
    label = (json["label"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
    color = (json["color"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
    stack = (json["stack"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
)
