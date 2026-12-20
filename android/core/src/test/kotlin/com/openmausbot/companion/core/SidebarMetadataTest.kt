package com.openmausbot.companion.core

import kotlinx.serialization.SerializationException
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Issue #48 Phase 3: the desktop's section order and department meta, taken
 * from PC 0.1.206's own contract. Everything here is decoded with the same
 * [CompanionJson] the stream uses, so an older computer's silence stays a
 * default rather than a decode failure.
 */
class SidebarMetadataTest {

    @Test
    fun `department meta keeps only accents and the rule floor`() {
        val meta = CompanionJson.decodeFromString<DepartmentMeta>(
            """
            {
              "colors": {"Research": "green", "Ops": "red", "Empty": ""},
              "ruleFloor": "gpt-5",
              "members": [{"email": "someone@example.com", "name": "Someone"}],
              "updatedAt": 1700000000
            }
            """.trimIndent(),
        )

        assertEquals(mapOf("Research" to "green", "Ops" to "red", "Empty" to ""), meta.colors)
        assertEquals("gpt-5", meta.ruleFloor)
        // The extra member list is deliberately not part of the model: encoding
        // it back must not carry personal fields the phone never needs.
        val encoded = CompanionJson.encodeToString(meta)
        assertTrue("\"members\"" !in encoded)
        assertTrue("someone@example.com" !in encoded)
    }

    @Test
    fun `a pinned bot stays in its department when the view has no pinned tiles`() {
        val solo = Bot(
            "solo", "t1", "Solo", "", "", true, "blue", false,
            ModelSelection("default", "default"), 1.0, section = "Research", pinned = true,
        )
        val state = CompanionState(bots = listOf(solo))

        assertEquals(emptyList(), state.sidebarSections)
        assertEquals(listOf("solo"), state.sidebarSections(includePinned = true).single().bots.map { it.id })
    }

    @Test
    fun `an older computer's missing meta fields decode to defaults`() {
        val meta = CompanionJson.decodeFromString<DepartmentMeta>("{}")
        assertEquals(emptyMap(), meta.colors)
        assertNull(meta.ruleFloor)
    }

    @Test
    fun `a departmentMeta frame decodes and re-encodes`() {
        val stream = CompanionJson.decodeFromString<StreamFrame>(
            """
            {"kind":"departmentMeta","seq":7,
             "departmentMeta":{"colors":{"Research":"cyan"},"ruleFloor":"floor-1"}}
            """.trimIndent(),
        )
        val frame = assertIs<Frame.DepartmentMeta>(stream.frame)
        assertEquals(mapOf("Research" to "cyan"), frame.departmentMeta.colors)
        assertEquals("floor-1", frame.departmentMeta.ruleFloor)
        assertEquals(7, stream.seq)

        val roundTripped = CompanionJson.decodeFromString<StreamFrame>(
            CompanionJson.encodeToString(stream),
        )
        assertEquals(frame, roundTripped.frame)
        assertEquals(stream.seq, roundTripped.seq)
    }

    @Test
    fun `a sections frame drops malformed entries one by one and keeps order`() {
        val stream = CompanionJson.decodeFromString<StreamFrame>(
            """
            {"kind":"sections","sections":["Research",2,null,"Ops"," ","Research"]}
            """.trimIndent(),
        )
        val frame = assertIs<Frame.Sections>(stream.frame)
        assertEquals(listOf("Research", "Ops"), frame.sections)

        val roundTripped = CompanionJson.decodeFromString<StreamFrame>(
            CompanionJson.encodeToString(stream),
        )
        assertEquals(frame, roundTripped.frame)
    }

    @Test
    fun `a frame with a non-array sections value fails that frame alone`() {
        assertFailsWith<SerializationException> {
            CompanionJson.decodeFromString<StreamFrame>(
                """{"kind":"sections","sections":"Research"}""",
            )
        }
        // The stream drops and counts that one frame; the next clean frame is
        // still read, which is what proves the failure stayed local.
        val clean = CompanionJson.decodeFromString<StreamFrame>(
            """{"kind":"sections","sections":[]}""",
        )
        assertEquals(Frame.Sections(emptyList()), clean.frame)
    }

    @Test
    fun `a missing, null, or non-object departmentMeta frame stays decodable`() {
        assertEquals(
            Frame.DepartmentMeta(DepartmentMeta()),
            CompanionJson.decodeFromString<StreamFrame>("""{"kind":"departmentMeta"}""").frame,
        )
        assertEquals(
            Frame.DepartmentMeta(DepartmentMeta()),
            CompanionJson.decodeFromString<StreamFrame>(
                """{"kind":"departmentMeta","departmentMeta":null}""",
            ).frame,
        )
        assertEquals(
            Frame.DepartmentMeta(DepartmentMeta()),
            CompanionJson.decodeFromString<StreamFrame>(
                """{"kind":"departmentMeta","departmentMeta":"oops"}""",
            ).frame,
        )
    }

    @Test
    fun `a malformed colour entry drops alone and ruleFloor must be a string`() {
        val frame = CompanionJson.decodeFromString<StreamFrame>(
            """
            {"kind":"departmentMeta","departmentMeta":{
              "colors":{"Research":"green","Ops":null,"Bad":7,"Also":"blue"},
              "ruleFloor":42
            }}
            """.trimIndent(),
        )
        val meta = assertIs<Frame.DepartmentMeta>(frame.frame).departmentMeta
        assertEquals(mapOf("Research" to "green", "Also" to "blue"), meta.colors)
        assertNull(meta.ruleFloor)
    }

    @Test
    fun `a room decodes defaultKind and stays readable without it`() {
        val withKind = CompanionJson.decodeFromString<Room>(
            """
            {"id":"g1","threadId":"t1","name":"Launch","defaultKind":"department","section":"Research"}
            """.trimIndent(),
        )
        assertEquals("department", withKind.defaultKind)

        val legacy = CompanionJson.decodeFromString<Room>(
            """{"id":"g1","threadId":"t1","name":"Launch","section":"Research"}""",
        )
        assertNull(legacy.defaultKind)
    }

    @Test
    fun `the desktop order leads, unlisted sections keep fleet order at the end`() {
        assertEquals(
            listOf("Ops", "Research", "Sales", "Support"),
            SidebarOrder.order(
                names = listOf("Research", "Sales", "Ops", "Support"),
                preferred = listOf("Ops", "Research"),
            ),
        )
    }

    @Test
    fun `an empty or useless order leaves the fleet order untouched`() {
        val fleet = listOf("Research", "Ops")
        assertEquals(fleet, SidebarOrder.order(fleet, emptyList()))
        assertEquals(fleet, SidebarOrder.order(fleet, listOf("  ", "")))
        // Duplicates and blanks in the order are not a second ranking.
        assertEquals(
            listOf("Ops", "Research"),
            SidebarOrder.order(fleet, listOf("Ops", " ", "Ops", "Research")),
        )
    }

    @Test
    fun `state frames update the order and meta, and sidebarSections follows them`() {
        val state = CompanionState(
            bots = listOf(
                Bot(id = "b1", threadId = "t1", name = "One", section = "Research"),
                Bot(id = "b2", threadId = "t2", name = "Two", section = "Ops"),
            ),
        )
        assertEquals(listOf("Research", "Ops"), state.sidebarSections.map { it.name })

        val ordered = state
            .apply(Frame.Sections(listOf("Ops", "Research")))
            .apply(Frame.DepartmentMeta(DepartmentMeta(colors = mapOf("Ops" to "red"))))

        assertEquals(listOf("Ops", "Research"), ordered.sections)
        assertEquals(listOf("Ops", "Research"), ordered.sidebarSections.map { it.name })
        assertEquals(mapOf("Ops" to "red"), ordered.departmentMeta.colors)
    }

    @Test
    fun `new frame kinds are accepted by the safe diagnostics whitelist`() {
        assertEquals("departmentMeta", SseDiagnostics.safeKindFrom("""{"kind":"departmentMeta"}"""))
        assertEquals("sections", SseDiagnostics.safeKindFrom("""{"kind":"sections"}"""))
    }
}
