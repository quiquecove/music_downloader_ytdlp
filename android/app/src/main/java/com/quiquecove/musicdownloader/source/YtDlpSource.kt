package com.quiquecove.musicdownloader.source

import java.io.File
import java.util.UUID

/** YouTube, SoundCloud, Bandcamp y los cientos de webs que entiende yt-dlp. */
class YtDlpSource(private val engine: YtDlpEngine) : DownloadSource {
    override fun handles(url: String) = url.startsWith("http://") || url.startsWith("https://")

    override suspend fun resolve(url: String): Resolved {
        val json = engine.run(UUID.randomUUID().toString(), url, listOf("--flat-playlist", "-J", "--no-warnings"))
        // La salida puede llevar algún aviso delante.
        return YtDlpParser.parse(url, json.substring(json.indexOf('{').coerceAtLeast(0)))
    }

    override suspend fun download(
        request: DownloadRequest,
        workDir: File,
        onProgress: (Progress) -> Unit,
    ): File {
        workDir.mkdirs()
        // Id nuevo en cada intento: el proceso anterior puede tardar en morir al parar y seguir.
        engine.run(UUID.randomUUID().toString(), request.track.url, YtDlpArgs.download(request, workDir.path)) { line ->
            YtDlpArgs.progress(line)?.let(onProgress)
        }
        return workDir.walkTopDown()
            .filter { it.isFile && it.extension.lowercase() in AUDIO }
            .maxByOrNull { it.length() }
            ?: throw SourceException("yt-dlp ha terminado, pero no ha dejado ninguna canción")
    }

    private companion object {
        val AUDIO = setOf("m4a", "mp3", "opus", "ogg", "flac", "wav", "aac", "mka")
    }
}
