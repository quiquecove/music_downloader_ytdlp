package com.quiquecove.musicdownloader.source

import java.io.File

/** Una canción que se puede descargar. */
data class Track(
    val url: String,
    val title: String,
    val artist: String? = null,
    val album: String? = null,
    val thumbnail: String? = null,
    /** En segundos. */
    val duration: Int? = null,
    /** Posición en la playlist, empezando en 1. */
    val index: Int? = null,
)

sealed interface Resolved {
    data class Single(val track: Track) : Resolved
    data class Playlist(val title: String, val tracks: List<Track>, val album: Boolean) : Resolved
}

enum class Preset(val label: String, val description: String) {
    COMPATIBLE("Original · AAC", "Sin recodificar y en un formato que se oye en cualquier sitio"),
    BEST("Original · la mejor", "Sin recodificar; en YouTube suele ser Opus (.opus)"),
    MP3("MP3", "Convertido a la máxima calidad, para reproductores antiguos"),
}

data class DownloadRequest(
    val track: Track,
    val preset: Preset,
    /** La playlist es un disco: los archivos se nombran sin el artista. */
    val album: Boolean,
)

sealed interface Progress {
    /** De 0 a 1, o null si no se sabe el tamaño. */
    data class Downloading(val fraction: Float?) : Progress
    data object Processing : Progress

    /** Lo que se sabe de la canción al abrirla. Algunas webs no lo dicen en la lista de la playlist. */
    data class Info(val title: String, val artist: String?, val thumbnail: String?) : Progress
}

/** Error con un mensaje que se le puede enseñar al usuario. */
class SourceException(message: String, cause: Throwable? = null) : Exception(message, cause)

/**
 * Un sitio del que se puede bajar música. Para añadir otro basta con implementar esto y ponerlo en
 * la lista de [Sources]: la cola, la biblioteca y las pantallas no saben de dónde sale cada canción.
 */
interface DownloadSource {
    fun handles(url: String): Boolean

    /** Averigua si el enlace es una canción o una playlist, sin descargar nada. */
    suspend fun resolve(url: String): Resolved

    /** Deja el audio terminado, con etiquetas y portada, en [workDir]. Al cancelar la corrutina, para. */
    suspend fun download(request: DownloadRequest, workDir: File, onProgress: (Progress) -> Unit): File
}

/** Las fuentes por orden de preferencia: gana la primera que entienda el enlace. */
class Sources(private val list: List<DownloadSource>) {
    fun forUrl(url: String): DownloadSource =
        list.firstOrNull { it.handles(url) } ?: throw SourceException("Este enlace no se puede descargar")
}
