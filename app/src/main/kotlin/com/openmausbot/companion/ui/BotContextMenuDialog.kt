package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.openmausbot.companion.core.Bot

/**
 * PC-style context menu opened by long-pressing a bot row or pinned tile.
 * Mirrors the desktop right-click menu layout and grouping.
 */
@Composable
internal fun BotContextMenuDialog(
    bot: Bot,
    strings: AppStrings,
    onDismiss: () -> Unit,
    onTogglePin: () -> Unit,
    onMoveToDepartment: () -> Unit,
    onToggleUnread: () -> Unit,
    onNewThread: () -> Unit,
    onShowThreads: () -> Unit,
    onRename: () -> Unit,
    onPublish: () -> Unit,
    onCopyId: () -> Unit,
    onMore: () -> Unit,
    onArchive: () -> Unit,
    onDelete: () -> Unit,
) {
    Dialog(onDismissRequest = onDismiss) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surfaceContainerHigh,
            tonalElevation = 4.dp,
            shadowElevation = 12.dp,
            modifier = Modifier.fillMaxWidth(0.90f),
        ) {
            Column(modifier = Modifier.padding(vertical = 8.dp)) {
                ContextMenuRow(
                    icon = Icons.Filled.Star,
                    label = if (bot.pinned == true) strings.unpin else strings.pin,
                    onClick = onTogglePin,
                )
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Filled.Send,
                    label = strings.moveToDepartment,
                    trailingChevron = true,
                    onClick = onMoveToDepartment,
                )
                ContextMenuRow(
                    icon = Icons.Filled.Notifications,
                    label = if (bot.unread) strings.markRead else strings.markUnread,
                    onClick = onToggleUnread,
                )

                HorizontalDivider(
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                    modifier = Modifier.padding(vertical = 4.dp),
                )

                ContextMenuRow(
                    icon = Icons.Filled.Add,
                    label = strings.newThread,
                    onClick = onNewThread,
                )
                ContextMenuRow(
                    icon = Icons.AutoMirrored.Filled.List,
                    label = strings.showThreads,
                    onClick = onShowThreads,
                )

                HorizontalDivider(
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                    modifier = Modifier.padding(vertical = 4.dp),
                )

                ContextMenuRow(
                    icon = Icons.Filled.Edit,
                    label = strings.rename,
                    onClick = onRename,
                )
                ContextMenuRow(
                    icon = Icons.Filled.Share,
                    label = strings.publishLabel,
                    trailingChevron = true,
                    onClick = onPublish,
                )
                ContextMenuRow(
                    icon = Icons.Filled.Info,
                    label = strings.copyConversationId,
                    onClick = onCopyId,
                )
                ContextMenuRow(
                    icon = Icons.Filled.MoreVert,
                    label = strings.moreLabel,
                    trailingChevron = true,
                    onClick = onMore,
                )

                HorizontalDivider(
                    color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f),
                    modifier = Modifier.padding(vertical = 4.dp),
                )

                ContextMenuRow(
                    icon = Icons.Filled.Lock,
                    label = strings.archive,
                    onClick = onArchive,
                )
                ContextMenuRow(
                    icon = Icons.Filled.Delete,
                    label = strings.delete,
                    destructive = true,
                    onClick = onDelete,
                )
            }
        }
    }
}

@Composable
private fun ContextMenuRow(
    icon: ImageVector,
    label: String,
    trailingChevron: Boolean = false,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val tint = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface
    val iconTint = if (destructive) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 6.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Color.Transparent)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Start,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = null,
            tint = iconTint,
            modifier = Modifier.size(19.dp),
        )
        Spacer(Modifier.width(14.dp))
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge,
            color = tint,
            modifier = Modifier.weight(1f),
        )
        if (trailingChevron) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
