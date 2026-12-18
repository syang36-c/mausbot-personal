package com.openmausbot.companion.ui

/**
 * Which Return presses send the draft.
 *
 * By default, only a hardware Return without Shift sends (the phone's own
 * keyboard inserts a newline, like Messages, and the arrow button on the chat
 * bar is the one send). When [shiftEnterOnly] is enabled, Return inserts a
 * newline and Shift+Return sends instead. Kept outside Compose so the rule is
 * testable without a key event.
 */
object ComposerReturn {
    fun sends(
        isReturnKey: Boolean,
        keyDown: Boolean,
        shift: Boolean,
        fromSoftwareKeyboard: Boolean,
        shiftEnterOnly: Boolean = false,
    ): Boolean {
        if (!isReturnKey || !keyDown) return false
        return if (shiftEnterOnly) shift else !shift && !fromSoftwareKeyboard
    }

    fun insertsNewline(
        isReturnKey: Boolean,
        keyDown: Boolean,
        shift: Boolean,
        shiftEnterOnly: Boolean = false,
    ): Boolean = isReturnKey && keyDown && shift && !shiftEnterOnly

    fun insertNewline(text: String, selectionStart: Int, selectionEnd: Int): Pair<String, Int> {
        val start = minOf(selectionStart, selectionEnd).coerceIn(0, text.length)
        val end = maxOf(selectionStart, selectionEnd).coerceIn(0, text.length)
        val updated = text.substring(0, start) + "\n" + text.substring(end)
        return updated to (start + 1)
    }
}
