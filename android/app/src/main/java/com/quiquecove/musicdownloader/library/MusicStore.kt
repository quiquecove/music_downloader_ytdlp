package com.quiquecove.musicdownloader.library

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import java.io.File
import java.io.IOException

/** Guarda las canciones en `Music/Music Downloader`, donde las ve cualquier reproductor. */
class MusicStore(private val context: Context) {
    fun save(song: File, folder: String?): Uri {
        val resolver = context.contentResolver
        val collection = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, song.name)
            put(MediaStore.MediaColumns.RELATIVE_PATH, if (folder == null) ROOT else "$ROOT$folder/")
            put(MediaStore.MediaColumns.MIME_TYPE, mime(song.extension.lowercase()))
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(collection, values) ?: throw IOException("MediaStore no ha creado el archivo")
        try {
            val out = resolver.openOutputStream(uri) ?: throw IOException("MediaStore no deja escribir")
            out.use { o -> song.inputStream().use { it.copyTo(o) } }
            // Al dejar de estar pendiente, Android lee las etiquetas y la muestra en los reproductores.
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) {
            resolver.delete(uri, null, null)
            throw e
        }
        return uri
    }

    private fun mime(extension: String) = when (extension) {
        "m4a" -> "audio/mp4"
        "opus", "ogg" -> "audio/ogg"
        else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: "audio/mpeg"
    }

    companion object {
        val ROOT = "${Environment.DIRECTORY_MUSIC}/Music Downloader/"
    }
}
