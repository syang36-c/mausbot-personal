package com.openmausbot.companion.core.e2e

import com.openmausbot.companion.core.E2ePin
import com.openmausbot.companion.core.PairingInvite
import com.openmausbot.companion.core.e2eRoutes
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class E2ePairingInviteTest {
    private val key = "BJiFmi3bzpQUayMJErl6eqt24mUOvHEUR6uzutPTHfundIgyZxs3bSzUMydGOfgbWdwQshIyzzlMWqxMkNHnmd0"
    private val token = "omb_pair_" + "A".repeat(43)
    private val endpoints = b64u(
        """[{"url":"https://phone.example.net:8813","kind":"hosted","priority":0},{"url":"http://192.168.1.20:8810","kind":"lan","priority":200}]""".toByteArray(),
    )

    private fun link(e2e: String) = "openmausbot://pair?address=192.168.1.20:8810&token=$token&endpoints=$endpoints&e2e=$e2e"

    @Test
    fun aValidDescriptorPinsTheKeyAndEveryRouteBecomesAnEncryptedRoute() {
        val descriptor = b64u("""{"v":1,"k":"$key"}""".toByteArray())
        val invite = PairingInvite.parse(link(descriptor))!!
        assertEquals(E2ePin(key), invite.connection.e2e)
        assertEquals(
            listOf("https://phone.example.net:8813/v1/e2e", "http://192.168.1.20:8810/v1/e2e"),
            invite.connection.e2eRoutes.map { it.toString() },
        )
    }

    @Test
    fun aMalformedOrNewerDescriptorRejectsTheWholeInvite() {
        assertNull(PairingInvite.parse(link(b64u("""{"v":1,"k":"nope"}""".toByteArray()))))
        assertNull(PairingInvite.parse(link(b64u("""{"v":2,"k":"$key"}""".toByteArray()))))
    }

    @Test
    fun aLinkWithoutDescriptorStaysUnpinned() {
        val plain = "openmausbot://pair?address=192.168.1.20:8810&token=$token"
        assertNull(PairingInvite.parse(plain)!!.connection.e2e)
    }

    @Test
    fun anInviteWhoseOnlyRouteIsTheRelayPlaceholderIsRelayOnly() {
        val descriptor = b64u("""{"v":1,"k":"$key"}""".toByteArray())
        val relayOnly = PairingInvite.parse("openmausbot://pair?address=relay-only.invalid%3A443&token=$token&e2e=$descriptor")!!
        assertEquals(true, relayOnly.relayOnly)
        assertEquals(false, PairingInvite.parse(link(descriptor))!!.relayOnly)
    }
}
