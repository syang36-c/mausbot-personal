package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Instance
import com.openmausbot.companion.core.ModelSelection
import com.openmausbot.companion.core.UiLanguage

/** One row of the model picker. */
data class ModelChoice(val id: String, val label: String)

/** One provider and its matching model choices for the picker. */
data class FilteredInstanceModels(val instance: Instance, val models: List<ModelChoice>)

/**
 * The Model section of bot settings, as rules — the decision half of the
 * section `ios/App/AgentProfileView.swift` added in #699.
 *
 * The phone sees the catalog and the bot's current selection; provider
 * accounts and keys stay on the computer. What this decides is which rows the
 * pickers offer, what a provider change resets, and when "Apply model" is
 * allowed to send anything.
 */
object ModelRules {
    fun noneAvailable(lang: UiLanguage): String =
        lang.pick(en = "No model providers are available", zh = "没有可用的模型提供方")

    const val DEFAULT_EFFORT_LABEL: String = "Default"

    /**
     * The providers the picker offers: the available ones, with the bot's
     * current provider in front when it has gone unavailable, so the picker can
     * still show what the bot is set to.
     */
    fun instanceChoices(instances: List<Instance>, saved: ModelSelection): List<Instance> {
        val available = instances.filter { it.snapshot.isAvailable }
        val current = instances.firstOrNull { it.instanceId == saved.instanceId }
        return if (current != null && !current.snapshot.isAvailable) listOf(current) + available else available
    }

    /** True when the selected provider is not in the catalog at all. */
    fun providerMissing(instances: List<Instance>, selectedInstanceId: String): Boolean =
        instances.none { it.instanceId == selectedInstanceId }

    /**
     * The models the picker offers for one provider: its default first, then
     * the listed options, then the current selection if the catalog does not
     * carry it — each id once.
     */
    fun modelChoices(instance: Instance?, selectedModelId: String): List<ModelChoice> {
        if (instance == null) {
            return if (selectedModelId.isEmpty()) emptyList() else listOf(ModelChoice(selectedModelId, selectedModelId))
        }
        val seen = mutableSetOf<String>()
        val out = mutableListOf<ModelChoice>()
        val default = instance.models.defaultModel
        if (default.isNotEmpty() && seen.add(default)) {
            val label = instance.models.options.firstOrNull { it.id == default }?.label ?: default
            out += ModelChoice(default, label)
        }
        for (option in instance.models.options) {
            if (seen.add(option.id)) out += ModelChoice(option.id, option.label)
        }
        if (selectedModelId.isNotEmpty() && seen.add(selectedModelId)) {
            out += ModelChoice(selectedModelId, selectedModelId)
        }
        return out
    }

    /** The reasoning levels `model` offers on a provider, blanks dropped, each once; the model's own list, even an empty one, wins over the provider's. */
    fun effortLevels(instance: Instance?, model: String?): List<String> =
        (instance?.models?.options?.firstOrNull { it.id == model }?.effortLevels ?: instance?.capabilities?.effortLevels ?: emptyList())
            .filter { it.isNotEmpty() }.distinct()

    /**
     * Whether "Apply model" may send: the catalog has loaded, the bot is idle,
     * the chosen provider is available and actually offers the chosen model and
     * effort, and the draft differs from what is saved.
     */
    fun canApply(
        loaded: Boolean,
        botBusy: Boolean?,
        instance: Instance?,
        draft: ModelSelection,
        saved: ModelSelection,
    ): Boolean {
        if (!loaded || botBusy == true || instance == null || !instance.snapshot.isAvailable) return false
        val modelOffered = draft.model == instance.models.defaultModel ||
            instance.models.options.any { it.id == draft.model }
        val effortOffered = draft.effort?.let { it in effortLevels(instance, draft.model) } ?: true
        return modelOffered && effortOffered && draft != saved
    }

    /**
     * What choosing a provider selects: back on the saved provider, the saved
     * model and its effort (if that provider still offers it); on any other,
     * the provider's default model and the engine-default effort.
     */
    fun defaultsFor(instance: Instance, saved: ModelSelection): ModelSelection =
        if (instance.instanceId == saved.instanceId) {
            ModelSelection(
                instanceId = instance.instanceId,
                model = saved.model,
                effort = saved.effort?.takeIf { it in effortLevels(instance, saved.model) },
            )
        } else {
            ModelSelection(instanceId = instance.instanceId, model = instance.models.defaultModel, effort = null)
        }

    /** The line under the pickers, or null when nothing stands in the way. */
    fun note(botBusy: Boolean?, instance: Instance?, lang: UiLanguage): String? = when {
        botBusy == true -> lang.pick(en = "Stop this bot before changing its model.", zh = "请先停止这个机器人，再更换模型。")
        instance?.snapshot?.isAvailable != true ->
            lang.pick(en = "Choose an available provider to change this bot's model.", zh = "请选择一个可用的提供方来更换这个机器人的模型。")
        else -> null
    }

    fun instanceLabel(instance: Instance, lang: UiLanguage): String {
        val name = instance.displayName?.trim()?.takeIf { it.isNotEmpty() } ?: instance.instanceId
        return if (instance.snapshot.isAvailable) name else lang.pick(en = "$name (Unavailable)", zh = "$name（不可用）")
    }

    /**
     * The trailing segment of a model id for the chat header's compact pill:
     * `deepseek/deepseek-v4.1` reads as `deepseek-v4.1`. A value without a slash
     * is already a short name and stays as it is; the picker keeps the full id.
     */
    fun shortModelLabel(model: String): String =
        if (model.contains('/')) model.substringAfterLast('/') else model

    fun effortLabel(effort: String): String = when (effort.lowercase()) {
        "xhigh" -> "X-High"
        else -> effort.replaceFirstChar { it.uppercase() }
    }

    /**
     * Filters available providers and their models by [query] (trimmed, case-insensitive).
     * When [query] is blank, returns all providers from [instanceChoices] with all their models.
     * When [query] matches a provider's id or display name, keeps all of that provider's models;
     * otherwise keeps only models whose id or label matches [query], dropping providers with no matches.
     */
    fun filterInstanceModels(
        instances: List<Instance>,
        saved: ModelSelection,
        query: String,
    ): List<FilteredInstanceModels> {
        val q = query.trim()
        val choices = instanceChoices(instances, saved)
        return choices.mapNotNull { inst ->
            val selectedForInst = if (inst.instanceId == saved.instanceId) saved.model else ""
            val allModels = modelChoices(inst, selectedForInst)
            if (q.isEmpty()) {
                FilteredInstanceModels(inst, allModels)
            } else {
                val providerMatches = inst.instanceId.contains(q, ignoreCase = true) ||
                    (inst.displayName?.contains(q, ignoreCase = true) == true)
                val matched = if (providerMatches) {
                    allModels
                } else {
                    allModels.filter {
                        it.id.contains(q, ignoreCase = true) || it.label.contains(q, ignoreCase = true)
                    }
                }
                if (matched.isEmpty()) null else FilteredInstanceModels(inst, matched)
            }
        }
    }
}
