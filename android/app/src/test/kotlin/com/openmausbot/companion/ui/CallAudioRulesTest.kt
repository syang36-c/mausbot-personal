package com.openmausbot.companion.ui

import android.media.AudioDeviceInfo
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * Audio route decisions for an active call. Kept pure so an unchanged route
 * never calls setCommunicationDevice again and re-enters the change listener.
 */
class CallAudioRulesTest {
    private val speaker = AudioDeviceInfo.TYPE_BUILTIN_SPEAKER
    private val earpiece = AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
    private val ble = AudioDeviceInfo.TYPE_BLE_HEADSET
    private val sco = AudioDeviceInfo.TYPE_BLUETOOTH_SCO
    private val usb = AudioDeviceInfo.TYPE_USB_HEADSET
    private val wired = AudioDeviceInfo.TYPE_WIRED_HEADSET

    @Test
    fun `speaker route is left alone when it is already the current device`() {
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = listOf(speaker, earpiece),
                currentType = speaker,
                useSpeaker = true,
            ),
        )
    }

    @Test
    fun `speaker route switches to the built-in speaker from another device`() {
        assertEquals(
            CallAudioRoute.SetDevice(speaker),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, speaker),
                currentType = earpiece,
                useSpeaker = true,
            ),
        )
        assertEquals(
            CallAudioRoute.SetDevice(speaker),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, speaker),
                currentType = null,
                useSpeaker = true,
            ),
        )
    }

    @Test
    fun `earpiece route prefers bluetooth then usb then wired then earpiece`() {
        assertEquals(
            CallAudioRoute.SetDevice(ble),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, wired, usb, sco, ble),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.SetDevice(sco),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, wired, usb, sco),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.SetDevice(usb),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, wired, usb),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.SetDevice(wired),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, wired),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.SetDevice(earpiece),
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, speaker),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
    }

    @Test
    fun `earpiece route is left alone when the preferred device is already current`() {
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece, wired, speaker),
                currentType = wired,
                useSpeaker = false,
            ),
        )
    }

    @Test
    fun `earpiece route clears an existing route when no preferred device is available`() {
        assertEquals(
            CallAudioRoute.ClearDevice,
            CallAudioRules.routeAction(
                availableTypes = listOf(speaker),
                currentType = speaker,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = listOf(speaker),
                currentType = null,
                useSpeaker = false,
            ),
        )
    }

    @Test
    fun `speaker route without a speaker leaves the current route unchanged`() {
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = listOf(earpiece),
                currentType = earpiece,
                useSpeaker = true,
            ),
        )
    }

    @Test
    fun `an empty device list never invents a route to set`() {
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = emptyList(),
                currentType = null,
                useSpeaker = false,
            ),
        )
        assertEquals(
            CallAudioRoute.None,
            CallAudioRules.routeAction(
                availableTypes = emptyList(),
                currentType = null,
                useSpeaker = true,
            ),
        )
        // A route with nothing preferred still clears a device that is held,
        // because the call should fall back to the platform's own default.
        assertEquals(
            CallAudioRoute.ClearDevice,
            CallAudioRules.routeAction(
                availableTypes = emptyList(),
                currentType = earpiece,
                useSpeaker = false,
            ),
        )
    }
}
