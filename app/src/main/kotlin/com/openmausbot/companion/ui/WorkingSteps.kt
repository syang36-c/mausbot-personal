package com.openmausbot.companion.ui

import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.ThreadRuntimeStatus
import com.openmausbot.companion.core.ToolActivity
import com.openmausbot.companion.core.ToolStep
import com.openmausbot.companion.core.UiLanguage

enum class WorkingStepState { RUNNING, DONE, FAILED }

data class WorkingStep(
    val id: String,
    val label: String,
    val state: WorkingStepState,
    val detail: String? = null,
)

data class WorkingDetails(
    val steps: List<WorkingStep>,
    val tailLines: List<String>,
)

object WorkingSteps {
    fun build(
        rawTranscript: List<Message>,
        runtimeStatus: ThreadRuntimeStatus?,
        maxSteps: Int = 4,
        lang: UiLanguage,
    ): WorkingDetails {
        val lastUserIndex = rawTranscript.indexOfLast { msg ->
            msg.role == Message.Role.USER && msg.kind == Message.Kind.TEXT && msg.steered != true
        }
        val currentTurn = if (lastUserIndex >= 0) {
            rawTranscript.subList(lastUserIndex + 1, rawTranscript.size)
        } else {
            rawTranscript
        }

        val steps = mutableListOf<WorkingStep>()
        val knownItemIds = mutableSetOf<String>()

        currentTurn.forEach { msg ->
            val tool = msg.tool
            if (msg.kind == Message.Kind.ACTIVITY && msg.comm == null && tool != null && tool.rescue != true) {
                val itemId = tool.itemId?.trim()?.takeIf { it.isNotEmpty() }
                if (itemId != null) knownItemIds += itemId
                steps += mapToolActivity(msg.id, tool, lang)
            }
        }

        if (runtimeStatus != null) {
            val liveItemId = runtimeStatus.itemId?.trim()?.takeIf { it.isNotEmpty() }
            val hasLiveContent = !runtimeStatus.activity.isNullOrBlank() ||
                !runtimeStatus.tool.isNullOrBlank() ||
                !runtimeStatus.target.isNullOrBlank() ||
                !runtimeStatus.file.isNullOrBlank()
            val shouldAppendLive = when {
                liveItemId != null -> liveItemId !in knownItemIds && hasLiveContent
                else -> hasLiveContent && steps.none { it.state == WorkingStepState.RUNNING }
            }
            if (shouldAppendLive) {
                val label = formatStepLabel(
                    activity = runtimeStatus.activity,
                    toolName = runtimeStatus.tool,
                    file = runtimeStatus.file,
                    target = runtimeStatus.target,
                    fallbackLabel = null,
                    lang = lang,
                )
                val detail = pickDetail(
                    detail = runtimeStatus.detail,
                    target = runtimeStatus.target,
                    file = runtimeStatus.file,
                    label = label,
                )
                steps += WorkingStep(
                    id = liveItemId ?: "live",
                    label = label,
                    state = WorkingStepState.RUNNING,
                    detail = detail,
                )
            }
        }

        val cappedSteps = if (maxSteps > 0) steps.takeLast(maxSteps) else emptyList()
        val tailLines = runtimeStatus?.tailLines.orEmpty()
            .map { it.trimEnd() }
            .filter { it.isNotBlank() }

        return WorkingDetails(
            steps = cappedSteps,
            tailLines = tailLines,
        )
    }

    private fun mapToolActivity(messageId: String, tool: ToolActivity, lang: UiLanguage): WorkingStep {
        val state = when (tool.ok) {
            true -> WorkingStepState.DONE
            false -> WorkingStepState.FAILED
            null -> WorkingStepState.RUNNING
        }
        val step: ToolStep? = tool.step
        val label = formatStepLabel(
            activity = step?.activity,
            toolName = tool.name,
            file = step?.file,
            target = step?.target,
            fallbackLabel = tool.label,
            lang = lang,
        )
        val detail = pickDetail(
            detail = step?.detail,
            target = step?.target,
            file = step?.file,
            label = label,
        )
        val id = tool.itemId?.trim()?.takeIf { it.isNotEmpty() } ?: messageId
        return WorkingStep(
            id = id,
            label = label,
            state = state,
            detail = detail,
        )
    }

    private fun formatStepLabel(
        activity: String?,
        toolName: String?,
        file: String?,
        target: String?,
        fallbackLabel: String?,
        lang: UiLanguage,
    ): String {
        val cleanFallback = fallbackLabel?.trim()?.takeIf { it.isNotEmpty() }
        val cleanFile = file?.trim()?.takeIf { it.isNotEmpty() }?.let(::shortFileName)
        val cleanTarget = target?.trim()?.takeIf { it.isNotEmpty() }
        val cleanActivity = activity?.trim().orEmpty()
        val cleanTool = toolName?.trim().orEmpty()

        // Prefer localized activity-based labels when a structured activity is known.
        val combined = "$cleanActivity $cleanTool".trim().lowercase()
        if (cleanActivity.isNotEmpty() || cleanFallback == null) {
            if (cleanTool.lowercase().startsWith("mcp__")) {
                val parts = cleanTool.split("__").filter { it.isNotBlank() }
                val server = parts.getOrNull(1)
                val ignored = setOf("ogb", "agents", "omb", "openmausbot", "computer", "browser", "harness")
                if (server != null && server.lowercase() !in ignored) {
                    return lang.pick(en = "Working in $server", ja = "${server} で作業", zh = "正在 ${server} 中处理")
                }
            }

            when {
                "reply" in combined || "typing" in combined ->
                    return lang.pick(en = "Writing reply", ja = "返信を作成", zh = "正在撰写回复")
                "thinking" in combined ->
                    return lang.pick(en = "Thinking", ja = "考え中", zh = "思考中")
                "readfile" in combined || "read_file" in combined || cleanActivity.equals("read", ignoreCase = true) ->
                    return if (cleanFile != null) {
                        lang.pick(en = "Reading $cleanFile", ja = "$cleanFile を確認", zh = "正在读取 ${cleanFile}")
                    } else {
                        lang.pick(en = "Reading file", ja = "ファイルを確認", zh = "正在读取文件")
                    }
                "writefile" in combined || "write_file" in combined || cleanActivity.equals("write", ignoreCase = true) ->
                    return if (cleanFile != null) {
                        lang.pick(en = "Writing $cleanFile", ja = "$cleanFile を作成", zh = "正在写入 ${cleanFile}")
                    } else {
                        lang.pick(en = "Writing file", ja = "ファイルを作成", zh = "正在写入文件")
                    }
                "editfile" in combined || "edit_file" in combined || "patch" in combined ||
                    cleanActivity.equals("edit", ignoreCase = true) ->
                    return if (cleanFile != null) {
                        lang.pick(en = "Editing $cleanFile", ja = "$cleanFile を編集", zh = "正在编辑 ${cleanFile}")
                    } else {
                        lang.pick(en = "Editing file", ja = "ファイルを編集", zh = "正在编辑文件")
                    }
                "runcommand" in combined || "run_command" in combined || "bash" in combined ||
                    "shell" in combined || "command" in combined || "exec" in combined ->
                    return lang.pick(en = "Running command", ja = "コマンドを実行", zh = "正在执行命令")
                "searchweb" in combined || "web_search" in combined || "search_web" in combined ->
                    return lang.pick(en = "Searching the web", ja = "Web を検索", zh = "正在搜索网页")
                "readpage" in combined || "openpage" in combined || "fetch" in combined ->
                    return lang.pick(en = "Reading page", ja = "ページを確認", zh = "正在阅读网页")
                "grep" in combined || "glob" in combined || "searching" in combined || "search" in combined ->
                    return lang.pick(en = "Searching files", ja = "ファイルを検索", zh = "正在搜索文件")
                "screen" in combined || "computer" in combined || "click" in combined ->
                    return lang.pick(en = "Using computer", ja = "画面を操作", zh = "正在操作电脑")
                "handoff" in combined || "team" in combined ->
                    return lang.pick(en = "Checking in with team", ja = "チームと連絡", zh = "正在和团队沟通")
                "summar" in combined || "compact" in combined ->
                    return lang.pick(en = "Summarizing conversation", ja = "会話を要約", zh = "正在总结对话")
            }
        }

        if (cleanFallback != null) return cleanFallback
        if (cleanTool.isNotEmpty()) return cleanTool
        if (cleanFile != null) return cleanFile
        if (cleanTarget != null) return cleanTarget
        if (cleanActivity.isNotEmpty()) return cleanActivity
        return lang.pick(en = "Working", ja = "作業中", zh = "工作中")
    }

    private fun pickDetail(
        detail: String?,
        target: String?,
        file: String?,
        label: String,
    ): String? {
        val cleanDetail = detail?.trim()?.takeIf { it.isNotEmpty() }
        if (cleanDetail != null && cleanDetail != label) return cleanDetail

        val cleanTarget = target?.trim()?.takeIf { it.isNotEmpty() }
        if (cleanTarget != null && !label.contains(cleanTarget)) return cleanTarget

        val cleanFile = file?.trim()?.takeIf { it.isNotEmpty() }?.let(::shortFileName)
        if (cleanFile != null && !label.contains(cleanFile)) return cleanFile

        return null
    }

    private fun shortFileName(path: String): String {
        val trimmed = path.trim().trimEnd('/', '\\')
        val idx = maxOf(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
        return if (idx >= 0 && idx + 1 < trimmed.length) trimmed.substring(idx + 1) else trimmed
    }
}
