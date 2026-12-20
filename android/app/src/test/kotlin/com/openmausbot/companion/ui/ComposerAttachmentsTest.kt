package com.openmausbot.companion.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComposerAttachmentsTest {
    private val context = RuntimeEnvironment.getApplication()
    private val file = File(context.cacheDir, "photo.bin")

    private fun writePhoto() {
        file.outputStream().use {
            check(Bitmap.createBitmap(12, 8, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.PNG, 100, it))
        }
    }

    private fun read(limit: Int) = AttachmentImport.readPhoto(context.contentResolver, Uri.fromFile(file), 0, 1, limit)

    @Test
    fun photoBoundsAllowConversion() {
        writePhoto()
        val photo = read(4096)
        assertEquals("image/jpeg", photo.mime)
        assertEquals("Photo.jpg", photo.name)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(photo.data, 0, photo.data.size, bounds)
        assertEquals("image/jpeg", bounds.outMimeType)
        assertEquals(12, bounds.outWidth)
        assertEquals(8, bounds.outHeight)
    }

    @Test
    fun invalidPhotoStillFails() {
        file.writeText("invalid")
        assertEquals(AttachmentImportRules.unsupported("that photo"), assertFailsWith<AttachmentImportException> { read(4096) }.message)
        writePhoto()
        assertEquals(AttachmentImportRules.tooLarge("that photo", 1), assertFailsWith<AttachmentImportException> { read(1) }.message)
    }
}
