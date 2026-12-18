package com.openmausbot.companion.ui

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ComposerReturnTest {
    @Test
    fun hardwareReturnSends() {
        assertTrue(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = false, fromSoftwareKeyboard = false))
    }

    @Test
    fun hardwareShiftReturnBreaksTheLine() {
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = true, fromSoftwareKeyboard = false))
    }

    @Test
    fun softwareKeyboardReturnBreaksTheLine() {
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = false, fromSoftwareKeyboard = true))
    }

    @Test
    fun keyUpAndOtherKeysAreLeftAlone() {
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = false, shift = false, fromSoftwareKeyboard = false))
        assertFalse(ComposerReturn.sends(isReturnKey = false, keyDown = true, shift = false, fromSoftwareKeyboard = false))
    }

    @Test
    fun shiftEnterOnlyModeRequiresShiftAndIgnoresBareEnter() {
        assertTrue(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = true, fromSoftwareKeyboard = false, shiftEnterOnly = true))
        assertTrue(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = true, fromSoftwareKeyboard = true, shiftEnterOnly = true))
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = false, fromSoftwareKeyboard = false, shiftEnterOnly = true))
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = true, shift = false, fromSoftwareKeyboard = true, shiftEnterOnly = true))
        assertFalse(ComposerReturn.sends(isReturnKey = true, keyDown = false, shift = true, fromSoftwareKeyboard = false, shiftEnterOnly = true))
        assertFalse(ComposerReturn.sends(isReturnKey = false, keyDown = true, shift = true, fromSoftwareKeyboard = false, shiftEnterOnly = true))
    }

    @Test
    fun shiftEnterInsertsNewlineWhenShiftEnterOnlyIsOff() {
        assertTrue(ComposerReturn.insertsNewline(isReturnKey = true, keyDown = true, shift = true, shiftEnterOnly = false))
        assertFalse(ComposerReturn.insertsNewline(isReturnKey = true, keyDown = true, shift = true, shiftEnterOnly = true))
        assertFalse(ComposerReturn.insertsNewline(isReturnKey = true, keyDown = true, shift = false, shiftEnterOnly = false))
        assertFalse(ComposerReturn.insertsNewline(isReturnKey = true, keyDown = false, shift = true, shiftEnterOnly = false))
        assertFalse(ComposerReturn.insertsNewline(isReturnKey = false, keyDown = true, shift = true, shiftEnterOnly = false))
    }

    @Test
    fun insertNewlineReplacesSelectionAndAdvancesCursor() {
        assertEquals("hello\nworld" to 6, ComposerReturn.insertNewline("helloworld", 5, 5))
        assertEquals("a\nc" to 2, ComposerReturn.insertNewline("abc", 1, 2))
        assertEquals("a\nc" to 2, ComposerReturn.insertNewline("abc", 2, 1))
        assertEquals("\n" to 1, ComposerReturn.insertNewline("", 0, 0))
    }
}
