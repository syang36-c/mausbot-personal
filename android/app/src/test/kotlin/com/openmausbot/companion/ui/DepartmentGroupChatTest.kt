package com.openmausbot.companion.ui

import com.openmausbot.companion.core.GroupResponder
import com.openmausbot.companion.core.Room
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Department group chats stay off Home. Everyone, unsectioned rooms, and DMs do not. */
class DepartmentGroupChatTest {
    @Test
    fun aSectionedGroupThatIsNotEveryoneOrADmIsADepartmentChat() {
        assertTrue(room(name = "Launch", section = "Research").isDepartmentGroupChat())
    }

    @Test
    fun everyoneRoomsAreNotDepartmentChats() {
        assertFalse(room(name = "Everyone", section = "Research", defaultKind = "team").isDepartmentGroupChat())
        assertFalse(room(name = "所有人", section = "Ops", defaultKind = "team").isDepartmentGroupChat())
    }

    @Test
    fun theTeamRoomIsKnownByItsKindNotByItsName() {
        assertTrue(room(name = "所有人", defaultKind = "team").isEveryoneRoom())
        assertTrue(room(name = "Anything", defaultKind = "team").isEveryoneRoom())
        // A personal group that merely carries the name stays an ordinary, deletable group.
        assertFalse(room(name = "Everyone").isEveryoneRoom())
    }

    @Test
    fun aBlankSectionIsNotADepartmentChat() {
        assertFalse(room(name = "General", section = null).isDepartmentGroupChat())
        assertFalse(room(name = "General", section = "").isDepartmentGroupChat())
        assertFalse(room(name = "General", section = "  ").isDepartmentGroupChat())
    }

    @Test
    fun aDirectMessageIsNotADepartmentChat() {
        assertFalse(room(name = "Scout", section = "Research", dm = true).isDepartmentGroupChat())
        assertFalse(room(name = "Scout", section = null, dm = true, defaultKind = "department").isDepartmentGroupChat())
    }

    @Test
    fun defaultKindDepartmentWinsWithoutASectionAndOlderServersFallBack() {
        // PC 0.1.206 states the room's kind outright.
        assertTrue(room(name = "Launch", section = null, defaultKind = "department").isDepartmentGroupChat())
        assertTrue(room(name = "Launch", section = "Research", defaultKind = "department").isDepartmentGroupChat())
        // An older computer omits it, so the section rule still decides.
        assertTrue(room(name = "Launch", section = "Research", defaultKind = null).isDepartmentGroupChat())
        // A future, unknown kind still falls back to what this build knows.
        assertTrue(room(name = "Launch", section = "Research", defaultKind = "future-kind").isDepartmentGroupChat())
        assertFalse(room(name = "Launch", section = null, defaultKind = "future-kind").isDepartmentGroupChat())
    }

    @Test
    fun aSectionlessDepartmentChatIsNotFiledAwayFromHome() {
        // It has no heading to appear under, so it must stay on Home rather
        // than vanish from both places at once.
        assertFalse(
            room(name = "Launch", section = null, defaultKind = "department").belongsToDepartmentSection(),
        )
        assertFalse(room(name = "Launch", section = "  ", defaultKind = "department").belongsToDepartmentSection())
        // A real section (or the legacy section rule) files it away.
        assertTrue(
            room(name = "Launch", section = "Research", defaultKind = "department").belongsToDepartmentSection(),
        )
        assertTrue(room(name = "Launch", section = "Research", defaultKind = null).belongsToDepartmentSection())
        // Everyone and DMs are never department rows.
        assertFalse(room(name = "Everyone", section = "Research", defaultKind = "team").belongsToDepartmentSection())
        assertFalse(room(name = "Scout", section = "Research", dm = true).belongsToDepartmentSection())
    }

    private fun room(
        id: String = "room",
        name: String = "Room",
        section: String? = null,
        dm: Boolean? = null,
        defaultKind: String? = null,
    ) = Room(
        id = id,
        threadId = "t",
        name = name,
        memberIds = emptyList(),
        defaultResponder = GroupResponder("auto"),
        bulletin = "",
        unread = false,
        createdAt = 0.0,
        dm = dm,
        section = section,
        defaultKind = defaultKind,
    )
}
