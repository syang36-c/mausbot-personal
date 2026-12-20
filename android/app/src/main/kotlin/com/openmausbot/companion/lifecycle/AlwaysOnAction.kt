package com.openmausbot.companion.lifecycle

internal enum class AlwaysOnAction { START, STOP, NONE }

/** The service runs only for a restored pairing; the last unpair ends it and its notification. */
internal fun alwaysOnAction(enabled: Boolean, paired: Boolean, active: Boolean): AlwaysOnAction = when {
    !paired && active -> AlwaysOnAction.STOP
    paired && enabled && !active -> AlwaysOnAction.START
    else -> AlwaysOnAction.NONE
}
