package com.quiquecove.musicdownloader.source

import org.json.JSONException
import org.json.JSONObject

/** Lee la salida de `yt-dlp --flat-playlist -J`. */
object YtDlpParser {
    fun parse(originalUrl: String, json: String): Resolved {
        val info = try {
            JSONObject(json)
        } catch (e: JSONException) {
            throw SourceException("yt-dlp ha dado una respuesta que no se entiende", e)
        }
        if (info.optString("_type") != "playlist") {
            return Resolved.Single(track(info, info.text("webpage_url") ?: originalUrl, null))
        }

        val entries = info.optJSONArray("entries")
        val tracks = (0 until (entries?.length() ?: 0))
            .mapNotNull { entries?.optJSONObject(it) }
            .mapNotNull { e -> (e.text("url") ?: e.text("webpage_url"))?.let { e to it } }
            .mapIndexed { i, (e, url) ->
                track(e, url, e.optInt("playlist_index").takeIf { it > 0 } ?: (i + 1))
            }
        if (tracks.isEmpty()) throw SourceException("La playlist está vacía o es privada")

        val title = info.text("title") ?: "Playlist"
        // YouTube Music titula las listas de los discos "Album - Nombre" y su id empieza por OLAK5uy.
        val album = info.text("id")?.startsWith("OLAK5uy") == true
        return Resolved.Playlist(if (album) title.removePrefix("Album - ") else title, tracks, album)
    }

    private fun track(v: JSONObject, url: String, index: Int?) = Track(
        url = url,
        title = v.text("title") ?: titleFromUrl(url),
        artist = listOf("artist", "creator", "channel", "uploader").firstNotNullOfOrNull { v.text(it) }
            ?.removeSuffix(" - Topic"),
        album = v.text("album"),
        thumbnail = v.text("thumbnail") ?: thumbnail(v),
        duration = v.optDouble("duration").takeIf { !it.isNaN() && it > 0 }?.toInt(),
        index = index,
    )

    /** Hasta que se descargue y se sepa el de verdad: ".../world-on-fire-1" es "world on fire 1". */
    private fun titleFromUrl(url: String) = url.substringBefore('?').trimEnd('/').substringAfterLast('/')
        .replace('-', ' ').replace('_', ' ').ifBlank { url }

    /** La miniatura más grande. En las playlists solo viene la lista. */
    private fun thumbnail(v: JSONObject): String? {
        val list = v.optJSONArray("thumbnails") ?: return null
        return (0 until list.length())
            .mapNotNull { list.optJSONObject(it) }
            .maxByOrNull { it.optInt("width") }
            ?.text("url")
    }

    /** El motivo del fallo, sin el "ERROR: [youtube] id:" que pone yt-dlp delante. */
    fun errorMessage(stderr: String): String {
        val raw = stderr.lines().lastOrNull { it.startsWith("ERROR:") }?.removePrefix("ERROR:")?.trim()
            ?: stderr.lines().lastOrNull { it.isNotBlank() }?.trim()
            ?: return "yt-dlp ha fallado sin decir por qué"
        val text = raw.replace(Regex("""^\[[^\]]+]\s*(?:[\w-]+:\s*)?"""), "")
        val known = listOf(
            "Sign in to confirm you" to "YouTube pide iniciar sesión para comprobar que no eres un robot. Prueba más tarde o con otra red",
            "Failed to extract any player response" to "YouTube ha rechazado la petición. Prueba con otra red o actualiza yt-dlp en Ajustes",
            "DRM protected" to "Está protegida con DRM y no se puede descargar",
            "Private video" to "El vídeo es privado",
            "Video unavailable" to "El vídeo ya no está disponible",
            "not available in your country" to "No está disponible en tu país",
            "Unsupported URL" to "Esta web no es compatible",
            "Unable to download webpage" to "No se ha podido abrir la página. Comprueba la conexión",
            "HTTP Error 403" to "La web ha rechazado la descarga. Actualiza yt-dlp en Ajustes y reintenta",
        )
        return known.firstOrNull { raw.contains(it.first, ignoreCase = true) }?.second ?: text.substringBefore("; please report this issue").take(300)
    }
}

/** El texto del campo, o null si falta, es `null` o está vacío. */
internal fun JSONObject.text(key: String): String? =
    if (isNull(key)) null else optString(key).trim().ifEmpty { null }
