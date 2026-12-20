package com.openmausbot.companion.ui

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.openmausbot.companion.core.Bot
import com.openmausbot.companion.core.Room
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class MentionRulesTest {
    private fun bot(id: String, name: String, hidden: Boolean? = null) = Bot(
        id = id,
        threadId = "t-$id",
        name = name,
        hidden = hidden,
    )

    private fun room(
        id: String = "room-1",
        name: String = "Launch",
        memberIds: List<String> = emptyList(),
        defaultKind: String? = null,
    ) = Room(
        id = id,
        threadId = "rt-1",
        name = name,
        memberIds = memberIds,
        defaultKind = defaultKind,
    )

    @Test
    fun activeQueryDetectsAtStartAndAfterWhitespace() {
        assertEquals(MentionQuery(0, 1, ""), MentionRules.activeQuery("@", 1))
        assertEquals(MentionQuery(0, 3, "sc"), MentionRules.activeQuery("@sc", 3))
        assertEquals(MentionQuery(6, 9, "sc"), MentionRules.activeQuery("hello @sc", 9))
        assertEquals(MentionQuery(6, 9, "sc"), MentionRules.activeQuery("hello @sc world", 9))
        assertEquals(MentionQuery(6, 7, ""), MentionRules.activeQuery("hello @\n", 7))
    }

    @Test
    fun activeQueryIgnoresEmailLikeAndWhitespaceAfterAt() {
        assertNull(MentionRules.activeQuery("a@b", 3))
        assertNull(MentionRules.activeQuery("user@example.com", 16))
        assertNull(MentionRules.activeQuery("@ sc", 4))
        assertNull(MentionRules.activeQuery("hello world", 11))
        assertNull(MentionRules.activeQuery("@sc", 0))
        assertNull(MentionRules.activeQuery("@sc", 99))
    }

    @Test
    fun mentionableBotsRespectsMemberIdsAndEveryoneFallback() {
        val scout = bot("scout", "Scout")
        val atlas = bot("atlas", "Atlas")
        val ghost = bot("ghost", "Ghost", hidden = true)
        val allBots = listOf(scout, atlas, ghost)

        assertEquals(
            listOf(atlas, scout),
            MentionRules.mentionableBots(room(memberIds = listOf("atlas", "scout", "missing")), allBots),
        )
        assertEquals(
            emptyList(),
            MentionRules.mentionableBots(room(memberIds = emptyList()), allBots),
        )
        assertEquals(
            listOf(scout, atlas),
            MentionRules.mentionableBots(room(name = "Everyone", memberIds = emptyList(), defaultKind = "team"), allBots),
        )
        assertEquals(
            listOf(scout),
            MentionRules.mentionableBots(room(name = "Everyone", memberIds = listOf("scout"), defaultKind = "team"), allBots),
        )
    }

    @Test
    fun filterBotsMatchesCaseInsensitivePrefixFirstThenSubstring() {
        val scout = bot("b1", "Scout")
        val ascot = bot("b2", "Ascot")
        val atlas = bot("sc-ops", "Atlas")
        val candidates = listOf(ascot, atlas, scout)

        assertEquals(candidates, MentionRules.filterBots(candidates, ""))
        assertEquals(listOf(atlas, scout, ascot), MentionRules.filterBots(candidates, "SC"))
    }

    @Test
    fun insertMentionReplacesQueryAndPlacesCursorAfterSpace() {
        val startValue = TextFieldValue("@sc", selection = TextRange(3))
        val startQuery = MentionRules.activeQuery(startValue.text, startValue.selection.start)!!
        val startResult = MentionRules.insertMention(startValue, startQuery, "Scout")
        assertEquals("@Scout ", startResult.text)
        assertEquals(TextRange(7), startResult.selection)

        val midValue = TextFieldValue("hi @sc please check", selection = TextRange(6))
        val midQuery = MentionRules.activeQuery(midValue.text, midValue.selection.start)!!
        val midResult = MentionRules.insertMention(midValue, midQuery, "Scout")
        assertEquals("hi @Scout  please check", midResult.text)
        assertEquals(TextRange(10), midResult.selection)
    }
}
