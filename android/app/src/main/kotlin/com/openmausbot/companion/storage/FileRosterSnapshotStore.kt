package com.openmausbot.companion.storage

import android.content.Context
import com.openmausbot.companion.core.RosterSnapshotStore
import java.io.File
import java.io.IOException

/** `filesDir/roster/<id>.json`, written to a temp file first so a kill mid-write leaves the old snapshot. */
class FileRosterSnapshotStore(context: Context) : RosterSnapshotStore {
    private val dir = File(context.filesDir, "roster")

    private fun file(id: String) = File(dir, "$id.json")

    override fun read(id: String): String? = runCatching { file(id).readText() }.getOrNull()

    /** The snapshot is a disposable cache: a failed write (full disk) keeps the old one instead of crashing the app. */
    override fun write(id: String, json: String) {
        val temp = File(dir, "$id.json.tmp")
        try {
            dir.mkdirs()
            temp.writeText(json)
            if (!temp.renameTo(file(id))) temp.delete()
        } catch (_: IOException) {
            temp.delete()
        }
    }

    override fun remove(id: String) {
        file(id).delete()
    }
}
