package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

@Serializable
data class FsEntry(
    val name: String,
    val path: String,
    val isDir: Boolean = false,
    val hidden: Boolean = false,
    val size: Long? = null,
    val gitStatus: String? = null,
    val ignored: Boolean = false,
)

@Serializable
data class FsTreeResponse(
    val cwd: String = "",
    val path: String = "",
    val entries: List<FsEntry> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class FsFileResponse(
    val path: String = "",
    val relativePath: String? = null,
    val absolutePath: String? = null,
    val mimeType: String? = null,
    val content: String = "",
    val readOnly: Boolean = false,
    val size: Long = 0L,
    val binary: Boolean = false,
    val truncated: Boolean = false,
)

@Serializable
data class GitChange(
    val path: String,
    val originalPath: String? = null,
    /** merge | index | workingTree */
    val group: String = "workingTree",
    val status: String = "",
)

@Serializable
data class GitChangesResponse(
    val isRepo: Boolean = false,
    val root: String? = null,
    val branch: String? = null,
    val detached: Boolean = false,
    val linkedWorktree: Boolean = false,
    val ahead: Int? = null,
    val behind: Int? = null,
    val changes: List<GitChange> = emptyList(),
    val truncated: Boolean = false,
)

@Serializable
data class GitDiffResponse(
    val path: String = "",
    val diff: String = "",
    val additions: Int = 0,
    val deletions: Int = 0,
    val binary: Boolean = false,
    val truncated: Boolean = false,
)
