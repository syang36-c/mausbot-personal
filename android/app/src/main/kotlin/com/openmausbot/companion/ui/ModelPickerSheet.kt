package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.openmausbot.companion.core.Instance
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.UiLanguage

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ModelPickerModalSheet(
    botBusy: Boolean?,
    savedSelection: ModelSelection,
    instances: List<Instance>,
    modelsLoaded: Boolean,
    lang: UiLanguage,
    strings: AppStrings,
    onSelect: (nextSelection: ModelSelection, closeSheet: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = sheetState) {
        ModelPickerBody(
            botBusy = botBusy,
            savedSelection = savedSelection,
            instances = instances,
            modelsLoaded = modelsLoaded,
            lang = lang,
            strings = strings,
            onSelect = onSelect,
            onDismiss = onDismiss,
        )
    }
}

@Composable
fun ModelPickerBody(
    botBusy: Boolean?,
    savedSelection: ModelSelection,
    instances: List<Instance>,
    modelsLoaded: Boolean,
    lang: UiLanguage,
    strings: AppStrings,
    onSelect: (nextSelection: ModelSelection, closeSheet: Boolean) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var query by rememberSaveable { mutableStateOf("") }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .padding(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            ProviderBadge(
                provider = "${savedSelection.instanceId} ${savedSelection.model}",
                size = 20.dp,
            )
            Text(
                text = strings.modelLabel,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
        }

        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            singleLine = true,
            shape = RoundedCornerShape(12.dp),
            leadingIcon = {
                Icon(
                    imageVector = Icons.Filled.Search,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                )
            },
            placeholder = {
                Text(
                    text = lang.pick(en = "Search providers or models", ja = "プロバイダ・モデルを検索", zh = "搜索提供方或模型"),
                    style = MaterialTheme.typography.bodyMedium,
                )
            },
            trailingIcon = {
                if (query.isNotEmpty()) {
                    IconButton(onClick = { query = "" }) {
                        Icon(
                            imageVector = Icons.Filled.Close,
                            contentDescription = lang.pick(en = "Clear", ja = "クリア", zh = "清除"),
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
        )

        if (!modelsLoaded) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 20.dp),
                contentAlignment = Alignment.Center,
            ) {
                CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
            }
        } else {
            val currentInstance = instances.firstOrNull { it.instanceId == savedSelection.instanceId }
            val modelNote = ModelRules.note(botBusy, currentInstance)
            modelNote?.let {
                Text(
                    text = it,
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                )
            }

            val effortLevels = ModelRules.effortLevels(currentInstance)
            if (effortLevels.isNotEmpty()) {
                val effortOptions = buildList<Pair<String?, String>> {
                    effortLevels.forEach { level ->
                        val label = when (lang) {
                            UiLanguage.EN -> ModelRules.effortLabel(level)
                            UiLanguage.JA, UiLanguage.ZH -> when (level) {
                                "low" -> "低"
                                "medium" -> "中"
                                "high" -> "高"
                                else -> ModelRules.effortLabel(level)
                            }
                        }
                        add(level to label)
                    }
                    add(null to lang.pick(en = ModelRules.DEFAULT_EFFORT_LABEL, ja = "デフォルト", zh = "默认"))
                }
                Text(
                    text = strings.reasoningLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = secondaryTint,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    effortOptions.forEach { (value, label) ->
                        val selected = savedSelection.effort?.takeIf { it.isNotEmpty() } == value
                        val nextSelection = savedSelection.copy(effort = value)
                        val canSend = ModelRules.canApply(
                            loaded = modelsLoaded,
                            botBusy = botBusy,
                            instance = currentInstance,
                            draft = nextSelection,
                            saved = savedSelection,
                        )
                        val enabled = canSend || selected
                        Box(
                            modifier = Modifier
                                .alpha(if (enabled) 1f else 0.45f)
                                .clip(CircleShape)
                                .background(
                                    if (selected) MaterialTheme.colorScheme.primaryContainer
                                    else MaterialTheme.colorScheme.surfaceVariant,
                                )
                                .clickable(enabled = enabled) {
                                    if (!canSend) return@clickable
                                    onSelect(nextSelection, false)
                                }
                                .padding(horizontal = 14.dp, vertical = 7.dp),
                        ) {
                            Text(
                                text = label,
                                style = MaterialTheme.typography.labelLarge,
                                color = if (selected) MaterialTheme.colorScheme.onPrimaryContainer
                                else MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }

            val baseChoices = ModelRules.instanceChoices(instances, savedSelection)
            if (baseChoices.isEmpty()) {
                Text(
                    text = ModelRules.NONE_AVAILABLE,
                    style = MaterialTheme.typography.bodyMedium,
                    color = secondaryTint,
                )
            } else {
                val filtered = ModelRules.filterInstanceModels(instances, savedSelection, query)
                if (filtered.isEmpty()) {
                    Text(
                        text = lang.pick(en = "No matching models", ja = "該当するモデルがありません", zh = "没有匹配的模型"),
                        style = MaterialTheme.typography.bodyMedium,
                        color = secondaryTint,
                        modifier = Modifier.padding(vertical = 12.dp),
                    )
                } else {
                    filtered.forEach { (inst, models) ->
                        Text(
                            text = ModelRules.instanceLabel(inst),
                            style = MaterialTheme.typography.labelMedium,
                            color = secondaryTint,
                            modifier = Modifier.padding(top = 4.dp),
                        )
                        models.forEach { choice ->
                            val isSelected = savedSelection.instanceId == inst.instanceId &&
                                savedSelection.model == choice.id
                            // A provider change drops the saved effort (the `defaultsFor` rule);
                            // staying on the provider keeps it only while the provider still offers it.
                            val nextEffort = if (inst.instanceId == savedSelection.instanceId) {
                                savedSelection.effort?.takeIf { it in ModelRules.effortLevels(inst) }
                            } else {
                                null
                            }
                            val nextSelection = ModelSelection(inst.instanceId, choice.id, nextEffort)
                            val canSend = ModelRules.canApply(
                                loaded = modelsLoaded,
                                botBusy = botBusy,
                                instance = inst,
                                draft = nextSelection,
                                saved = savedSelection,
                            )
                            val rowEnabled = canSend || isSelected
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .alpha(if (rowEnabled) 1f else 0.45f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(
                                        if (isSelected) MaterialTheme.colorScheme.surfaceVariant
                                        else Color.Transparent,
                                    )
                                    .clickable(enabled = rowEnabled) {
                                        if (!canSend) {
                                            onDismiss()
                                            return@clickable
                                        }
                                        onSelect(nextSelection, true)
                                    }
                                    .padding(horizontal = 12.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                ProviderBadge(provider = "${inst.instanceId} ${choice.id}", size = 18.dp)
                                Text(
                                    text = choice.label.ifBlank { choice.id },
                                    style = MaterialTheme.typography.bodyMedium,
                                    modifier = Modifier.weight(1f),
                                )
                                if (isSelected) {
                                    Icon(
                                        imageVector = Icons.Filled.Check,
                                        contentDescription = null,
                                        modifier = Modifier.size(18.dp),
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
