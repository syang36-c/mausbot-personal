package com.openmausbot.companion.lifecycle

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.w3c.dom.Element

/** The closed-app connection is a remote-messaging foreground service, not a connected device. */
class AlwaysOnServiceWiringTest {
    @Test
    fun alwaysOnServiceUsesRemoteMessagingAndLeavesTheCallServiceOnTheMicrophone() {
        val service = service(".lifecycle.AlwaysOnConnectionService")
        assertEquals("remoteMessaging", service.getAttributeNS(ANDROID, "foregroundServiceType"))
        assertEquals("false", service.getAttributeNS(ANDROID, "exported"))
        assertEquals("false", service.getAttributeNS(ANDROID, "stopWithTask"))

        val call = service(".lifecycle.CallForegroundService")
        assertEquals("microphone", call.getAttributeNS(ANDROID, "foregroundServiceType"))

        val manifest = manifestFile.readText()
        assertTrue(manifest.contains("android.permission.FOREGROUND_SERVICE_REMOTE_MESSAGING"))
        assertFalse(
            manifest.contains("FOREGROUND_SERVICE_CONNECTED_DEVICE"),
            "connectedDevice is the type Android stops after a few minutes",
        )

        val source = sourceFile("lifecycle/AlwaysOnConnectionService.kt").readText()
        assertTrue(source.contains("FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING"))
        assertFalse(source.contains("FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE"))
        assertTrue(source.contains("session.connect()"))
        assertTrue(source.contains("PRIORITY_LOW"))
        assertTrue(source.contains("setOngoing(true)"))

        val callSource = sourceFile("lifecycle/CallForegroundService.kt").readText()
        assertTrue(callSource.contains("FOREGROUND_SERVICE_TYPE_MICROPHONE"))
    }

    private val ANDROID = "http://schemas.android.com/apk/res/android"

    private val manifestFile: File by lazy { locate("src/main/AndroidManifest.xml") }

    private fun service(name: String): Element {
        val document = DocumentBuilderFactory.newInstance()
            .apply { isNamespaceAware = true }
            .newDocumentBuilder()
            .parse(manifestFile)
        val services = document.documentElement.getElementsByTagName("service")
        for (index in 0 until services.length) {
            val element = services.item(index) as Element
            if (element.getAttributeNS(ANDROID, "name") == name) return element
        }
        error("no <service android:name=\"$name\"> in the manifest")
    }

    private fun sourceFile(name: String): File = locate("src/main/kotlin/com/openmausbot/companion/$name")

    private fun locate(relative: String): File {
        var directory: File? = File(".").absoluteFile
        while (directory != null) {
            for (prefix in listOf("", "app/")) {
                val file = File(directory, prefix + relative)
                if (file.isFile) return file
            }
            directory = directory.parentFile
        }
        error("could not find $relative from ${File(".").absolutePath}")
    }
}
