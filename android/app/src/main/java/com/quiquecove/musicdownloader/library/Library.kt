package com.quiquecove.musicdownloader.library

import android.content.ContentUris
import android.content.Context
import android.database.ContentObserver
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import com.quiquecove.musicdownloader.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onStart
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class Song(
    val uri: Uri,
    val title: String,
    val artist: String?,
    val album: String?,
    /** Carpeta dentro de la de la app (la playlist), o la última carpeta si es música de fuera. */
    val folder: String?,
    val track: Int,
    /** En milisegundos. */
    val duration: Long,
    val added: Long,
)

/** Las canciones del móvil, según el índice de Android. Se refresca solo cuando algo cambia. */
@OptIn(FlowPreview::class)
class Library(private val context: Context, settings: Settings, scope: CoroutineScope) {
    private val changes = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Null mientras se lee por primera vez. */
    private val _songs = MutableStateFlow<List<Song>?>(null)
    val songs: StateFlow<List<Song>?> = _songs

    init {
        val observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
            override fun onChange(selfChange: Boolean) = refresh()
        }
        context.contentResolver.registerContentObserver(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, true, observer)
        scope.launch {
            combine(
                settings.data.map { it.allMusic }.distinctUntilChanged(),
                // Al bajar una playlist, Android avisa varias veces por canción.
                changes.debounce(300).onStart { emit(Unit) },
            ) { all, _ -> all }.collectLatest { all ->
                _songs.value = withContext(Dispatchers.IO) { query(all) }
            }
        }
    }

    /** También hace falta al conceder el permiso de leer la música: Android no avisa de eso. */
    fun refresh() {
        changes.tryEmit(Unit)
    }

    private fun query(all: Boolean): List<Song> {
        val columns = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.RELATIVE_PATH,
            MediaStore.Audio.Media.TRACK,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATE_ADDED,
        )
        val base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val (where, args) = if (all) {
            "${MediaStore.Audio.Media.IS_MUSIC} != 0" to null
        } else {
            "${MediaStore.Audio.Media.RELATIVE_PATH} LIKE ?" to arrayOf("${MusicStore.ROOT}%")
        }
        val songs = mutableListOf<Song>()
        context.contentResolver.query(base, columns, where, args, null)?.use { c ->
            while (c.moveToNext()) {
                val path = c.getString(4).orEmpty()
                songs += Song(
                    uri = ContentUris.withAppendedId(base, c.getLong(0)),
                    title = c.getString(1).orEmpty(),
                    artist = c.getString(2)?.takeIf { it != MediaStore.UNKNOWN_STRING },
                    album = c.getString(3)?.takeIf { it != MediaStore.UNKNOWN_STRING },
                    folder = (if (path.startsWith(MusicStore.ROOT)) path.removePrefix(MusicStore.ROOT) else path)
                        .trimEnd('/').substringAfterLast('/').ifEmpty { null },
                    // En los discos dobles viene como 2003: disco 2, pista 3.
                    track = c.getInt(5),
                    duration = c.getLong(6),
                    added = c.getLong(7),
                )
            }
        }
        return songs.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.title })
    }
}

/** Un disco o una carpeta de la biblioteca. */
data class SongGroup(val name: String, val subtitle: String?, val songs: List<Song>)

fun albums(songs: List<Song>): List<SongGroup> = songs
    // Sin la etiqueta de disco, Android pone el nombre de la carpeta: eso ya sale en «Carpetas».
    .filter { it.album != null && it.album != (it.folder ?: APP_FOLDER) }
    .groupBy { it.album!! }
    .map { (name, list) ->
        val artists = list.mapNotNull { it.artist }.distinct()
        SongGroup(name, if (artists.size == 1) artists.first() else "Varios artistas", list.sortedBy { it.track })
    }
    .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })

fun folders(songs: List<Song>): List<SongGroup> = songs
    .filter { it.folder != null }
    .groupBy { it.folder!! }
    .map { (name, list) -> SongGroup(name, null, list.sortedBy { it.track }) }
    .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name })

fun matches(song: Song, query: String): Boolean {
    val text = listOfNotNull(song.title, song.artist, song.album).joinToString(" ").plain()
    return query.plain().split(' ').all { it in text }
}

/** Sin mayúsculas ni tildes, para buscar. */
private fun String.plain() = java.text.Normalizer.normalize(this, java.text.Normalizer.Form.NFD)
    .replace(Regex("\\p{M}+"), "").lowercase().trim()

private const val APP_FOLDER = "Music Downloader"
