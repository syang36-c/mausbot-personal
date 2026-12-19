package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.PlanUsageReport
import com.openmausbot.companion.core.PlanWindow
import com.openmausbot.companion.core.UsageFigures
import com.openmausbot.companion.core.UsageInsights
import com.openmausbot.companion.core.BotActivityRow
import com.openmausbot.companion.core.BotLibraryResponse
import com.openmausbot.companion.core.BotMemoryTeamItem
import com.openmausbot.companion.core.BotSkillItem
import com.openmausbot.companion.core.BrowserSiteItem
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.ThreadEventRow
import com.openmausbot.companion.core.UiLanguage
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

internal enum class ProfileSubPage {
    MEMORY,
    SKILLS,
    FOLDER,
    USAGE,
    ACTIVITY,
    INSPECTOR,
    WHERE_WORKS,
    SIGNED_IN_SITES,
}

@Composable
internal fun ProfileSubPageView(
    page: ProfileSubPage,
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
    onBack: () -> Unit,
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
) {
    val title = when (page) {
        ProfileSubPage.MEMORY -> strings.memoryLabel
        ProfileSubPage.SKILLS -> strings.skillsLabel
        ProfileSubPage.FOLDER -> strings.workFolderLabel
        ProfileSubPage.USAGE -> strings.usageLabel
        ProfileSubPage.ACTIVITY -> strings.activityLabel
        ProfileSubPage.INSPECTOR -> strings.inspectorLabel
        ProfileSubPage.WHERE_WORKS -> strings.whereWorksLabel
        ProfileSubPage.SIGNED_IN_SITES -> strings.signedInSitesLabel
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 20.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            ChromeButton(
                icon = Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                contentDescription = strings.backLabel,
                onClick = onBack,
                size = 40.dp,
            )
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
        }

        when (page) {
            ProfileSubPage.MEMORY -> MemorySubPage(bot, session, strings, lang)
            ProfileSubPage.SKILLS -> SkillsSubPage(bot, session, strings, lang)
            ProfileSubPage.FOLDER -> FolderSubPage(bot, session, strings, lang, onOpenSpace = onOpenSpace)
            ProfileSubPage.USAGE -> UsageSubPage(bot, session, lang)
            ProfileSubPage.ACTIVITY -> ActivitySubPage(bot, session, strings, lang)
            ProfileSubPage.INSPECTOR -> InspectorSubPage(bot, session, strings, lang)
            ProfileSubPage.WHERE_WORKS -> WhereWorksSubPage(bot, session, lang, onBack)
            ProfileSubPage.SIGNED_IN_SITES -> SignedInSitesSubPage(bot, session, strings, lang)
        }
    }
}

@Composable
private fun SubPageLoading(strings: AppStrings) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 120.dp),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
            Text(strings.loadingLabel, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        }
    }
}

@Composable
private fun SubPageError(strings: AppStrings, onRetry: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(strings.loadErrorLabel, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        OutlinedButton(onClick = onRetry) {
            Text(strings.retryLabel)
        }
    }
}

@Composable
private fun MemorySubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    val scope = rememberCoroutineScope()
    var loading by remember(bot.id) { mutableStateOf(true) }
    var failed by remember(bot.id) { mutableStateOf(false) }
    var memoryText by remember(bot.id) { mutableStateOf("") }
    var threadMemoryText by remember(bot.id) { mutableStateOf("") }
    var teamItems by remember(bot.id) { mutableStateOf<List<BotMemoryTeamItem>>(emptyList()) }
    var saving by remember { mutableStateOf(false) }
    var reloadKey by remember { mutableStateOf(0) }
    var pendingDeleteTeamItem by remember { mutableStateOf<BotMemoryTeamItem?>(null) }
    val connectionStatus by session.status.collectAsState()

    LaunchedEffect(bot.id, bot.threadId, reloadKey) {
        loading = true
        failed = false
        val errorBefore = session.actionError
        val mainMem = session.fetchBotMemoryFile(bot.id, "MEMORY.md")
        val threadMem = session.fetchBotThreadMemory(bot.id, bot.threadId)
        val teamMem = session.fetchTeamMemory(bot.id)
        if (mainMem == null && threadMem == null && teamMem == null) {
            // "Nothing saved yet" answers 404, which the fetches swallow
            // without raising actionError — so a null trio with no fresh
            // error is an empty memory to edit, not a failure. Offline and
            // real errors keep the retry screen.
            val freshError = session.actionError?.takeIf { it != errorBefore }
            failed = freshError != null || connectionStatus is Session.Status.Offline
        } else {
            memoryText = mainMem?.content.orEmpty()
            threadMemoryText = threadMem?.content.orEmpty()
            teamItems = teamMem?.items.orEmpty()
        }
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    if (failed) {
        SubPageError(strings) { reloadKey++ }
        return
    }
    // All three fetches came back empty without an error: nothing saved yet.
    // Say so explicitly rather than showing three blank fields in silence.
    val nothingSaved = memoryText.isBlank() && threadMemoryText.isBlank() && teamItems.isEmpty()

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = lang.pick(en = "What it remembers — review or edit below.", zh = "它记住的内容，可在下方查看或编辑。"),
            style = MaterialTheme.typography.bodySmall,
            color = secondaryTint,
        )
        if (nothingSaved) {
            Text(
                text = lang.pick(en = "Nothing saved yet. Type below and save to start its memory.", zh = "还没有保存的记忆。在下方输入并保存即可开始。"),
                style = MaterialTheme.typography.bodySmall,
                color = secondaryTint,
            )
        }
        Text(
            text = lang.pick(en = "Long-term memory (MEMORY.md)", zh = "长期记忆 (MEMORY.md)"),
            style = MaterialTheme.typography.labelLarge,
            color = secondaryTint,
        )
        OutlinedTextField(
            value = memoryText,
            onValueChange = { memoryText = it },
            modifier = Modifier.fillMaxWidth().heightIn(min = 110.dp),
            placeholder = { Text(strings.noneLabel) },
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    scope.launch {
                        saving = true
                        session.saveBotMemoryFile(bot.id, "MEMORY.md", memoryText)
                        saving = false
                    }
                },
                enabled = !saving,
            ) {
                Text(strings.save)
            }
            OutlinedButton(
                onClick = {
                    val rawLines = memoryText.lines().map { it.trimEnd() }
                    val tidied = rawLines
                        .filterIndexed { index, line ->
                            line.isNotBlank() || (index > 0 && rawLines[index - 1].isNotBlank())
                        }
                        .joinToString("\n")
                        .trim()
                    memoryText = tidied
                    scope.launch {
                        saving = true
                        session.saveBotMemoryFile(bot.id, "MEMORY.md", tidied)
                        saving = false
                    }
                },
                enabled = !saving && memoryText.isNotBlank(),
            ) {
                Text(lang.pick(en = "Tidy memory", zh = "整理记忆"))
            }
        }

        HorizontalDivider(color = AppColors.hairline)

        Text(
            text = lang.pick(en = "This thread's notes", zh = "这个对话的笔记"),
            style = MaterialTheme.typography.labelLarge,
            color = secondaryTint,
        )
        OutlinedTextField(
            value = threadMemoryText,
            onValueChange = { threadMemoryText = it },
            modifier = Modifier.fillMaxWidth().heightIn(min = 90.dp),
            placeholder = { Text(strings.noneLabel) },
        )
        OutlinedButton(
            onClick = {
                scope.launch {
                    saving = true
                    session.saveBotThreadMemory(bot.id, bot.threadId, threadMemoryText)
                    saving = false
                }
            },
            enabled = !saving,
        ) {
            Text(strings.save)
        }

        if (teamItems.isNotEmpty()) {
            HorizontalDivider(color = AppColors.hairline)
            Text(
                text = lang.pick(en = "Team memory", zh = "团队共享记忆"),
                style = MaterialTheme.typography.labelLarge,
                color = secondaryTint,
            )
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                teamItems.forEach { item ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(MaterialTheme.colorScheme.surfaceContainerLow)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(item.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                            if (item.detail.isNotBlank()) {
                                Text(item.detail, style = MaterialTheme.typography.bodySmall, color = secondaryTint)
                            }
                        }
                        IconButton(onClick = { pendingDeleteTeamItem = item }) {
                            Icon(Icons.Filled.Delete, contentDescription = strings.delete, tint = secondaryTint)
                        }
                    }
                }
            }
        }
        pendingDeleteTeamItem?.let { item ->
            AlertDialog(
                onDismissRequest = { pendingDeleteTeamItem = null },
                title = { Text(lang.pick(en = "Delete team memory?", zh = "删除团队记忆？")) },
                text = {
                    Text(
                        lang.pick(
                            en = "Delete \"${item.name}\"? This removes it for teammates who share it.",
                            zh = "确定删除“${item.name}”吗？共享此记忆的成员将无法继续读取。",
                        ),
                    )
                },
                confirmButton = {
                    TextButton(
                        onClick = {
                            pendingDeleteTeamItem = null
                            scope.launch {
                                if (session.deleteTeamMemory(bot.id, item.id)) {
                                    teamItems = teamItems.filterNot { it.id == item.id }
                                }
                            }
                        },
                    ) { Text(strings.delete, color = MaterialTheme.colorScheme.error) }
                },
                dismissButton = {
                    TextButton(onClick = { pendingDeleteTeamItem = null }) { Text(strings.cancel) }
                },
            )
        }
    }
}

@Composable
private fun SkillsSubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    val scope = rememberCoroutineScope()
    var loading by remember(bot.id) { mutableStateOf(true) }
    var skills by remember(bot.id) { mutableStateOf<List<BotSkillItem>?>(null) }
    var reloadKey by remember { mutableStateOf(0) }
    var pendingDeleteSkill by remember { mutableStateOf<BotSkillItem?>(null) }

    LaunchedEffect(bot.id, reloadKey) {
        loading = true
        skills = session.fetchBotSkills(bot.id)?.skills
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    val list = skills
    if (list == null) {
        SubPageError(strings) { reloadKey++ }
        return
    }
    if (list.isEmpty()) {
        EmptyState(
            title = strings.skillsLabel,
            description = lang.pick(en = "No skills configured for this bot.", zh = "这个机器人还没有配置技能。"),
        )
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        list.forEach { skill ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(12.dp))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(
                        text = skill.name,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                    )
                    if (skill.description.isNotBlank()) {
                        Text(
                            text = skill.description,
                            style = MaterialTheme.typography.bodySmall,
                            color = secondaryTint,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
                if (skill.editable) {
                    IconButton(onClick = { pendingDeleteSkill = skill }) {
                        Icon(Icons.Filled.Delete, contentDescription = strings.delete, tint = secondaryTint)
                    }
                }
            }
        }
    }
    pendingDeleteSkill?.let { skill ->
        AlertDialog(
            onDismissRequest = { pendingDeleteSkill = null },
            title = { Text(lang.pick(en = "Delete skill?", zh = "删除技能？")) },
            text = {
                Text(
                    lang.pick(
                        en = "Delete skill \"${skill.name}\"?",
                        zh = "确定删除技能“${skill.name}”吗？",
                    ),
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingDeleteSkill = null
                        scope.launch {
                            if (session.deleteBotSkill(bot.id, skill.name)) {
                                skills = list.filterNot { it.name == skill.name }
                            }
                        }
                    },
                ) { Text(strings.delete, color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteSkill = null }) { Text(strings.cancel) }
            },
        )
    }
}

@Composable
private fun FolderSubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
    onOpenSpace: ((Destination.SpaceDetail) -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    var pathDraft by remember(bot.id, bot.cwd) { mutableStateOf(bot.cwd.orEmpty()) }
    var saving by remember { mutableStateOf(false) }

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = lang.pick(en = "Leave blank to use this bot's private working folder.", zh = "留空则使用这个机器人专属的私有工作文件夹。"),
            style = MaterialTheme.typography.bodySmall,
            color = secondaryTint,
        )
        OutlinedTextField(
            value = pathDraft,
            onValueChange = { pathDraft = it },
            label = { Text(strings.workFolderLabel) },
            placeholder = { Text(strings.privateLabel) },
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                onClick = {
                    scope.launch {
                        saving = true
                        val trimmed = pathDraft.trim()
                        session.patchBot(
                            bot.id,
                            buildJsonObject {
                                put("cwd", if (trimmed.isEmpty()) JsonNull else JsonPrimitive(trimmed))
                            },
                        )
                        saving = false
                    }
                },
                enabled = !saving,
            ) {
                Text(strings.save)
            }
            if (!bot.cwd.isNullOrBlank()) {
                OutlinedButton(
                    onClick = {
                        pathDraft = ""
                        scope.launch {
                            saving = true
                            session.patchBot(bot.id, buildJsonObject { put("cwd", JsonNull) })
                            saving = false
                        }
                    },
                    enabled = !saving,
                ) {
                    Text(strings.privateLabel)
                }
            }
        }
        val resolvedCwd = bot.cwd
        if (!resolvedCwd.isNullOrBlank() && onOpenSpace != null) {
            OutlinedButton(
                onClick = {
                    onOpenSpace(
                        Destination.SpaceDetail(
                            spaceId = "dir:$resolvedCwd",
                            spaceName = Spaces.leafName(resolvedCwd),
                            cwd = resolvedCwd,
                            initialTab = 2,
                        ),
                    )
                },
            ) {
                Text(lang.pick(en = "Browse files", zh = "浏览文件"))
            }
        }
    }
}

@Composable
private fun UsageSubPage(bot: Bot, session: Session, lang: UiLanguage) {
    var plan by remember(bot.id) { mutableStateOf<PlanUsageReport?>(null) }
    var insights by remember(bot.id) { mutableStateOf<UsageInsights?>(null) }
    LaunchedEffect(bot.id) {
        val (from, to) = UsageRules.range(LocalDate.now())
        insights = session.fetchUsageInsights(from, to, ZoneId.systemDefault().id)
        plan = session.fetchPlanUsage()
    }

    insights?.let { week ->
        UsageHeading(lang.pick(en = "Last ${UsageRules.DAYS} days", zh = "近 ${UsageRules.DAYS} 天"))
        UsageCard {
            val mine = UsageRules.botFigures(week, bot.id) ?: UsageFigures()
            UsageRow(lang.pick(en = "${bot.name} turns", zh = "${bot.name} 轮数"), mine.turns.toString())
            UsageRow(lang.pick(en = "${bot.name} tokens", zh = "${bot.name} token"), UsageRules.tokens(mine))
            UsageRow(lang.pick(en = "${bot.name} cost", zh = "${bot.name} 费用"), UsageRules.cost(mine.costUsd))
            HorizontalDivider(color = AppColors.hairline)
            UsageRow(lang.pick(en = "All bots turns", zh = "全部 bot 轮数"), week.totals.turns.toString())
            UsageRow(lang.pick(en = "All bots tokens", zh = "全部 bot token"), UsageRules.tokens(week.totals))
            UsageRow(lang.pick(en = "All bots cost", zh = "全部 bot 费用"), UsageRules.cost(week.totals.costUsd))
            if (week.totals.errors > 0) {
                UsageRow(lang.pick(en = "Failed turns", zh = "失败轮数"), week.totals.errors.toString())
            }
        }
    }

    plan?.providers?.takeIf { it.isNotEmpty() }?.let { providers ->
        UsageHeading(lang.pick(en = "Plan limits", zh = "套餐额度"))
        UsageCard {
            providers.forEachIndexed { index, provider ->
                if (index > 0) HorizontalDivider(color = AppColors.hairline)
                Text(
                    text = listOfNotNull(provider.name, provider.plan).joinToString(" · "),
                    style = MaterialTheme.typography.bodyMedium,
                    fontWeight = FontWeight.Medium,
                )
                if (!provider.ok) {
                    Text(
                        text = provider.error ?: lang.pick(en = "Couldn't read this plan.", zh = "读不到这个套餐的用量。"),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
                UsageRules.windowLine(provider.fiveHour, lang)?.let { UsageRow(lang.pick(en = "5 hours", zh = "5 小时"), it) }
                UsageRules.windowLine(provider.weekly, lang)?.let { UsageRow(lang.pick(en = "Week", zh = "每周"), it) }
                provider.extra.forEach { extra ->
                    UsageRules.windowLine(PlanWindow(available = true, usedPercent = extra.usedPercent, resetsAt = extra.resetsAt), lang)
                        ?.let { UsageRow(extra.label, it) }
                }
            }
        }
    }

    UsageHeading(lang.pick(en = "This bot's threads", zh = "这个 bot 的对话合计"))
    val tasks = bot.tasks.orEmpty()
    val totalInput = tasks.sumOf { it.usage?.inputTokens ?: 0L }
    val totalOutput = tasks.sumOf { it.usage?.outputTokens ?: 0L }
    val totalCache = tasks.sumOf { it.usage?.cacheReadTokens ?: 0L }
    val totalCost = tasks.sumOf { it.usage?.costUsd ?: it.usage?.cost ?: 0.0 }
    val totalTurns = tasks.sumOf { it.usage?.turns ?: 0 }

    UsageCard {
        UsageRow(lang.pick(en = "Threads", zh = "对话数"), tasks.size.toString())
        UsageRow(lang.pick(en = "Turns", zh = "轮数"), totalTurns.toString())
        UsageRow(lang.pick(en = "Input tokens", zh = "输入 token"), "%,d".format(Locale.US, totalInput))
        UsageRow(lang.pick(en = "Output tokens", zh = "输出 token"), "%,d".format(Locale.US, totalOutput))
        if (totalCache > 0L) {
            UsageRow(lang.pick(en = "Cache read", zh = "缓存读取"), "%,d".format(Locale.US, totalCache))
        }
        UsageRow(lang.pick(en = "Estimated cost", zh = "预估费用"), "$%.4f".format(Locale.US, totalCost))
    }
}

@Composable
private fun UsageHeading(text: String) {
    Text(text, style = MaterialTheme.typography.labelLarge, color = secondaryTint)
}

@Composable
private fun UsageCard(content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainerLow)
            .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        content()
    }
}

@Composable
private fun UsageRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = secondaryTint)
        Text(
            value,
            style = MaterialTheme.typography.bodyMedium,
            fontFamily = FontFamily.Monospace,
            fontWeight = FontWeight.Medium,
        )
    }
}

@Composable
private fun ActivitySubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    var loading by remember(bot.id) { mutableStateOf(true) }
    var rows by remember(bot.id) { mutableStateOf<List<BotActivityRow>?>(null) }
    var reloadKey by remember { mutableStateOf(0) }

    LaunchedEffect(bot.id, reloadKey) {
        loading = true
        rows = session.fetchBotActivity(bot.id, limit = 100)?.rows
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    val list = rows
    if (list == null) {
        SubPageError(strings) { reloadKey++ }
        return
    }
    if (list.isEmpty()) {
        EmptyState(
            title = strings.activityLabel,
            description = lang.pick(en = "No activity recorded yet.", zh = "还没有活动记录。"),
        )
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        list.take(50).forEach { row ->
            val title = row.tool ?: row.name ?: row.title ?: "-"
            val detail = row.target ?: row.detail ?: row.outcome ?: row.status ?: ""
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = title,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    row.at?.let {
                        Text(
                            text = it.take(19).replace('T', ' '),
                            style = MaterialTheme.typography.labelSmall,
                            color = secondaryTint,
                        )
                    }
                }
                if (detail.isNotBlank()) {
                    Text(
                        text = detail,
                        style = MaterialTheme.typography.bodySmall,
                        color = secondaryTint,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun InspectorSubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    var loading by remember(bot.threadId) { mutableStateOf(true) }
    var events by remember(bot.threadId) { mutableStateOf<List<ThreadEventRow>?>(null) }
    var reloadKey by remember { mutableStateOf(0) }

    LaunchedEffect(bot.threadId, reloadKey) {
        loading = true
        events = session.fetchThreadEvents(bot.threadId, limit = 150)?.events
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    val list = events
    if (list == null) {
        SubPageError(strings) { reloadKey++ }
        return
    }
    if (list.isEmpty()) {
        EmptyState(
            title = strings.inspectorLabel,
            description = lang.pick(en = "No events in this thread yet.", zh = "这个对话还没有事件。"),
        )
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        list.takeLast(60).reversed().forEach { ev ->
            val name = ev.type ?: "event"
            val sub = listOfNotNull(ev.tool, ev.activity, ev.target, ev.detail).joinToString(" · ")
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    text = name,
                    style = MaterialTheme.typography.labelMedium,
                    fontFamily = FontFamily.Monospace,
                    fontWeight = FontWeight.SemiBold,
                )
                if (sub.isNotBlank()) {
                    Text(
                        text = sub,
                        style = MaterialTheme.typography.bodySmall,
                        color = secondaryTint,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun WhereWorksSubPage(
    bot: Bot,
    session: Session,
    lang: UiLanguage,
    onDone: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val options = listOf(
        null to lang.pick(en = "Let it choose (default)", zh = "让它自己选（默认）"),
        "maus" to lang.pick(en = "This computer", zh = "这台电脑"),
        "cloud" to lang.pick(en = "Cloud", zh = "云端"),
        "browser" to lang.pick(en = "Browser", zh = "浏览器"),
    )
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        options.forEach { (value, label) ->
            val selected = bot.computer == value
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(
                        if (selected) MaterialTheme.colorScheme.surfaceVariant
                        else MaterialTheme.colorScheme.surfaceContainerLow,
                    )
                    .clickable {
                        scope.launch {
                            session.patchBot(
                                bot.id,
                                buildJsonObject {
                                    put("computer", if (value == null) JsonNull else JsonPrimitive(value))
                                },
                            )
                            onDone()
                        }
                    }
                    .padding(horizontal = 14.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(label, style = MaterialTheme.typography.bodyMedium)
                if (selected) {
                    Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(18.dp))
                }
            }
        }
    }
}

@Composable
private fun SignedInSitesSubPage(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    var loading by remember(bot.id) { mutableStateOf(true) }
    var sites by remember(bot.id) { mutableStateOf<List<BrowserSiteItem>?>(null) }
    var reloadKey by remember { mutableStateOf(0) }

    LaunchedEffect(bot.id, reloadKey) {
        loading = true
        sites = session.fetchBrowserSites(bot.id)?.sites
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    val list = sites
    if (list == null) {
        SubPageError(strings) { reloadKey++ }
        return
    }
    if (list.isEmpty()) {
        EmptyState(
            title = strings.signedInSitesLabel,
            description = lang.pick(en = "No signed-in sites.", zh = "没有已登录的站点。"),
        )
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        list.forEach { site ->
            val label = site.name ?: site.domain ?: site.host ?: site.origin ?: "-"
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(MaterialTheme.colorScheme.surfaceContainerLow)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                if (site.signedIn == true) {
                    Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(16.dp), tint = AppColors.status.success)
                }
            }
        }
    }
}

@Composable
internal fun ProfileLibraryTab(
    bot: Bot,
    session: Session,
    strings: AppStrings,
    lang: UiLanguage,
) {
    var loading by remember(bot.id) { mutableStateOf(true) }
    var library by remember(bot.id) { mutableStateOf<BotLibraryResponse?>(null) }
    var loadFailed by remember(bot.id) { mutableStateOf(false) }
    var reloadKey by remember { mutableStateOf(0) }
    val connectionStatus by session.status.collectAsState()

    LaunchedEffect(bot.id, reloadKey) {
        loading = true
        loadFailed = false
        val errorBefore = session.actionError
        library = session.fetchBotLibrary(bot.id)
        // A missing library answers 404, swallowed by the fetch: null with no
        // fresh error is "nothing saved yet", not a failure.
        if (library == null) {
            val freshError = session.actionError?.takeIf { it != errorBefore }
            loadFailed = freshError != null || connectionStatus is Session.Status.Offline
        }
        loading = false
    }

    if (loading) {
        SubPageLoading(strings)
        return
    }
    val data = library
    if (data == null) {
        if (loadFailed) {
            SubPageError(strings) { reloadKey++ }
        } else {
            EmptyState(
                title = strings.libraryTab,
                description = lang.pick(en = "No pages, apps, or files yet.", zh = "还没有保存的页面、应用或文件。"),
            )
        }
        return
    }
    if (data.pages.isEmpty() && data.apps.isEmpty() && data.files.isEmpty()) {
        EmptyState(
            title = strings.libraryTab,
            description = lang.pick(en = "No pages, apps, or files yet.", zh = "还没有保存的页面、应用或文件。"),
        )
        return
    }

    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (data.pages.isNotEmpty()) {
            LibrarySection(strings.pagesLabel, data.pages)
        }
        if (data.apps.isNotEmpty()) {
            LibrarySection(strings.appsLabel, data.apps)
        }
        if (data.files.isNotEmpty()) {
            LibrarySection(strings.filesLabel, data.files)
        }
    }
}

@Composable
private fun LibrarySection(
    title: String,
    items: List<com.openmausbot.companion.core.BotLibraryItem>,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(
            text = title,
            style = MaterialTheme.typography.labelLarge,
            color = secondaryTint,
            modifier = Modifier.padding(horizontal = 4.dp),
        )
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(14.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerLow)
                .border(Dp.Hairline, AppColors.hairline, RoundedCornerShape(14.dp)),
        ) {
            items.take(20).forEachIndexed { index, item ->
                if (index > 0) HorizontalDivider(color = AppColors.hairline)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = item.title ?: item.name ?: item.path ?: item.url ?: "-",
                        style = MaterialTheme.typography.bodyMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    (item.url ?: item.path)?.let { sub ->
                        Text(
                            text = sub,
                            style = MaterialTheme.typography.bodySmall,
                            color = secondaryTint,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }
        }
    }
}
