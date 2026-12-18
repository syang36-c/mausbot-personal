package com.openmausbot.companion.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Phone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateMap
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.MeasurePolicy
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.constrainHeight
import androidx.compose.ui.unit.constrainWidth
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.openmausbot.companion.core.WidgetAction
import com.openmausbot.companion.core.WidgetNode
import com.openmausbot.companion.core.WidgetPayload
import com.openmausbot.companion.core.WidgetSettled
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull

private const val OTHER_SENTINEL = "__other__"
private const val ACK_DURATION_MS = 1_600L

private val FLOW_ROW_CHILD_TYPES = setOf(
    "Button",
    "Badge",
    "Select",
    "Input",
    "DatePicker",
    "TimePicker",
    "DayPicker",
    "Checkbox",
)

private data class WeekdayItem(val code: String, val en: String, val zh: String)

private val WEEKDAYS: List<WeekdayItem> = listOf(
    WeekdayItem("mon", "Mon", "周一"),
    WeekdayItem("tue", "Tue", "周二"),
    WeekdayItem("wed", "Wed", "周三"),
    WeekdayItem("thu", "Thu", "周四"),
    WeekdayItem("fri", "Fri", "周五"),
    WeekdayItem("sat", "Sat", "周六"),
    WeekdayItem("sun", "Sun", "周日"),
)

/**
 * Walks [root] and collects initial form values from `defaultValue` and
 * `defaultChecked` across all named widget fields (including `ListView` with
 * `name != null`).
 */
internal fun collectWidgetDefaults(root: WidgetNode): Map<String, JsonElement> {
    val result = linkedMapOf<String, JsonElement>()
    fun walk(node: WidgetNode) {
        val fieldName = node.name?.takeIf { it.isNotBlank() }
        if (fieldName != null) {
            val defaultValue = node.defaultValue
            when {
                node.type == "Checkbox" && node.defaultChecked != null -> {
                    result[fieldName] = JsonPrimitive(node.defaultChecked)
                }
                defaultValue != null && defaultValue !is JsonNull -> {
                    result[fieldName] = defaultValue
                }
                node.defaultChecked != null -> {
                    result[fieldName] = JsonPrimitive(node.defaultChecked)
                }
            }
        }
        node.children.forEach(::walk)
    }
    walk(root)
    return result
}

/**
 * Returns `true` when [action] is handled locally on the client without
 * sending an RPC action request to the server.
 */
internal fun isClientOnlyWidgetAction(action: WidgetAction?): Boolean =
    when (action?.type) {
        "open_url", "open_thread", "open_phone_pairing" -> true
        else -> false
    }

/**
 * Extracts the target URL from an `open_url` widget action payload, or `null`
 * if the action is not `open_url` or has no non-blank URL.
 */
internal fun extractOpenUrl(action: WidgetAction?): String? {
    if (action?.type != "open_url") return null
    val payload = action.payload ?: return null
    val raw = (payload["url"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        ?: (payload["href"] as? JsonPrimitive)?.takeIf { it.isString }?.content
    return raw?.trim()?.takeIf { it.isNotEmpty() }
}

/**
 * Extracts the target thread ID from an `open_thread` widget action payload,
 * or `null` if the action is not `open_thread` or has no non-blank thread ID.
 */
internal fun extractOpenThreadId(action: WidgetAction?): String? {
    if (action?.type != "open_thread") return null
    val payload = action.payload ?: return null
    val raw = (payload["threadId"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        ?: (payload["thread_id"] as? JsonPrimitive)?.takeIf { it.isString }?.content
        ?: (payload["id"] as? JsonPrimitive)?.takeIf { it.isString }?.content
    return raw?.trim()?.takeIf { it.isNotEmpty() }
}

/**
 * Validates all required fields (`required == true` with non-blank `name`) in
 * [root] against [values] and [other].
 *
 * Returns a list of missing field display labels (falling back to field `name`
 * when no `label` or `title` is set). An empty list means validation passed.
 */
internal fun validateRequiredWidgetFields(
    root: WidgetNode,
    values: Map<String, JsonElement>,
    other: Map<String, String> = emptyMap(),
): List<String> {
    val missing = mutableListOf<String>()
    fun isFilled(node: WidgetNode, fieldName: String): Boolean {
        val value = values[fieldName]
        val otherText = other[fieldName]?.trim().orEmpty()
        if (node.type == "Checkbox") {
            return (value as? JsonPrimitive)?.booleanOrNull == true
        }
        if (value == null || value is JsonNull) {
            return otherText.isNotEmpty()
        }
        return when (value) {
            is JsonPrimitive -> {
                val text = value.content.trim()
                when {
                    text == OTHER_SENTINEL -> otherText.isNotEmpty()
                    value.isString -> text.isNotEmpty()
                    else -> text.isNotEmpty() && text != "null"
                }
            }
            is JsonArray -> value.isNotEmpty()
            is JsonObject -> value.isNotEmpty()
        }
    }

    fun walk(node: WidgetNode) {
        val fieldName = node.name?.takeIf { it.isNotBlank() }
        if (node.required == true && fieldName != null && !isFilled(node, fieldName)) {
            val label = node.label?.takeIf { it.isNotBlank() }
                ?: node.title?.takeIf { it.isNotBlank() }
                ?: fieldName
            missing.add(label)
        }
        node.children.forEach(::walk)
    }
    walk(root)
    return missing
}

private class WidgetRenderContext(
    val values: SnapshotStateMap<String, JsonElement>,
    val other: SnapshotStateMap<String, String>,
    val locked: Boolean,
    val viewOnly: Boolean,
    val pendingRef: String?,
    val ackedRef: String?,
    val formSubmitAction: WidgetAction?,
    val openLink: (String) -> Unit,
    val onTriggerAction: (ref: String, action: WidgetAction?, isSubmit: Boolean, isCancel: Boolean) -> Unit,
)

@Composable
internal fun WidgetCardView(
    messageId: String,
    widget: WidgetPayload,
    viewOnly: Boolean,
    onAction: suspend (ref: String, values: Map<String, JsonElement>, other: Map<String, String>) -> Result<Unit>,
    openLink: (String) -> Unit,
    openThread: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val root = remember(widget.root, widget.rev) { widget.parsedRoot } ?: return
    val settled = widget.settled

    if (settled != null) {
        SettledWidgetView(
            messageId = messageId,
            root = root,
            settled = settled,
            openLink = openLink,
            openThread = openThread,
            modifier = modifier,
        )
        return
    }

    val lang = LocalAppStrings.current.lang
    val scope = rememberCoroutineScope()
    val values = remember(messageId, widget.rev) {
        mutableStateMapOf<String, JsonElement>().apply {
            putAll(collectWidgetDefaults(root))
        }
    }
    val other = remember(messageId, widget.rev) {
        mutableStateMapOf<String, String>()
    }
    var pendingRef by remember(messageId, widget.rev) { mutableStateOf<String?>(null) }
    var ackedRef by remember(messageId, widget.rev) { mutableStateOf<String?>(null) }
    var errorMessage by remember(messageId, widget.rev) { mutableStateOf<String?>(null) }

    fun triggerAction(ref: String, action: WidgetAction?, isSubmit: Boolean, isCancel: Boolean) {
        if (isClientOnlyWidgetAction(action)) {
            when (action?.type) {
                "open_url" -> extractOpenUrl(action)?.let(openLink)
                "open_thread" -> extractOpenThreadId(action)?.let(openThread)
                "open_phone_pairing" -> Unit
            }
            return
        }
        if (viewOnly || pendingRef != null) return

        val submitValues: Map<String, JsonElement>
        val submitOther: Map<String, String>
        if (isCancel) {
            submitValues = emptyMap()
            submitOther = emptyMap()
        } else {
            if (isSubmit) {
                val missing = validateRequiredWidgetFields(root, values, other)
                if (missing.isNotEmpty()) {
                    errorMessage = lang.pick(
                        en = "Required: ${missing.joinToString(", ")}",
                        zh = "必填项：${missing.joinToString(", ")}",
                    )
                    return
                }
            }
            submitValues = values.toMap()
            submitOther = other.entries
                .mapNotNull { (k, v) -> v.trim().takeIf { it.isNotEmpty() }?.let { k to it } }
                .toMap()
        }

        errorMessage = null
        pendingRef = ref
        scope.launch {
            val result = runCatching { onAction(ref, submitValues, submitOther) }.fold(
                onSuccess = { it },
                onFailure = { Result.failure(it) },
            )
            pendingRef = null
            result.fold(
                onSuccess = {
                    ackedRef = ref
                    scope.launch {
                        delay(ACK_DURATION_MS)
                        if (ackedRef == ref) {
                            ackedRef = null
                        }
                    }
                },
                onFailure = { err ->
                    errorMessage = err.message?.takeIf { it.isNotBlank() } ?: lang.pick(en = "Action failed", zh = "操作失败")
                },
            )
        }
    }

    val ctx = WidgetRenderContext(
        values = values,
        other = other,
        locked = false,
        viewOnly = viewOnly,
        pendingRef = pendingRef,
        ackedRef = ackedRef,
        formSubmitAction = root.onSubmitAction,
        openLink = openLink,
        onTriggerAction = ::triggerAction,
    )

    Column(
        modifier = modifier.widthIn(max = cardMaxWidth(root.size)),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        WidgetCardShell(
            root = root,
            ctx = ctx,
            modifier = Modifier
                .fillMaxWidth()
                .alpha(if (pendingRef != null) 0.55f else 1f),
        )

        val lang = LocalAppStrings.current.lang
        if (root.confirm != null || root.cancel != null) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                root.confirm?.let { confirm ->
                    val ref = "confirm"
                    val isClient = isClientOnlyWidgetAction(confirm.action)
                    val enabled = pendingRef == null && (!viewOnly || isClient)
                    WidgetActionButton(
                        label = confirm.label.ifBlank { lang.pick(en = "Confirm", zh = "确认") },
                        style = "primary",
                        enabled = enabled,
                        loading = pendingRef == ref,
                        acked = ackedRef == ref,
                        onClick = {
                            triggerAction(
                                ref = ref,
                                action = confirm.action,
                                isSubmit = true,
                                isCancel = false,
                            )
                        },
                    )
                }
                root.cancel?.let { cancel ->
                    val ref = "cancel"
                    val isClient = isClientOnlyWidgetAction(cancel.action)
                    val enabled = pendingRef == null && (!viewOnly || isClient)
                    WidgetActionButton(
                        label = cancel.label.ifBlank { lang.pick(en = "Cancel", zh = "取消") },
                        style = "outline",
                        enabled = enabled,
                        loading = pendingRef == ref,
                        acked = ackedRef == ref,
                        onClick = {
                            triggerAction(
                                ref = ref,
                                action = cancel.action,
                                isSubmit = false,
                                isCancel = true,
                            )
                        },
                    )
                }
            }
        }

        errorMessage?.let { err ->
            Text(
                text = err,
                color = MaterialTheme.colorScheme.error,
                fontSize = 12.sp,
                lineHeight = 16.sp,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
        }
    }
}

@Composable
private fun SettledWidgetView(
    messageId: String,
    root: WidgetNode,
    settled: WidgetSettled,
    openLink: (String) -> Unit,
    openThread: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var expanded by remember(messageId) { mutableStateOf(false) }
    val lang = LocalAppStrings.current.lang
    val isCancel = settled.tone == "cancel"
    val label = settled.label.ifBlank {
        if (isCancel) lang.pick(en = "Cancelled", zh = "已取消") else lang.pick(en = "Done", zh = "已完成")
    }

    val lockedValues = remember(messageId, settled) {
        mutableStateMapOf<String, JsonElement>().apply {
            putAll(collectWidgetDefaults(root))
            settled.values?.let(::putAll)
        }
    }
    val lockedOther = remember(messageId, settled) {
        mutableStateMapOf<String, String>().apply {
            settled.other?.let(::putAll)
        }
    }

    val lockedCtx = WidgetRenderContext(
        values = lockedValues,
        other = lockedOther,
        locked = true,
        viewOnly = true,
        pendingRef = null,
        ackedRef = null,
        formSubmitAction = null,
        openLink = openLink,
        onTriggerAction = { _, action, _, _ ->
            if (isClientOnlyWidgetAction(action)) {
                when (action?.type) {
                    "open_url" -> extractOpenUrl(action)?.let(openLink)
                    "open_thread" -> extractOpenThreadId(action)?.let(openThread)
                    "open_phone_pairing" -> Unit
                }
            }
        },
    )

    Column(
        modifier = modifier.widthIn(max = cardMaxWidth(root.size)),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(
                imageVector = if (isCancel) Icons.Filled.Close else Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = if (isCancel) MaterialTheme.colorScheme.onSurfaceVariant else AppColors.status.success,
                modifier = Modifier.size(16.dp),
            )
            Text(
                text = label,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Surface(
                shape = CircleShape,
                color = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f),
                modifier = Modifier
                    .clip(CircleShape)
                    .clickable { expanded = !expanded },
            ) {
                Text(
                    text = if (expanded) lang.pick(en = "Hide details", zh = "收起详情") else lang.pick(en = "Details", zh = "详情"),
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        }

        if (expanded) {
            WidgetCardShell(
                root = root,
                ctx = lockedCtx,
                modifier = Modifier
                    .fillMaxWidth()
                    .alpha(0.78f),
            )
        }
    }
}

@Composable
private fun WidgetCardShell(
    root: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(16.dp)
    val contentPadding = resolvePadding(root.padding, defaultDp = 14.dp)
    Column(
        modifier = modifier
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .padding(contentPadding),
        verticalArrangement = Arrangement.spacedBy((root.gap ?: 10).coerceAtLeast(0).dp),
    ) {
        WidgetCardHeader(root)
        if (root.type == "Card") {
            root.children.forEach { child ->
                WidgetNodeView(node = child, ctx = ctx)
            }
        } else {
            WidgetNodeView(node = root, ctx = ctx)
        }
    }
}

@Composable
private fun WidgetCardHeader(node: WidgetNode) {
    val title = node.title
    val caption = node.caption
    val meta = node.meta
    val hasHeader = node.status != null ||
        !title.isNullOrBlank() ||
        !caption.isNullOrBlank() ||
        !meta.isNullOrBlank()
    if (!hasHeader) return

    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        node.status?.let { status ->
            if (status.text.isNotBlank()) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    status.icon?.let { iconName ->
                        Icon(
                            imageVector = mapWidgetIcon(iconName),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.tertiary,
                            modifier = Modifier.size(14.dp),
                        )
                    }
                    Text(
                        text = status.text,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.tertiary,
                    )
                }
            }
        }

        if (!title.isNullOrBlank() || !meta.isNullOrBlank()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (!title.isNullOrBlank()) {
                    Text(
                        text = title,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.weight(1f),
                    )
                } else {
                    Spacer(Modifier.weight(1f))
                }
                if (!meta.isNullOrBlank()) {
                    Text(
                        text = meta,
                        fontSize = 12.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.72f),
                        textAlign = TextAlign.End,
                    )
                }
            }
        }

        if (!caption.isNullOrBlank()) {
            Text(
                text = caption,
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WidgetNodeView(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    when (node.type) {
        "Card" -> WidgetCardShell(root = node, ctx = ctx, modifier = modifier.fillMaxWidth())

        "ListView" -> WidgetListView(node = node, ctx = ctx, modifier = modifier)

        "ListViewItem" -> WidgetListViewItem(
            node = node,
            ctx = ctx,
            radioGroupName = null,
            modifier = modifier,
        )

        "Row" -> {
            val gap = (node.gap ?: 8).coerceAtLeast(0).dp
            val useFlow = node.wrap == true ||
                (node.children.isNotEmpty() && node.children.all { it.type in FLOW_ROW_CHILD_TYPES })
            if (useFlow) {
                FlowRow(
                    modifier = modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(gap),
                    verticalArrangement = Arrangement.spacedBy(gap),
                ) {
                    node.children.forEach { child ->
                        WidgetNodeView(node = child, ctx = ctx)
                    }
                }
            } else {
                Row(
                    modifier = modifier.fillMaxWidth(),
                    horizontalArrangement = resolveHorizontalArrangement(node.justify, gap),
                    verticalAlignment = resolveVerticalAlignment(node.align),
                ) {
                    node.children.forEach { child ->
                        val flexWeight = child.flex?.takeIf { it > 0f }
                        val childModifier = if (flexWeight != null) Modifier.weight(flexWeight) else Modifier
                        WidgetNodeView(node = child, ctx = ctx, modifier = childModifier)
                    }
                }
            }
        }

        "Col" -> {
            val gap = (node.gap ?: 8).coerceAtLeast(0).dp
            Column(
                modifier = modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(gap),
                horizontalAlignment = resolveHorizontalAlignment(node.align),
            ) {
                node.children.forEach { child ->
                    WidgetNodeView(node = child, ctx = ctx)
                }
            }
        }

        "Box", "Transition" -> {
            val pad = resolvePadding(node.padding, defaultDp = 0.dp)
            Column(
                modifier = modifier
                    .fillMaxWidth()
                    .padding(pad),
                verticalArrangement = Arrangement.spacedBy((node.gap ?: 6).coerceAtLeast(0).dp),
            ) {
                node.children.forEach { child ->
                    WidgetNodeView(node = child, ctx = ctx)
                }
            }
        }

        "Form" -> {
            val formCtx = WidgetRenderContext(
                values = ctx.values,
                other = ctx.other,
                locked = ctx.locked,
                viewOnly = ctx.viewOnly,
                pendingRef = ctx.pendingRef,
                ackedRef = ctx.ackedRef,
                formSubmitAction = node.onSubmitAction ?: ctx.formSubmitAction,
                openLink = ctx.openLink,
                onTriggerAction = ctx.onTriggerAction,
            )
            Column(
                modifier = modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy((node.gap ?: 10).coerceAtLeast(0).dp),
            ) {
                node.children.forEach { child ->
                    WidgetNodeView(node = child, ctx = formCtx)
                }
            }
        }

        "Spacer" -> {
            val sizeDp = when (node.size) {
                "xs" -> 4.dp
                "sm" -> 8.dp
                "md" -> 12.dp
                "lg" -> 16.dp
                "xl" -> 24.dp
                else -> node.size?.toIntOrNull()?.dp ?: 8.dp
            }
            Spacer(modifier = modifier.size(sizeDp))
        }

        "Divider" -> {
            HorizontalDivider(
                modifier = modifier.fillMaxWidth(),
                color = MaterialTheme.colorScheme.outlineVariant,
            )
        }

        "Table" -> WidgetTableView(node = node, ctx = ctx, modifier = modifier)

        "Table.Row", "TableRow" -> WidgetTableRowView(node = node, ctx = ctx, modifier = modifier)

        "Table.Cell", "TableCell" -> WidgetTableCellView(node = node, ctx = ctx, modifier = modifier)

        "Text" -> WidgetTextNode(
            node = node,
            defaultFontSizeSp = 14f,
            defaultWeight = FontWeight.Normal,
            defaultColor = MaterialTheme.colorScheme.onSurface,
            modifier = modifier,
        )

        "Title" -> WidgetTextNode(
            node = node,
            defaultFontSizeSp = 16f,
            defaultWeight = FontWeight.SemiBold,
            defaultColor = MaterialTheme.colorScheme.onSurface,
            modifier = modifier,
        )

        "Caption" -> WidgetTextNode(
            node = node,
            defaultFontSizeSp = 12f,
            defaultWeight = FontWeight.Normal,
            defaultColor = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = modifier,
        )

        "Label" -> WidgetTextNode(
            node = node,
            defaultFontSizeSp = 13f,
            defaultWeight = FontWeight.Medium,
            defaultColor = MaterialTheme.colorScheme.onSurface,
            modifier = modifier,
        )

        "Markdown" -> {
            val source = node.stringValue ?: node.label.orEmpty()
            if (source.isNotEmpty()) {
                MarkdownText(
                    source = source,
                    openLink = ctx.openLink,
                    modifier = modifier.fillMaxWidth(),
                )
            }
        }

        "Image" -> WidgetImageNode(node = node, openLink = ctx.openLink, modifier = modifier)

        "Icon" -> {
            val iconName = node.name ?: node.stringValue ?: node.label.orEmpty()
            val iconSize = when (node.size) {
                "xs" -> 14.dp
                "sm" -> 16.dp
                "lg" -> 24.dp
                "xl" -> 28.dp
                else -> 20.dp
            }
            Icon(
                imageVector = mapWidgetIcon(iconName),
                contentDescription = node.alt ?: node.label,
                tint = resolveSemanticColor(node.color) ?: MaterialTheme.colorScheme.onSurface,
                modifier = modifier.size(iconSize),
            )
        }

        "Badge" -> WidgetBadgeNode(node = node, modifier = modifier)

        "Progress" -> WidgetProgressNode(node = node, modifier = modifier)

        "Chart" -> WidgetChartNode(node = node, modifier = modifier)

        "Button" -> WidgetButtonNode(node = node, ctx = ctx, modifier = modifier)

        "Select" -> WidgetSelectNode(node = node, ctx = ctx, modifier = modifier)

        "RadioGroup" -> WidgetRadioGroupNode(node = node, ctx = ctx, modifier = modifier)

        "Checkbox" -> WidgetCheckboxNode(node = node, ctx = ctx, modifier = modifier)

        "Input", "Textarea" -> WidgetTextInputNode(
            node = node,
            ctx = ctx,
            multiline = node.type == "Textarea",
            modifier = modifier,
        )

        "DatePicker" -> WidgetDateOrTimeInputNode(
            node = node,
            ctx = ctx,
            defaultPlaceholder = "YYYY-MM-DD",
            modifier = modifier,
        )

        "TimePicker" -> WidgetDateOrTimeInputNode(
            node = node,
            ctx = ctx,
            defaultPlaceholder = "HH:MM",
            modifier = modifier,
        )

        "DayPicker" -> WidgetDayPickerNode(node = node, ctx = ctx, modifier = modifier)

        else -> {
            // Forward-compatible fallback: render children or text value if present.
            if (node.children.isNotEmpty()) {
                Column(
                    modifier = modifier.fillMaxWidth(),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    node.children.forEach { child ->
                        WidgetNodeView(node = child, ctx = ctx)
                    }
                }
            } else {
                val fallback = node.stringValue ?: node.label ?: node.title
                if (!fallback.isNullOrBlank()) {
                    Text(
                        text = fallback,
                        fontSize = 14.sp,
                        color = MaterialTheme.colorScheme.onSurface,
                        modifier = modifier,
                    )
                }
            }
        }
    }
}

@Composable
private fun WidgetListView(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val items = node.limit?.takeIf { it > 0 }?.let { node.children.take(it) } ?: node.children
    val radioGroupName = node.name?.takeIf { it.isNotBlank() }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(12.dp)),
    ) {
        items.forEachIndexed { index, child ->
            if (child.type == "ListViewItem") {
                WidgetListViewItem(
                    node = child,
                    ctx = ctx,
                    radioGroupName = radioGroupName,
                )
            } else {
                Box(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                    WidgetNodeView(node = child, ctx = ctx)
                }
            }
            if (index < items.lastIndex) {
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
    }
}

@Composable
private fun WidgetListViewItem(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    radioGroupName: String?,
    modifier: Modifier = Modifier,
) {
    val itemValue = node.stringValue ?: node.id ?: node.label.orEmpty()
    val isRadio = radioGroupName != null
    val selected = isRadio &&
        (ctx.values[radioGroupName] as? JsonPrimitive)?.content == itemValue

    val isClientAction = isClientOnlyWidgetAction(node.onClickAction)
    val canClickRadio = isRadio && !ctx.locked && node.disabled != true && !ctx.viewOnly
    val canClickAction = !isRadio &&
        node.onClickAction != null &&
        !ctx.locked &&
        node.disabled != true &&
        ctx.pendingRef == null &&
        (!ctx.viewOnly || isClientAction)
    val clickable = canClickRadio || canClickAction

    val bgColor = if (selected) {
        MaterialTheme.colorScheme.primary.copy(alpha = 0.08f)
    } else {
        Color.Transparent
    }

    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(bgColor)
            .then(
                if (clickable) {
                    Modifier.clickable {
                        if (isRadio && radioGroupName != null) {
                            ctx.values[radioGroupName] = JsonPrimitive(itemValue)
                        } else if (node.onClickAction != null) {
                            ctx.onTriggerAction(
                                node.id ?: itemValue.ifBlank { "list_item" },
                                node.onClickAction,
                                false,
                                false,
                            )
                        }
                    }
                } else {
                    Modifier
                },
            )
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            if (node.children.isNotEmpty()) {
                node.children.forEach { child ->
                    WidgetNodeView(node = child, ctx = ctx)
                }
            } else {
                val label = node.label ?: node.title ?: node.stringValue.orEmpty()
                if (label.isNotEmpty()) {
                    Text(
                        text = label,
                        fontSize = 14.sp,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
        if (selected) {
            Icon(
                imageVector = Icons.Filled.Check,
                contentDescription = LocalAppStrings.current.lang.pick(en = "Selected", zh = "已选择"),
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(18.dp),
            )
        } else if (!isRadio && node.onClickAction != null) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
private fun WidgetTableView(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val rows = node.children
    val columnCount = rows.maxOfOrNull { it.children.size } ?: 0
    if (rows.isEmpty() || columnCount == 0) return
    val rowCount = rows.size
    val dividerColor = MaterialTheme.colorScheme.outlineVariant
    val headerBg = MaterialTheme.colorScheme.surfaceContainer

    Box(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .border(1.dp, dividerColor, RoundedCornerShape(10.dp))
            .horizontalScroll(rememberScrollState()),
    ) {
        Layout(
            content = {
                rows.forEach { row ->
                    val isHeader = row.header == true
                    Box(
                        modifier = Modifier.background(if (isHeader) headerBg else Color.Transparent),
                    )
                }
                repeat(rowCount - 1) {
                    HorizontalDivider(color = dividerColor)
                }
                rows.forEach { row ->
                    val isHeader = row.header == true
                    for (col in 0 until columnCount) {
                        val cell = row.children.getOrNull(col)
                        if (cell != null) {
                            WidgetTableCellView(
                                node = cell,
                                ctx = ctx,
                                isHeader = isHeader || cell.header == true,
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp),
                            )
                        } else {
                            Box(modifier = Modifier.padding(horizontal = 10.dp, vertical = 8.dp))
                        }
                    }
                }
            },
            measurePolicy = widgetTableMeasurePolicy(rowCount = rowCount, columnCount = columnCount),
        )
    }
}

private fun widgetTableMeasurePolicy(
    rowCount: Int,
    columnCount: Int,
    minColumnWidth: Dp = 64.dp,
    columnGap: Dp = 8.dp,
): MeasurePolicy = MeasurePolicy { measurables, constraints ->
    val bgCount = rowCount
    val dividerCount = rowCount - 1
    val cellOffset = bgCount + dividerCount
    val unbounded = Constraints()
    val cells = List(rowCount * columnCount) { measurables[cellOffset + it].measure(unbounded) }

    val minColPx = minColumnWidth.roundToPx()
    val colWidths = IntArray(columnCount) { col ->
        var widest = minColPx
        for (row in 0 until rowCount) {
            widest = maxOf(widest, cells[row * columnCount + col].width)
        }
        widest
    }
    val rowHeights = IntArray(rowCount) { row ->
        var tallest = 0
        for (col in 0 until columnCount) {
            tallest = maxOf(tallest, cells[row * columnCount + col].height)
        }
        tallest
    }

    val gapPx = columnGap.roundToPx()
    val x = IntArray(columnCount)
    var contentWidth = 0
    for (col in 0 until columnCount) {
        x[col] = contentWidth
        contentWidth += colWidths[col] + if (col < columnCount - 1) gapPx else 0
    }
    val tableWidth = maxOf(constraints.minWidth, contentWidth)

    val rowBgs = List(bgCount) { row ->
        measurables[row].measure(Constraints.fixed(tableWidth, rowHeights[row]))
    }
    val dividers = List(dividerCount) { row ->
        measurables[bgCount + row].measure(Constraints.fixedWidth(tableWidth))
    }

    val rowY = IntArray(rowCount)
    var totalHeight = 0
    for (row in 0 until rowCount) {
        rowY[row] = totalHeight
        totalHeight += rowHeights[row]
        if (row < dividerCount) {
            totalHeight += dividers[row].height
        }
    }

    layout(constraints.constrainWidth(tableWidth), constraints.constrainHeight(totalHeight)) {
        for (row in 0 until rowCount) {
            rowBgs[row].placeRelative(0, rowY[row])
            for (col in 0 until columnCount) {
                val cell = cells[row * columnCount + col]
                val dy = (rowHeights[row] - cell.height) / 2
                cell.placeRelative(x[col], rowY[row] + dy)
            }
            if (row < dividerCount) {
                dividers[row].placeRelative(0, rowY[row] + rowHeights[row])
            }
        }
    }
}

@Composable
private fun WidgetTableRowView(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val isHeader = node.header == true
    val bgColor = if (isHeader) MaterialTheme.colorScheme.surfaceContainer else Color.Transparent
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(bgColor)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        node.children.forEach { cell ->
            WidgetTableCellView(
                node = cell,
                ctx = ctx,
                isHeader = isHeader || cell.header == true,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

@Composable
private fun WidgetTableCellView(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    isHeader: Boolean = false,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        if (node.children.isNotEmpty()) {
            node.children.forEach { child ->
                WidgetNodeView(node = child, ctx = ctx)
            }
        } else {
            val text = node.stringValue ?: node.label.orEmpty()
            Text(
                text = text,
                fontSize = if (isHeader) 12.sp else 13.sp,
                fontWeight = if (isHeader) FontWeight.SemiBold else FontWeight.Normal,
                color = if (isHeader) {
                    MaterialTheme.colorScheme.onSurfaceVariant
                } else {
                    MaterialTheme.colorScheme.onSurface
                },
                textAlign = resolveTextAlign(node.textAlign),
            )
        }
    }
}

@Composable
private fun WidgetTextNode(
    node: WidgetNode,
    defaultFontSizeSp: Float,
    defaultWeight: FontWeight,
    defaultColor: Color,
    modifier: Modifier = Modifier,
) {
    val text = node.stringValue ?: node.label ?: node.title.orEmpty()
    if (text.isEmpty()) return

    val fontSize = when (node.size) {
        "xs" -> 11.sp
        "sm" -> 13.sp
        "md" -> 14.sp
        "lg" -> 16.sp
        "xl" -> 18.sp
        "2xl" -> 20.sp
        else -> defaultFontSizeSp.sp
    }
    val fontWeight = when (node.weight) {
        "bold" -> FontWeight.Bold
        "semibold" -> FontWeight.SemiBold
        "medium" -> FontWeight.Medium
        "normal", "regular" -> FontWeight.Normal
        else -> defaultWeight
    }
    val color = resolveSemanticColor(node.color) ?: defaultColor
    val maxLinesValue = node.maxLines
    val maxLines = when {
        maxLinesValue != null && maxLinesValue > 0 -> maxLinesValue
        node.truncate == true -> 1
        else -> Int.MAX_VALUE
    }

    Text(
        text = text,
        fontSize = fontSize,
        fontWeight = fontWeight,
        fontStyle = if (node.italic == true) FontStyle.Italic else FontStyle.Normal,
        textDecoration = if (node.lineThrough == true) TextDecoration.LineThrough else TextDecoration.None,
        color = color,
        textAlign = resolveTextAlign(node.textAlign),
        maxLines = maxLines,
        overflow = if (maxLines < Int.MAX_VALUE) TextOverflow.Ellipsis else TextOverflow.Clip,
        modifier = modifier,
    )
}

@Composable
private fun WidgetImageNode(
    node: WidgetNode,
    openLink: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val lang = LocalAppStrings.current.lang
    val src = node.src?.trim().orEmpty()
    val label = node.alt?.takeIf { it.isNotBlank() }
        ?: src.substringAfterLast('/').takeIf { it.isNotBlank() }
        ?: lang.pick(en = "Image", zh = "图片")
    val isWebUrl = src.startsWith("http://") || src.startsWith("https://")
    val shape = RoundedCornerShape(10.dp)

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, shape)
            .then(if (isWebUrl) Modifier.clickable { openLink(src) } else Modifier)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = Icons.Filled.Info,
            contentDescription = label,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(16.dp),
        )
        Text(
            text = label,
            fontSize = 13.sp,
            color = if (isWebUrl) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun WidgetBadgeNode(
    node: WidgetNode,
    modifier: Modifier = Modifier,
) {
    val label = node.label ?: node.stringValue.orEmpty()
    if (label.isEmpty()) return

    val variant = node.variant ?: "soft"
    val accent = resolveSemanticColor(node.color) ?: MaterialTheme.colorScheme.primary
    val shape = if (node.pill == false) RoundedCornerShape(6.dp) else CircleShape

    val (bg, fg, borderColor) = when (variant) {
        "solid" -> Triple(accent, MaterialTheme.colorScheme.onPrimary, Color.Transparent)
        "outline" -> Triple(Color.Transparent, accent, accent.copy(alpha = 0.55f))
        else -> Triple(accent.copy(alpha = 0.14f), accent, Color.Transparent)
    }

    Box(
        modifier = modifier
            .clip(shape)
            .background(bg)
            .then(if (borderColor != Color.Transparent) Modifier.border(1.dp, borderColor, shape) else Modifier)
            .padding(horizontal = 8.dp, vertical = 3.dp),
    ) {
        Text(
            text = label,
            fontSize = 11.sp,
            fontWeight = FontWeight.SemiBold,
            color = fg,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun WidgetProgressNode(
    node: WidgetNode,
    modifier: Modifier = Modifier,
) {
    val rawVal = node.doubleValue ?: 0.0
    val minVal = node.min ?: 0.0
    val maxVal = node.max ?: if (rawVal > 1.0) 100.0 else 1.0
    val span = (maxVal - minVal).takeIf { it > 0.0 } ?: 1.0
    val fraction = ((rawVal - minVal) / span).toFloat().coerceIn(0f, 1f)
    val progressLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (!progressLabel.isNullOrBlank()) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = progressLabel,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    text = "${(fraction * 100).toInt()}%",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
            }
        }
        LinearProgressIndicator(
            progress = { fraction },
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(CircleShape),
            color = resolveSemanticColor(node.color) ?: MaterialTheme.colorScheme.tertiary,
            trackColor = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.5f),
        )
    }
}

@Composable
private fun WidgetChartNode(
    node: WidgetNode,
    modifier: Modifier = Modifier,
) {
    if (node.data.isEmpty() || node.series.isEmpty()) return
    val xKey = node.xAxis ?: node.data.first().keys.firstOrNull() ?: ""
    val maxValue = node.data.flatMap { row ->
        node.series.map { s -> (row[s.dataKey] as? JsonPrimitive)?.doubleOrNull ?: 0.0 }
    }.maxOrNull()?.takeIf { it > 0.0 } ?: 1.0

    val palette = listOf(
        MaterialTheme.colorScheme.tertiary,
        AppColors.status.success,
        AppColors.status.warning,
        MaterialTheme.colorScheme.error,
        AppColors.status.cmdTasks,
    )

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (node.showLegend != false && node.series.size > 1) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                node.series.forEachIndexed { idx, s ->
                    val barColor = resolveSemanticColor(s.color) ?: palette[idx % palette.size]
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(barColor),
                        )
                        Text(
                            text = s.label ?: s.dataKey,
                            fontSize = 11.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        node.data.forEach { row ->
            val rowLabel = (row[xKey] as? JsonPrimitive)?.content.orEmpty()
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                if (rowLabel.isNotBlank()) {
                    Text(
                        text = rowLabel,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
                node.series.forEachIndexed { idx, s ->
                    val v = (row[s.dataKey] as? JsonPrimitive)?.doubleOrNull ?: 0.0
                    val ratio = (v / maxValue).toFloat().coerceIn(0f, 1f)
                    val barColor = resolveSemanticColor(s.color) ?: palette[idx % palette.size]
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .height(8.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.45f)),
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(ratio)
                                    .height(8.dp)
                                    .clip(CircleShape)
                                    .background(barColor),
                            )
                        }
                        Text(
                            text = if (v == v.toLong().toDouble()) v.toLong().toString() else "%.1f".format(v),
                            fontSize = 11.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun WidgetButtonNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val effectiveAction = node.onClickAction ?: if (node.submit == true) ctx.formSubmitAction else null
    val isClient = isClientOnlyWidgetAction(effectiveAction)
    val ref = node.id ?: node.label?.ifBlank { null } ?: "button"
    val enabled = !ctx.locked &&
        node.disabled != true &&
        ctx.pendingRef == null &&
        (!ctx.viewOnly || isClient)
    val style = node.style
        ?: node.variant
        ?: if (node.submit == true) "primary" else "secondary"

    WidgetActionButton(
        label = node.label ?: node.stringValue ?: LocalAppStrings.current.lang.pick(en = "Action", zh = "操作"),
        style = style,
        enabled = enabled,
        loading = ctx.pendingRef == ref,
        acked = ctx.ackedRef == ref,
        iconStart = node.iconStart,
        iconEnd = node.iconEnd,
        onClick = {
            ctx.onTriggerAction(
                ref,
                effectiveAction,
                node.submit == true,
                false,
            )
        },
        modifier = if (node.block == true) modifier.fillMaxWidth() else modifier,
    )
}

@Composable
private fun WidgetActionButton(
    label: String,
    style: String,
    enabled: Boolean,
    loading: Boolean,
    acked: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    iconStart: String? = null,
    iconEnd: String? = null,
) {
    val contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp)
    val minHeightMod = modifier.defaultMinSize(minHeight = 36.dp)

    @Composable
    fun ButtonInner(tint: Color) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            when {
                loading -> CircularProgressIndicator(
                    modifier = Modifier.size(14.dp),
                    strokeWidth = 2.dp,
                    color = tint,
                )
                acked -> Icon(
                    imageVector = Icons.Filled.Check,
                    contentDescription = LocalAppStrings.current.lang.pick(en = "Done", zh = "已完成"),
                    tint = tint,
                    modifier = Modifier.size(14.dp),
                )
                iconStart != null -> Icon(
                    imageVector = mapWidgetIcon(iconStart),
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier.size(15.dp),
                )
            }
            Text(
                text = label,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!loading && !acked && iconEnd != null) {
                Icon(
                    imageVector = mapWidgetIcon(iconEnd),
                    contentDescription = null,
                    tint = tint,
                    modifier = Modifier.size(15.dp),
                )
            }
        }
    }

    when (style) {
        "primary" -> Button(
            onClick = onClick,
            enabled = enabled,
            shape = CircleShape,
            contentPadding = contentPadding,
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            modifier = minHeightMod,
        ) {
            ButtonInner(MaterialTheme.colorScheme.onPrimary)
        }

        "danger", "destructive" -> Button(
            onClick = onClick,
            enabled = enabled,
            shape = CircleShape,
            contentPadding = contentPadding,
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.error,
                contentColor = MaterialTheme.colorScheme.onError,
            ),
            modifier = minHeightMod,
        ) {
            ButtonInner(MaterialTheme.colorScheme.onError)
        }

        "outline" -> OutlinedButton(
            onClick = onClick,
            enabled = enabled,
            shape = CircleShape,
            contentPadding = contentPadding,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = MaterialTheme.colorScheme.onSurface,
            ),
            modifier = minHeightMod,
        ) {
            ButtonInner(MaterialTheme.colorScheme.onSurface)
        }

        "quiet", "ghost" -> TextButton(
            onClick = onClick,
            enabled = enabled,
            shape = CircleShape,
            contentPadding = contentPadding,
            colors = ButtonDefaults.textButtonColors(
                contentColor = MaterialTheme.colorScheme.onSurface,
            ),
            modifier = minHeightMod,
        ) {
            ButtonInner(MaterialTheme.colorScheme.onSurface)
        }

        else -> Button(
            onClick = onClick,
            enabled = enabled,
            shape = CircleShape,
            contentPadding = contentPadding,
            elevation = ButtonDefaults.buttonElevation(0.dp, 0.dp, 0.dp, 0.dp, 0.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f),
                contentColor = MaterialTheme.colorScheme.onSurface,
            ),
            modifier = minHeightMod,
        ) {
            ButtonInner(MaterialTheme.colorScheme.onSurface)
        }
    }
}

@Composable
private fun WidgetSelectNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val allowOther = node.allowOther != false
    val currentVal = (ctx.values[fieldName] as? JsonPrimitive)?.content
    val selectedOption = node.options.firstOrNull { it.value == currentVal }
    val isOtherSelected = currentVal == OTHER_SENTINEL
    var menuExpanded by remember(fieldName) { mutableStateOf(false) }
    val selectLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (!selectLabel.isNullOrBlank()) {
            Text(
                text = if (node.required == true) "${selectLabel} *" else selectLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }

        Box(modifier = Modifier.fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .border(1.dp, MaterialTheme.colorScheme.outlineVariant, RoundedCornerShape(10.dp))
                    .then(if (enabled) Modifier.clickable { menuExpanded = true } else Modifier)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                val lang = LocalAppStrings.current.lang
                val displayText = when {
                    selectedOption != null -> selectedOption.label
                    isOtherSelected -> lang.pick(en = "Other", zh = "其他")
                    !currentVal.isNullOrBlank() -> currentVal
                    else -> node.placeholder ?: lang.pick(en = "Select...", zh = "请选择…")
                }
                val isPlaceholder = selectedOption == null && !isOtherSelected && currentVal.isNullOrBlank()
                Text(
                    text = displayText,
                    fontSize = 14.sp,
                    color = if (isPlaceholder) {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    } else {
                        MaterialTheme.colorScheme.onSurface
                    },
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    imageVector = Icons.Filled.ArrowDropDown,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(20.dp),
                )
            }

            DropdownMenu(
                expanded = menuExpanded,
                onDismissRequest = { menuExpanded = false },
            ) {
                node.options.forEach { opt ->
                    val optDescription = opt.description
                    DropdownMenuItem(
                        text = {
                            Column {
                                Text(text = opt.label, fontSize = 14.sp)
                                if (!optDescription.isNullOrBlank()) {
                                    Text(
                                        text = optDescription,
                                        fontSize = 12.sp,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                        },
                        enabled = !opt.disabled,
                        onClick = {
                            ctx.values[fieldName] = JsonPrimitive(opt.value)
                            menuExpanded = false
                        },
                    )
                }
                if (allowOther) {
                    DropdownMenuItem(
                        text = { Text(text = LocalAppStrings.current.lang.pick(en = "Other", zh = "其他"), fontSize = 14.sp) },
                        onClick = {
                            ctx.values[fieldName] = JsonPrimitive(OTHER_SENTINEL)
                            menuExpanded = false
                        },
                    )
                }
            }
        }

        if (allowOther && isOtherSelected) {
            OutlinedTextField(
                value = ctx.other[fieldName].orEmpty(),
                onValueChange = { ctx.other[fieldName] = it },
                enabled = enabled,
                singleLine = true,
                placeholder = { Text(LocalAppStrings.current.lang.pick(en = "Enter custom value...", zh = "输入自定义内容…")) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WidgetRadioGroupNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val allowOther = node.allowOther != false
    val currentVal = (ctx.values[fieldName] as? JsonPrimitive)?.content
    val isOtherSelected = currentVal == OTHER_SENTINEL
    val horizontal = node.direction == "horizontal" || node.direction == "row"
    val radioLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (!radioLabel.isNullOrBlank()) {
            Text(
                text = if (node.required == true) "${radioLabel} *" else radioLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }

        @Composable
        fun RadioOptionItem(
            selected: Boolean,
            optionEnabled: Boolean,
            label: String,
            description: String?,
            onSelect: () -> Unit,
        ) {
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .then(if (optionEnabled) Modifier.clickable(onClick = onSelect) else Modifier)
                    .padding(end = 8.dp, top = 2.dp, bottom = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(
                    selected = selected,
                    onClick = if (optionEnabled) onSelect else null,
                    enabled = optionEnabled,
                )
                Column {
                    Text(
                        text = label,
                        fontSize = 14.sp,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    if (!description.isNullOrBlank()) {
                        Text(
                            text = description,
                            fontSize = 12.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }

        if (horizontal) {
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                node.options.forEach { opt ->
                    RadioOptionItem(
                        selected = currentVal == opt.value,
                        optionEnabled = enabled && !opt.disabled,
                        label = opt.label,
                        description = opt.description,
                        onSelect = { ctx.values[fieldName] = JsonPrimitive(opt.value) },
                    )
                }
                if (allowOther) {
                    RadioOptionItem(
                        selected = isOtherSelected,
                        optionEnabled = enabled,
                        label = LocalAppStrings.current.lang.pick(en = "Other", zh = "其他"),
                        description = null,
                        onSelect = { ctx.values[fieldName] = JsonPrimitive(OTHER_SENTINEL) },
                    )
                }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                node.options.forEach { opt ->
                    RadioOptionItem(
                        selected = currentVal == opt.value,
                        optionEnabled = enabled && !opt.disabled,
                        label = opt.label,
                        description = opt.description,
                        onSelect = { ctx.values[fieldName] = JsonPrimitive(opt.value) },
                    )
                }
                if (allowOther) {
                    RadioOptionItem(
                        selected = isOtherSelected,
                        optionEnabled = enabled,
                        label = LocalAppStrings.current.lang.pick(en = "Other", zh = "其他"),
                        description = null,
                        onSelect = { ctx.values[fieldName] = JsonPrimitive(OTHER_SENTINEL) },
                    )
                }
            }
        }

        if (allowOther && isOtherSelected) {
            OutlinedTextField(
                value = ctx.other[fieldName].orEmpty(),
                onValueChange = { ctx.other[fieldName] = it },
                enabled = enabled,
                singleLine = true,
                placeholder = { Text(LocalAppStrings.current.lang.pick(en = "Enter custom value...", zh = "输入自定义内容…")) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

@Composable
private fun WidgetCheckboxNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val checked = (ctx.values[fieldName] as? JsonPrimitive)?.booleanOrNull
        ?: node.defaultChecked
        ?: false

    Row(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .then(
                if (enabled) {
                    Modifier.clickable { ctx.values[fieldName] = JsonPrimitive(!checked) }
                } else {
                    Modifier
                },
            )
            .padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = if (enabled) {
                { ctx.values[fieldName] = JsonPrimitive(it) }
            } else {
                null
            },
            enabled = enabled,
        )
        val text = node.label ?: node.stringValue.orEmpty()
        if (text.isNotEmpty()) {
            Text(
                text = if (node.required == true) "$text *" else text,
                fontSize = 14.sp,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

@Composable
private fun WidgetTextInputNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    multiline: Boolean,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val textValue = (ctx.values[fieldName] as? JsonPrimitive)?.content.orEmpty()
    val inputLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (!inputLabel.isNullOrBlank()) {
            Text(
                text = if (node.required == true) "${inputLabel} *" else inputLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        OutlinedTextField(
            value = textValue,
            onValueChange = { ctx.values[fieldName] = JsonPrimitive(it) },
            enabled = enabled,
            singleLine = !multiline,
            minLines = if (multiline) (node.rows ?: 3).coerceAtLeast(2) else 1,
            placeholder = node.placeholder?.let { ph -> { Text(ph) } },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@Composable
private fun WidgetDateOrTimeInputNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    defaultPlaceholder: String,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val textValue = (ctx.values[fieldName] as? JsonPrimitive)?.content.orEmpty()
    val dateLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        if (!dateLabel.isNullOrBlank()) {
            Text(
                text = if (node.required == true) "${dateLabel} *" else dateLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        OutlinedTextField(
            value = textValue,
            onValueChange = { ctx.values[fieldName] = JsonPrimitive(it) },
            enabled = enabled,
            singleLine = true,
            placeholder = { Text(node.placeholder ?: defaultPlaceholder) },
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun WidgetDayPickerNode(
    node: WidgetNode,
    ctx: WidgetRenderContext,
    modifier: Modifier = Modifier,
) {
    val fieldName = node.name?.takeIf { it.isNotBlank() } ?: return
    val enabled = !ctx.locked && node.disabled != true && !ctx.viewOnly
    val currentRaw = (ctx.values[fieldName] as? JsonPrimitive)?.content.orEmpty()
    val selectedDays = currentRaw
        .split(",")
        .map { it.trim().lowercase() }
        .filter { it.isNotEmpty() }
        .toSet()
    val dayLabel = node.label

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (!dayLabel.isNullOrBlank()) {
            Text(
                text = if (node.required == true) "${dayLabel} *" else dayLabel,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            val lang = LocalAppStrings.current.lang
            WEEKDAYS.forEach { day ->
                val code = day.code
                val shortLabel = lang.pick(en = day.en, zh = day.zh)
                val isSelected = code in selectedDays
                val bg = if (isSelected) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurface.copy(alpha = 0.08f)
                }
                val fg = if (isSelected) {
                    MaterialTheme.colorScheme.onPrimary
                } else {
                    MaterialTheme.colorScheme.onSurface
                }
                Box(
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(bg)
                        .then(
                            if (enabled) {
                                Modifier.clickable {
                                    val next = if (isSelected) selectedDays - code else selectedDays + code
                                    val ordered = WEEKDAYS.map { it.code }.filter { it in next }
                                    ctx.values[fieldName] = JsonPrimitive(ordered.joinToString(","))
                                }
                            } else {
                                Modifier
                            },
                        )
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    Text(
                        text = shortLabel,
                        fontSize = 12.sp,
                        fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Normal,
                        color = fg,
                    )
                }
            }
        }
    }
}

private fun cardMaxWidth(size: String?): Dp = when (size) {
    "sm" -> 360.dp
    "md" -> 440.dp
    else -> 600.dp
}

private fun resolvePadding(padding: String?, defaultDp: Dp): Dp = when (padding) {
    "none", "0" -> 0.dp
    "xs" -> 6.dp
    "sm" -> 10.dp
    "md" -> 14.dp
    "lg" -> 18.dp
    "xl" -> 22.dp
    else -> padding?.toIntOrNull()?.dp ?: defaultDp
}

private fun resolveHorizontalArrangement(justify: String?, gap: Dp): Arrangement.Horizontal = when (justify) {
    "center" -> Arrangement.spacedBy(gap, Alignment.CenterHorizontally)
    "end" -> Arrangement.spacedBy(gap, Alignment.End)
    "between" -> Arrangement.SpaceBetween
    "around" -> Arrangement.SpaceAround
    "evenly" -> Arrangement.SpaceEvenly
    else -> Arrangement.spacedBy(gap)
}

private fun resolveVerticalAlignment(align: String?): Alignment.Vertical = when (align) {
    "start", "top" -> Alignment.Top
    "end", "bottom" -> Alignment.Bottom
    else -> Alignment.CenterVertically
}

private fun resolveHorizontalAlignment(align: String?): Alignment.Horizontal = when (align) {
    "center" -> Alignment.CenterHorizontally
    "end", "right" -> Alignment.End
    else -> Alignment.Start
}

private fun resolveTextAlign(align: String?): TextAlign = when (align) {
    "center" -> TextAlign.Center
    "end", "right" -> TextAlign.End
    else -> TextAlign.Start
}

@Composable
private fun resolveSemanticColor(color: String?): Color? = when (color?.lowercase()) {
    null, "" -> null
    "primary", "accent" -> MaterialTheme.colorScheme.primary
    "secondary", "muted", "tertiary" -> MaterialTheme.colorScheme.onSurfaceVariant
    "info", "blue" -> AppColors.status.info
    "success", "green" -> AppColors.status.success
    "warning", "amber", "orange", "yellow" -> AppColors.status.warning
    "danger", "error", "red", "destructive" -> MaterialTheme.colorScheme.error
    else -> parseHexColorOrNull(color)
}

private fun parseHexColorOrNull(raw: String): Color? {
    val hex = raw.trim().removePrefix("#")
    return when (hex.length) {
        6 -> hex.toLongOrNull(16)?.let { Color((0xFF000000L or it).toInt()) }
        8 -> hex.toLongOrNull(16)?.let { Color(it.toInt()) }
        else -> null
    }
}

private fun mapWidgetIcon(name: String): ImageVector = when (name.lowercase()) {
    "check", "done", "ok" -> Icons.Filled.Check
    "check-circle", "check_circle", "success" -> Icons.Filled.CheckCircle
    "close", "x", "cancel" -> Icons.Filled.Close
    "warning", "alert", "alert-triangle" -> Icons.Filled.Warning
    "add", "plus" -> Icons.Filled.Add
    "add-circle", "plus-circle" -> Icons.Filled.AddCircle
    "delete", "trash" -> Icons.Filled.Delete
    "edit", "pencil" -> Icons.Filled.Edit
    "search" -> Icons.Filled.Search
    "settings", "gear" -> Icons.Filled.Settings
    "star", "sparkle" -> Icons.Filled.Star
    "bell", "notifications" -> Icons.Filled.Notifications
    "lock" -> Icons.Filled.Lock
    "person", "user" -> Icons.Filled.Person
    "phone" -> Icons.Filled.Phone
    "call" -> Icons.Filled.Call
    "share", "external-link" -> Icons.Filled.Share
    "play" -> Icons.Filled.PlayArrow
    "send" -> Icons.AutoMirrored.Filled.Send
    "list" -> Icons.AutoMirrored.Filled.List
    "build", "wrench", "tool" -> Icons.Filled.Build
    "chevron-right", "arrow-right" -> Icons.AutoMirrored.Filled.KeyboardArrowRight
    "chevron-left", "arrow-left" -> Icons.AutoMirrored.Filled.KeyboardArrowLeft
    "chevron-down", "arrow-down" -> Icons.Filled.KeyboardArrowDown
    "chevron-up", "arrow-up" -> Icons.Filled.KeyboardArrowUp
    "more", "more-vert" -> Icons.Filled.MoreVert
    else -> Icons.Filled.Info
}
