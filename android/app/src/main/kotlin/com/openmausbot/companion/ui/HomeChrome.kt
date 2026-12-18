package com.openmausbot.companion.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.Room
import com.openmausbot.companion.core.UiLanguage

/*
 * The home screen's pieces, at the reference's measurements
 * (docs/redesign/reference/motion-spec.md, §2 Home): a big centred bot, folders
 * that open in place, 66 dp rows, round buttons floating at the corners and a
 * search pill along the bottom.
 */

/** Left and right margin of everything that floats or lines up on the page. */
internal val PAGE_MARGIN: Dp = 17.dp

/** The account button: the initial of the person paired, on the raised grey. */
@Composable
internal fun AccountButton(name: String?, onClick: () -> Unit, modifier: Modifier = Modifier) {
    TouchTarget(onClick = onClick, size = CHROME_BUTTON, contentDescription = "Account and settings", modifier = modifier) {
        Box(
            modifier = Modifier
                .size(CHROME_BUTTON)
                .background(MaterialTheme.colorScheme.surfaceContainerHighest, CircleShape)
                .border(Dp.Hairline, AppColors.hairline, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = name?.trim()?.firstOrNull()?.uppercase() ?: "•",
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
    }
}

/**
 * The bot at the top of home: a 93 dp face, a star when it is the Chief of
 * Staff, the name beneath in small type.
 */
@Composable
internal fun HomeHero(bot: Bot, face: MausState, chief: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier = modifier.pressable(onClick = onClick, onClickLabel = "Chat with ${bot.name}"),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(modifier = Modifier.size(HERO + 6.dp)) {
            BotAvatar(bot = bot, size = HERO, state = face, modifier = Modifier.align(Alignment.Center))
            if (chief) {
                CrownBadge(
                    size = 30.dp,
                    ringColor = MaterialTheme.colorScheme.background,
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .offset(x = 2.dp, y = (-4).dp),
                )
            }
            val heroStatus = botVisualStatus(busy = bot.busy == true, unread = bot.unread)
            if (heroStatus != BotVisualStatus.IDLE) {
                BotStatusBadge(
                    status = heroStatus,
                    size = 14.dp,
                    ringColor = MaterialTheme.colorScheme.background,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = (-2).dp, y = 2.dp),
                )
            }
        }
        Spacer(Modifier.height(7.dp))
        Text(
            text = bot.name,
            style = MaterialTheme.typography.bodyMedium.copy(fontSize = 13.sp, lineHeight = 18.sp),
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Gold crown badge matching the PC Chief of Staff indicator. */
@Composable
internal fun CrownBadge(
    size: Dp,
    ringColor: Color,
    modifier: Modifier = Modifier,
) {
    Box(
        modifier = modifier
            .size(size)
            .background(ringColor, CircleShape)
            .padding(2.dp)
            .background(AppColors.status.crown, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Canvas(modifier = Modifier.size(size * 0.56f)) {
            val w = this.size.width
            val h = this.size.height
            val path = Path().apply {
                moveTo(w * 0.10f, h * 0.78f)
                lineTo(w * 0.08f, h * 0.28f)
                lineTo(w * 0.34f, h * 0.52f)
                lineTo(w * 0.50f, h * 0.18f)
                lineTo(w * 0.66f, h * 0.52f)
                lineTo(w * 0.92f, h * 0.28f)
                lineTo(w * 0.90f, h * 0.78f)
                close()
            }
            drawPath(path, Color.White)
        }
    }
}

private val HERO = 93.dp

/**
 * A folder of rows that opens in place. Collapsed: "Name  7  ›". Open: "Name ⌄",
 * the count gone at once, the chevron turning over 120 ms, the rows revealed by
 * a 230 ms ease-out height animation and folded away by a 130 ms ease-in one.
 * The header itself shows no press feedback, as in the reference.
 */
@Composable
internal fun HomeFolder(
    title: String,
    count: Int,
    expanded: Boolean,
    onToggle: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    val turn by animateFloatAsState(
        targetValue = if (expanded) 90f else 0f,
        animationSpec = tween(Durations.CHEVRON, easing = EaseOutCubic),
        label = "folder-chevron",
    )
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(FOLDER_HEADER)
                .pressable(
                    onClick = onToggle,
                    press = Press.NONE,
                    onClickLabel = if (expanded) "Collapse $title" else "Expand $title",
                )
                .padding(horizontal = 19.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (!expanded) {
                Spacer(Modifier.width(10.dp))
                Text(
                    text = count.toString(),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.outline,
                )
            }
            Spacer(Modifier.width(6.dp))
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.outline,
                modifier = Modifier
                    .size(20.dp)
                    .graphicsLayer { rotationZ = turn },
            )
        }
        AnimatedVisibility(
            visible = expanded,
            enter = expandVertically(tween(Durations.FOLDER_EXPAND, easing = EaseOutCubic), expandFrom = Alignment.Top) +
                fadeIn(tween(40)),
            exit = fadeOut(tween(30)) +
                shrinkVertically(tween(Durations.FOLDER_COLLAPSE, easing = EaseInCubic), shrinkTowards = Alignment.Top),
        ) {
            Column(content = content)
        }
    }
}

private val FOLDER_HEADER = 42.dp

/**
 * One conversation, 66 dp: a 60 dp face, the name in medium weight with the
 * time at the right, one line of preview beneath with the unread dot at its end.
 * Pressed, the content shrinks to 96% and dims to 77%; the background never
 * changes.
 */
@OptIn(ExperimentalFoundationApi::class)
internal fun Room.isEveryoneRoom(): Boolean =
    name.equals("Everyone", ignoreCase = true) || name == "全員" || id == "default-group:team"

/** A group filed under a department. Everyone, unsectioned rooms, and DMs stay on Home. */
internal fun Room.isDepartmentGroupChat(): Boolean =
    dm != true && !isEveryoneRoom() &&
        (
            defaultKind?.trim()?.equals("department", ignoreCase = true) == true ||
                !section.isNullOrBlank()
            )

/**
 * A department chat that has a heading to actually live under. The kind alone
 * is not enough to hide a room from Home: a sectionless department room has no
 * section to appear in, so filing it away would make it an orphan — it stays
 * on Home until the desktop gives it a section.
 */
internal fun Room.belongsToDepartmentSection(): Boolean =
    isDepartmentGroupChat() && !section.isNullOrBlank()

internal fun Chat.isEveryoneRoom(): Boolean = when (this) {
    is Chat.RoomChat -> room.isEveryoneRoom()
    is Chat.BotChat -> false
}

internal fun Chat.displayName(lang: UiLanguage): String =
    if (isEveryoneRoom()) lang.pick(en = "Everyone", ja = "全員", zh = "所有人") else name

@Composable
internal fun HomeRow(
    chat: Chat,
    preview: String,
    time: String,
    face: MausState,
    waiting: Boolean,
    onClick: () -> Unit,
    onLongClick: (() -> Unit)? = null,
    showProviderIcon: Boolean = false,
    threadsExpanded: Boolean = false,
    onToggleThreads: (() -> Unit)? = null,
    /** Department rows are tightened to 54 dp; everything else keeps 66 dp. */
    compact: Boolean = false,
    /** The row-end "+": one new thread on this bot, when the row offers it. */
    onNewThread: (() -> Unit)? = null,
    /** DM rows draw their member faces the way the PC sidebar does. */
    roomMembers: List<Bot> = emptyList(),
    modifier: Modifier = Modifier,
) {
    val strings = LocalAppStrings.current
    val turn by animateFloatAsState(
        targetValue = if (threadsExpanded) 90f else 0f,
        animationSpec = tween(160),
        label = "thread-chevron",
    )
    val clickModifier = if (onLongClick != null) {
        Modifier.combinedClickable(onClick = onClick, onLongClick = onLongClick)
    } else {
        Modifier.pressable(onClick = onClick, press = Press.ROW)
    }
    val departmentHighlight = chat is Chat.RoomChat && chat.room.isDepartmentGroupChat()
    Row(
        modifier = modifier
            .fillMaxWidth()
            .then(
                if (departmentHighlight) {
                    Modifier
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(secondaryTint.copy(alpha = 0.06f))
                } else {
                    Modifier
                },
            )
            .height(if (compact) ROW_HEIGHT_COMPACT else ROW_HEIGHT)
            .then(clickModifier)
            .padding(start = if (compact) 12.dp else 19.dp, end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ChatAvatar(
            chat = chat,
            size = if (compact) ROW_AVATAR_COMPACT else ROW_AVATAR,
            state = face,
            animated = false,
            members = roomMembers,
        )
        Spacer(Modifier.width(if (compact) 10.dp else 14.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = chat.displayName(strings.lang),
                        style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold),
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false),
                    )
                    if (showProviderIcon && chat is Chat.BotChat) {
                        Spacer(Modifier.width(6.dp))
                        ProviderBadge(
                            provider = "${chat.bot.modelSelection.instanceId} ${chat.bot.modelSelection.model}",
                            size = 15.dp,
                        )
                    }
                }
                if (time.isNotEmpty()) {
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = time,
                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 13.sp),
                        color = MaterialTheme.colorScheme.outline,
                        maxLines = 1,
                    )
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                val subtitle = when {
                    waiting -> strings.waitingOnYou
                    preview.isNotEmpty() -> preview
                    chat is Chat.RoomChat -> strings.noMessagesYet
                    chat is Chat.BotChat -> chat.bot.title
                        .ifBlank { chat.bot.description }
                        .ifBlank { " " }
                    else -> " "
                }
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (waiting) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                val rowStatus = botVisualStatus(busy = chat.busy, unread = chat.unread)
                if (rowStatus != BotVisualStatus.IDLE) {
                    Spacer(Modifier.width(8.dp))
                    BotStatusBadge(status = rowStatus, size = 10.dp)
                }
            }
        }
        if (onToggleThreads != null) {
            TouchTarget(
                onClick = onToggleThreads,
                size = 32.dp,
                contentDescription = strings.showThreads,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.outline,
                    modifier = Modifier
                        .size(18.dp)
                        .graphicsLayer { rotationZ = turn },
                )
            }
        }
        if (onNewThread != null) {
            TouchTarget(
                onClick = onNewThread,
                size = 40.dp,
                contentDescription = strings.lang.pick(en = "New thread", ja = "新しいスレッド", zh = "新建对话"),
            ) {
                Icon(
                    imageVector = Icons.Filled.Add,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.outline,
                    modifier = Modifier.size(19.dp),
                )
            }
        }
    }
}

private val ROW_HEIGHT = 66.dp
private val ROW_HEIGHT_COMPACT = 54.dp
private val ROW_AVATAR = 60.dp
private val ROW_AVATAR_COMPACT = 44.dp

/** One line of an anchored menu. */
internal data class MenuItem(
    val label: String,
    val icon: ImageVector,
    val enabled: Boolean = true,
    val onClick: () -> Unit,
)

/**
 * An anchored menu the way the reference draws one: 240 dp wide, 16 dp corners,
 * a hairline, 41 dp lines with a 17 dp grey glyph, 10 dp from what opened it —
 * and no animation at all, in or out, and no scrim.
 */
@Composable
internal fun AnchoredMenu(
    expanded: Boolean,
    onDismiss: () -> Unit,
    items: List<MenuItem>,
    alignEnd: Boolean,
    above: Boolean = false,
) {
    if (!expanded) return
    val gap = with(androidx.compose.ui.platform.LocalDensity.current) { 10.dp.roundToPx() }
    Popup(
        popupPositionProvider = AnchorBelow(gap, alignEnd, above),
        onDismissRequest = onDismiss,
        properties = PopupProperties(focusable = true),
    ) {
        Column(
            modifier = Modifier
                .width(240.dp)
                .background(MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(16.dp))
                .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(16.dp))
                .padding(vertical = 6.dp),
        ) {
            items.forEach { item ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(41.dp + 6.dp)
                        .pressable(
                            onClick = {
                                onDismiss()
                                item.onClick()
                            },
                            press = Press.ROW,
                            enabled = item.enabled,
                        )
                        .padding(horizontal = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = item.icon,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(19.dp),
                    )
                    Spacer(Modifier.width(16.dp))
                    Text(
                        text = item.label,
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurface.copy(alpha = if (item.enabled) 1f else 0.38f),
                    )
                }
            }
        }
    }
}

/** Under (or over) the anchor, flush with its left or right edge. */
private class AnchorBelow(private val gap: Int, private val alignEnd: Boolean, private val above: Boolean) :
    PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize,
    ): IntOffset {
        val x = if (alignEnd) anchorBounds.right - popupContentSize.width else anchorBounds.left
        val y = if (above) anchorBounds.top - gap - popupContentSize.height else anchorBounds.bottom + gap
        return IntOffset(
            x.coerceIn(0, (windowSize.width - popupContentSize.width).coerceAtLeast(0)),
            y.coerceIn(0, (windowSize.height - popupContentSize.height).coerceAtLeast(0)),
        )
    }
}
