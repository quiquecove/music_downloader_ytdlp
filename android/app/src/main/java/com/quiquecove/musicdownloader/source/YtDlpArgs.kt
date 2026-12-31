package com.quiquecove.musicdownloader.source

import org.json.JSONException
import org.json.JSONObject

/** Opciones de yt-dlp. Son las mismas que usa la app de escritorio (`src-tauri/src/download.rs`). */
object YtDlpArgs {
    private const val PROGRESS = "MDL_PROGRESS|"
    private const val POSTPROCESS = "MDL_POST|"
    private const val INFO = "MDL_INFO|"

    /** Marca que se antepone al título cuando ya hay artista, para que no se vuelva a partir. */
    private const val HAS_ARTIST = "MDL_HAS_ARTIST"

    /** Coletillas que se quitan del título: "(Official Music Video)", "[Lyrics]", "(Visualizer)"… */
    const val TITLE_NOISE =
        """(?i)\s*[\(\[](?:official\s+)?(?:music\s+)?(?:video|audio|visuali[sz]er|lyrics?|lyric\s+video|letra|videoclip|video\s+oficial|audio\s+oficial|clip\s+oficial|hd|hq|4k)(?:\s+remaster(?:ed)?)?(?:\s+oficial)?[\)\]]"""

    fun download(request: DownloadRequest, workDir: String): List<String> = buildList {
        addAll(listOf("--newline", "--progress", "--no-simulate", "--no-playlist", "--no-mtime"))
        addAll(listOf("-P", workDir, "-o", template(request), "--trim-filenames", "150"))
        add("--progress-template")
        add("download:$PROGRESS%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s")
        add("--progress-template")
        add("postprocess:$POSTPROCESS%(progress.postprocessor)s")

        addAll(listOf("--print", "before_dl:$INFO%(.{title,artist,uploader,thumbnail})j"))

        val (selector, format) = when (request.preset) {
            // Sin Opus ni Dolby, y si la web solo da Opus, a MP3.
            Preset.COMPATIBLE ->
                "bestaudio[acodec!*=?opus][acodec!^=?ec-3][acodec!^=?ac-3]/bestaudio/best" to "webm>mp3/opus>mp3/best"
            Preset.BEST -> "bestaudio/best" to "best"
            Preset.MP3 -> "bestaudio/best" to "mp3"
        }
        addAll(listOf("-f", selector, "-x", "--audio-format", format))
        if (request.preset != Preset.BEST) addAll(listOf("--audio-quality", "0"))

        add("--embed-metadata")
        // Canales automáticos de YouTube Music ("Artista - Topic") y de VEVO, y coletillas del título.
        addAll(listOf("--replace-in-metadata", "uploader,channel,artist,creator", """\s*(?:- Topic|VEVO)$""", ""))
        addAll(listOf("--replace-in-metadata", "title,track", TITLE_NOISE, ""))
        // "Artista - Canción" en el título, solo si la web no da el artista por separado.
        add("--parse-metadata")
        add("%(artist&$HAS_ARTIST|)s%(title)s:^(?!$HAS_ARTIST)(?P<artist>.+?) - (?P<title>.+)$")
        for (field in listOf("meta_comment", "meta_description", "meta_synopsis")) {
            addAll(listOf("--parse-metadata", ":(?P<$field>)"))
        }
        request.track.index?.let { addAll(listOf("--parse-metadata", "%(mdl_track|$it)s:%(track_number)s")) }

        // Portada cuadrada. En PNG porque yt-dlp no recorta una miniatura que ya está en su formato.
        addAll(listOf("--embed-thumbnail", "--convert-thumbnails", "png", "--postprocessor-args"))
        add("""ThumbnailsConvertor+FFmpeg_o:-vf "crop=min(iw\,ih):min(iw\,ih)"""")
    }

    private fun template(request: DownloadRequest): String {
        val artist = "%(artist,creator,uploader|Desconocido)s"
        val number = request.track.index?.let { "%02d - ".format(it) }
        return when {
            number == null -> "$artist - %(title)s.%(ext)s"
            request.album -> "$number%(title)s.%(ext)s"
            else -> "$number$artist - %(title)s.%(ext)s"
        }
    }

    /** Interpreta una línea de la salida de yt-dlp, si es de progreso. */
    fun progress(line: String): Progress? {
        val text = line.trim()
        if (text.startsWith(POSTPROCESS)) return Progress.Processing
        if (text.startsWith(INFO)) return info(text.removePrefix(INFO))
        if (!text.startsWith(PROGRESS)) return null
        val (done, total, estimate) = (text.removePrefix(PROGRESS).split('|').map { it.toDoubleOrNull() } + List(3) { null })
        val size = total ?: estimate
        val fraction = if (done != null && size != null && size > 0) (done / size).toFloat().coerceIn(0f, 1f) else null
        return Progress.Downloading(fraction)
    }

    private fun info(json: String): Progress? = try {
        val v = JSONObject(json)
        v.text("title")?.let { Progress.Info(it, v.text("artist") ?: v.text("uploader"), v.text("thumbnail")) }
    } catch (_: JSONException) {
        null
    }
}
