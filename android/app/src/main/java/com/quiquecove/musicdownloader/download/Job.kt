package com.quiquecove.musicdownloader.download

import com.quiquecove.musicdownloader.source.Preset
import com.quiquecove.musicdownloader.source.Track
import com.quiquecove.musicdownloader.source.text
import org.json.JSONArray
import org.json.JSONObject

enum class Status { QUEUED, RUNNING, DONE, FAILED }

data class Job(
    val id: String,
    val track: Track,
    val preset: Preset,
    /** Carpeta de la playlist dentro de la de la app, o null si va suelta. */
    val folder: String? = null,
    val album: Boolean = false,
    val status: Status = Status.QUEUED,
    /** De 0 a 1; null si no se sabe. */
    val progress: Float? = null,
    /** Ya ha bajado y se está convirtiendo o etiquetando. */
    val processing: Boolean = false,
    val error: String? = null,
    /** Dónde ha quedado la canción, cuando ha terminado. */
    val uri: String? = null,
) {
    val pending get() = status == Status.QUEUED || status == Status.RUNNING
}

/** Lo que se guarda en disco: la cola y qué enlaces ya se han descargado (con su canción). */
data class SavedQueue(val jobs: List<Job> = emptyList(), val downloaded: Map<String, String> = emptyMap()) {
    fun toJson(): String = JSONObject()
        .put("jobs", JSONArray(jobs.map(::jobJson)))
        .put("downloaded", JSONObject(downloaded))
        .toString()

    companion object {
        fun fromJson(json: String): SavedQueue {
            val root = JSONObject(json)
            val jobs = root.getJSONArray("jobs")
            val downloaded = root.getJSONObject("downloaded")
            return SavedQueue(
                (0 until jobs.length()).map { job(jobs.getJSONObject(it)) },
                downloaded.keys().asSequence().associateWith { downloaded.getString(it) },
            )
        }

        private fun jobJson(job: Job) = JSONObject()
            .put("id", job.id)
            .put("url", job.track.url)
            .put("title", job.track.title)
            .put("artist", job.track.artist)
            .put("trackAlbum", job.track.album)
            .put("thumbnail", job.track.thumbnail)
            .put("duration", job.track.duration)
            .put("index", job.track.index)
            .put("preset", job.preset.name)
            .put("folder", job.folder)
            .put("album", job.album)
            .put("status", job.status.name)
            .put("error", job.error)
            .put("uri", job.uri)

        private fun job(o: JSONObject) = Job(
            id = o.getString("id"),
            track = Track(
                url = o.getString("url"),
                title = o.getString("title"),
                artist = o.text("artist"),
                album = o.text("trackAlbum"),
                thumbnail = o.text("thumbnail"),
                duration = o.optInt("duration").takeIf { it > 0 },
                index = o.optInt("index").takeIf { it > 0 },
            ),
            preset = Preset.entries.firstOrNull { it.name == o.optString("preset") } ?: Preset.COMPATIBLE,
            folder = o.text("folder"),
            album = o.optBoolean("album"),
            // Lo que estaba a medias al cerrarse la app se retoma.
            status = Status.valueOf(o.getString("status")).let { if (it == Status.RUNNING) Status.QUEUED else it },
            error = o.text("error"),
            uri = o.text("uri"),
        )
    }
}

/** Quita los caracteres que no valen en nombres de carpeta. */
fun sanitizeFolder(name: String): String =
    name.map { if (it in "/\\:*?\"<>|" || it.isISOControl()) '_' else it }.joinToString("")
        .trim().trimEnd('.').trim().trimStart('.').take(100).ifEmpty { "Playlist" }
