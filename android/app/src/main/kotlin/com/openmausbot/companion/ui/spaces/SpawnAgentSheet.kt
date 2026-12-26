package com.openmausbot.companion.ui.spaces

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.openmausbot.companion.core.ExternalAgentTemplate
import com.openmausbot.companion.core.Session
import com.openmausbot.companion.core.Spaces
import com.openmausbot.companion.core.UiLanguage
import com.openmausbot.companion.ui.LocalAppStrings
import com.openmausbot.companion.ui.ProviderBadge
import com.openmausbot.companion.ui.secondaryTint
import kotlinx.coroutines.launch

internal data class SpawnTargetOption(
    val id: String,
    val label: String,
    val machine: String,
    val cwd: String,
    val spaceId: String?,
    val agyProjectId: String? = null,
)

/** A plain terminal runs no agent, so there is nothing to hand an initial task to. */
internal fun spawnTakesTask(program: String, hasTemplate: Boolean): Boolean = program != "shell" || hasTemplate

private val PROGRAM_OPTIONS = listOf(
    "claude" to "Claude Code",
    "codex" to "Codex",
    "agy" to "Antigravity",
    "shell" to "Terminal",
)

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun SpawnAgentSheet(
    snapshot: SpacesSnapshot,
    repository: SpacesRepository?,
    session: Session,
    initialSpaceId: String? = null,
    initialCwd: String? = null,
    initialMachine: String? = null,
    onSpawned: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val lang = LocalAppStrings.current.lang
    val strings = LocalAppStrings.current
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    val targets = remember(snapshot.spaces, snapshot.agyProjects) {
        buildList {
            snapshot.spaces.forEach { sp ->
                add(
                    SpawnTargetOption(
                        id = "space:${sp.id}",
                        label = sp.name.ifBlank { sp.id },
                        machine = sp.machine.ifBlank { "win32" },
                        cwd = sp.cwd,
                        spaceId = sp.id,
                    ),
                )
            }
            snapshot.agyProjects.forEach { proj ->
                val projCwd = proj.cwd.orEmpty()
                if (projCwd.isNotBlank() && none { it.machine == "win32" && it.cwd.equals(projCwd, ignoreCase = true) }) {
                    add(
                        SpawnTargetOption(
                            id = "agy:${proj.id}",
                            label = proj.name.ifBlank { proj.id },
                            machine = "win32",
                            cwd = projCwd,
                            spaceId = null,
                            agyProjectId = proj.id,
                        ),
                    )
                }
            }
        }
    }

    val initialTargetId = remember(targets, initialSpaceId, initialMachine, initialCwd) {
        if (initialSpaceId == null) targets.firstOrNull()?.id
        else targets.firstOrNull { it.id == "space:$initialSpaceId" || it.id == "agy:$initialSpaceId" }?.id
            ?: targets.firstOrNull {
                it.machine == initialMachine && !initialCwd.isNullOrBlank() &&
                    it.cwd.equals(initialCwd, ignoreCase = it.machine == "win32")
            }?.id
    }

    var selectedTargetId by remember(initialTargetId) { mutableStateOf(initialTargetId) }
    var program by remember { mutableStateOf("claude") }
    var selectedTemplate by remember { mutableStateOf<ExternalAgentTemplate?>(null) }
    var task by remember { mutableStateOf("") }
    var launching by remember { mutableStateOf(false) }
    var confirmShellLaunch by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val selectedTarget = targets.firstOrNull { it.id == selectedTargetId }
    // Opened from one space's "+": the place is chosen already.
    val fixedTarget = if (initialSpaceId == null) null else
        selectedTarget?.label ?: initialCwd?.takeIf { it.isNotBlank() }?.let(Spaces::leafName)
    val validTemplates = remember(snapshot.templates) { snapshot.templates.filter { it.error.isNullOrBlank() } }

    fun launchSelected() {
        val effectiveCwd = selectedTarget?.cwd ?: initialCwd
        val effectiveSpace = selectedTarget?.spaceId
        val effectiveMachine = selectedTarget?.machine ?: initialMachine
        val effectiveSource = when {
            effectiveSpace != null -> "herdr"
            program == "agy" && effectiveMachine == "win32" -> "agy-desktop"
            else -> null
        }
        val projectId = selectedTarget?.agyProjectId.takeIf { effectiveSource == "agy-desktop" }
        val launchTask = task.trim().takeIf { it.isNotEmpty() && spawnTakesTask(program, selectedTemplate != null) }
        launching = true
        errorMessage = null
        scope.launch {
            val result = if (repository != null) {
                repository.spawn(
                    program = program,
                    space = effectiveSpace,
                    cwd = effectiveCwd,
                    machine = effectiveMachine,
                    task = launchTask,
                    template = selectedTemplate?.name,
                    source = effectiveSource,
                    projectId = projectId,
                )
            } else {
                session.withExternalAgents {
                    spawnExternalAgent(
                        program = program,
                        space = effectiveSpace,
                        cwd = effectiveCwd,
                        machine = effectiveMachine,
                        task = launchTask,
                        template = selectedTemplate?.name,
                        source = effectiveSource,
                        projectId = projectId,
                    )
                }
            }
            launching = false
            result.fold(
                onSuccess = { res ->
                    val agentId = res.agent?.id
                    if (agentId != null) {
                        onDismiss()
                        onSpawned(agentId)
                    } else {
                        errorMessage = lang.pick(
                            en = "Launched, waiting for session id. Refresh Spaces in a moment.",
                            zh = "已启动但暂未返回会话 ID，请稍后刷新空间列表。",
                        )
                    }
                },
                onFailure = { err ->
                    errorMessage = err.message?.takeIf { it.isNotBlank() }
                        ?: lang.pick(en = "Could not open the terminal", zh = "没能打开终端")
                },
            )
        }
    }

    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .imePadding()
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = if (fixedTarget == null) lang.pick(en = "New terminal", zh = "新开终端")
                else lang.pick(en = "New terminal in $fixedTarget", zh = "在 $fixedTarget 新开"),
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
            )

            if (fixedTarget == null) Text(
                text = lang.pick(en = "Workspace", zh = "选择空间"),
                style = MaterialTheme.typography.labelLarge,
                color = secondaryTint,
            )
            if (targets.isEmpty() && initialCwd.isNullOrBlank()) {
                Text(
                    text = lang.pick(
                        en = "No workspace spaces available yet. Connect a desktop space first.",
                        zh = "暂无可用工作空间，请先在电脑端打开或配置空间。",
                    ),
                    style = MaterialTheme.typography.bodySmall,
                    color = secondaryTint,
                )
            } else if (fixedTarget == null) {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().heightIn(max = 160.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(targets, key = { it.id }) { option ->
                        val active = option.id == selectedTargetId
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(
                                    if (active) MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.55f)
                                    else MaterialTheme.colorScheme.surfaceContainer,
                                )
                                .border(
                                    width = 1.dp,
                                    color = if (active) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outlineVariant,
                                    shape = RoundedCornerShape(12.dp),
                                )
                                .clickable(role = Role.RadioButton) { selectedTargetId = option.id }
                                .padding(horizontal = 12.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(option.label, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                if (option.cwd.isNotBlank()) {
                                    Text(
                                        text = Spaces.shortenHomePath(option.cwd),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = secondaryTint,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                            }
                            Box(
                                modifier = Modifier
                                    .size(16.dp)
                                    .clip(CircleShape)
                                    .background(
                                        if (active) MaterialTheme.colorScheme.primary
                                        else MaterialTheme.colorScheme.outlineVariant,
                                    ),
                            )
                        }
                    }
                }
            }

            Text(
                text = lang.pick(en = "Agent program", zh = "选择工具"),
                style = MaterialTheme.typography.labelLarge,
                color = secondaryTint,
            )
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                PROGRAM_OPTIONS.forEach { (id, label) ->
                    FilterChip(
                        selected = program == id && selectedTemplate == null,
                        onClick = {
                            program = id
                            selectedTemplate = null
                        },
                        leadingIcon = { ProviderBadge(id, size = 16.dp) },
                        label = {
                            val display = if (id == "shell") lang.pick(en = "Terminal", zh = "终端") else label
                            Text(display)
                        },
                    )
                }
            }

            if (validTemplates.isNotEmpty()) {
                Text(
                    text = lang.pick(en = "Templates", zh = "快捷模板"),
                    style = MaterialTheme.typography.labelLarge,
                    color = secondaryTint,
                )
                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    validTemplates.forEach { tpl ->
                        val active = selectedTemplate?.name == tpl.name
                        FilterChip(
                            selected = active,
                            onClick = {
                                if (active) {
                                    selectedTemplate = null
                                } else {
                                    selectedTemplate = tpl
                                    if (tpl.command.isNotBlank()) program = tpl.command
                                }
                            },
                            label = { Text(tpl.name) },
                        )
                    }
                }
            }

            if (spawnTakesTask(program, selectedTemplate != null)) OutlinedTextField(
                value = task,
                onValueChange = { task = it },
                minLines = 2,
                maxLines = 4,
                label = { Text(lang.pick(en = "What should it do? (optional)", zh = "要它做什么（可不填）")) },
                placeholder = {
                    Text(
                        lang.pick(
                            en = "e.g., Inspect failing unit tests",
                            zh = "例如：排查测试失败原因",
                        ),
                    )
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            errorMessage?.let { err ->
                Surface(
                    color = MaterialTheme.colorScheme.errorContainer,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = err,
                        color = MaterialTheme.colorScheme.onErrorContainer,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                TextButton(onClick = onDismiss, enabled = !launching) {
                    Text(strings.cancel)
                }
                val canLaunch = !launching && (selectedTarget != null || !initialCwd.isNullOrBlank())
                Button(
                    enabled = canLaunch,
                    onClick = {
                        if (program == "shell") {
                            confirmShellLaunch = true
                        } else {
                            launchSelected()
                        }
                    },
                ) {
                    if (launching) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
                    } else {
                        Text(lang.pick(en = "Launch", zh = "启动"))
                    }
                }
            }
        }
    }

    if (confirmShellLaunch) {
        AlertDialog(
            onDismissRequest = { confirmShellLaunch = false },
            title = { Text(lang.pick(en = "Launch Terminal?", zh = "确定启动电脑终端？")) },
            text = {
                Text(
                    lang.pick(
                        en = "A computer terminal session can run arbitrary shell commands on your computer.",
                        zh = "启动电脑终端可执行任意命令行指令，请确认是否继续？",
                    ),
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        confirmShellLaunch = false
                        launchSelected()
                    },
                ) {
                    Text(lang.pick(en = "Launch", zh = "确认启动"))
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmShellLaunch = false }) {
                    Text(strings.cancel)
                }
            },
        )
    }
}
