package com.openmausbot.companion.core

import com.openmausbot.companion.core.e2e.b64u
import kotlin.test.Test
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runTest

@OptIn(ExperimentalCoroutinesApi::class)
class EncryptedPairingDialTest {
    private val key = "BJiFmi3bzpQUayMJErl6eqt24mUOvHEUR6uzutPTHfundIgyZxs3bSzUMydGOfgbWdwQshIyzzlMWqxMkNHnmd0"
    private val token = "omb_pair_" + "A".repeat(43)

    /** The computer never saw the request, so the scanned code is still good and the phone may try it again. */
    @Test
    fun `an encrypted pairing that cannot dial keeps its scanned code for another try`() = runTest {
        val descriptor = b64u("""{"v":1,"k":"$key"}""".toByteArray())
        val invite = assertNotNull(PairingInvite.parse("openmausbot://pair?address=127.0.0.1:1&token=$token&e2e=$descriptor"))
        val store = object : ConnectionStore {
            override suspend fun load(): Connection? = null
            override suspend fun save(connection: Connection) {}
            override suspend fun clear() {}
        }
        val tokens = object : TokenStore {
            override suspend fun save(connectionId: String, token: String) {}
            override suspend fun read(connectionId: String) = TokenStore.ReadResult.Missing
            override suspend fun remove(connectionId: String) {}
        }
        val session = Session(
            scope = backgroundScope,
            connectionStore = store,
            tokenStore = tokens,
            onboardingStore = InMemoryOnboardingStore(),
            deviceNameProvider = { "Pixel" },
        )
        session.awaitRestored()

        assertFailsWith<PairingRouteError> { session.pair(invite.connection, invite.credential) }
        assertFailsWith<PairingRouteError> { session.pair(invite.connection, invite.credential) }
    }
}
