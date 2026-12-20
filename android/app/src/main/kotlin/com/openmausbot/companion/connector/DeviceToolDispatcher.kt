package com.openmausbot.companion.connector

import android.content.Context
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ProcessLifecycleOwner
import com.openmausbot.companion.core.DeviceToolResult
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.PhoneJob
import com.openmausbot.companion.core.PhoneJobErrorCode
import com.openmausbot.companion.core.PhoneJobResult
import com.openmausbot.companion.permissions.CompanionPermissions
import com.openmausbot.companion.storage.ConnectorToolKind
import com.openmausbot.companion.storage.DeviceConnectorPreferences
import kotlinx.serialization.json.JsonObject

interface DeviceToolExecutor {
    suspend fun calendarList(args: JsonObject): JsonObject
    suspend fun phoneListEvents(args: JsonObject): JsonObject
    suspend fun contactsSearch(args: JsonObject): JsonObject
    suspend fun phoneSearchContacts(args: JsonObject): JsonObject
    suspend fun notificationsRecent(args: JsonObject): JsonObject
    suspend fun phoneDial(args: JsonObject): JsonObject
}

/**
 * Dispatches [Frame.DeviceToolRequest] frames and `/api/phones/self/jobs`
 * [PhoneJob] items to the corresponding Android tool provider after verifying
 * tool name, opt-in toggle state, and foreground BAL constraints.
 * Never logs arguments or personal data.
 */
class DeviceToolDispatcher(
    private val isToolEnabled: (ConnectorToolKind) -> Boolean,
    private val isAppInForeground: () -> Boolean,
    private val executor: DeviceToolExecutor,
) {
    constructor(
        context: Context,
        preferences: DeviceConnectorPreferences,
        permissions: CompanionPermissions,
    ) : this(
        isToolEnabled = preferences::isEnabled,
        isAppInForeground = {
            ProcessLifecycleOwner.get().lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)
        },
        executor = AndroidDeviceTools(context.applicationContext, permissions),
    )

    suspend fun dispatch(request: Frame.DeviceToolRequest): DeviceToolResult {
        val outcome = executeTool(request.tool, request.args)
        return if (outcome.ok) {
            DeviceToolResult(
                requestId = request.requestId,
                ok = true,
                result = outcome.result,
            )
        } else {
            DeviceToolResult(
                requestId = request.requestId,
                ok = false,
                error = outcome.error,
            )
        }
    }

    suspend fun dispatchPhoneJob(job: PhoneJob): PhoneJobResult =
        executeTool(job.tool, job.arguments)

    private suspend fun executeTool(tool: String, args: JsonObject): PhoneJobResult {
        val kind = ConnectorToolKind.fromToolName(tool)
            ?: return PhoneJobResult.failure(
                error = "Unknown tool: $tool",
                code = PhoneJobErrorCode.UNSUPPORTED,
            )

        if (!isToolEnabled(kind)) {
            return PhoneJobResult.failure(
                error = "Tool '$tool' is disabled in Android settings",
                code = PhoneJobErrorCode.DENIED,
            )
        }

        if (kind == ConnectorToolKind.PHONE_DIAL && !isAppInForeground()) {
            return PhoneJobResult.failure(
                error = "Cannot open dialer while app is in background",
                code = PhoneJobErrorCode.FOREGROUND_REQUIRED,
            )
        }

        return try {
            val result = when (tool) {
                PHONE_LIST_EVENTS -> executor.phoneListEvents(args)
                PHONE_SEARCH_CONTACTS -> executor.phoneSearchContacts(args)
                else -> when (kind) {
                    ConnectorToolKind.CALENDAR -> executor.calendarList(args)
                    ConnectorToolKind.CONTACTS -> executor.contactsSearch(args)
                    ConnectorToolKind.NOTIFICATIONS -> executor.notificationsRecent(args)
                    ConnectorToolKind.PHONE_DIAL -> executor.phoneDial(args)
                }
            }
            PhoneJobResult.success(result)
        } catch (_: SecurityException) {
            PhoneJobResult.failure(
                error = "Permission denied for $tool",
                code = PhoneJobErrorCode.DENIED,
            )
        } catch (e: IllegalArgumentException) {
            PhoneJobResult.failure(
                error = e.message ?: "Invalid arguments for $tool",
            )
        } catch (_: Throwable) {
            PhoneJobResult.failure(
                error = "Tool '$tool' failed",
            )
        }
    }

    companion object {
        private const val PHONE_LIST_EVENTS = "PHONE_LIST_EVENTS"
        private const val PHONE_SEARCH_CONTACTS = "PHONE_SEARCH_CONTACTS"
        val PHONE_JOB_TOOLS = listOf(PHONE_LIST_EVENTS, PHONE_SEARCH_CONTACTS)
    }
}
