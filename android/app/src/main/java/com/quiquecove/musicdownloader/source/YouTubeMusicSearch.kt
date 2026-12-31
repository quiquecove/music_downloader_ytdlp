package com.quiquecove.musicdownloader.source

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * Busca canciones por nombre con la API interna de la web de YouTube Music, como la app de
 * escritorio (`src-tauri/src/search.rs`). No está documentada: si cambia, solo falla la búsqueda.
 */
class YouTubeMusicSearch {
    enum class Kind(val label: String, val params: String) {
        /** Audio oficial de los discos. */
        SONGS("Canciones", "EgWKAQIIAWoKEAkQBRAKEAMQBA=="),

        /** Videoclips, directos, versiones y lo que haya subido la gente. */
        VIDEOS("Vídeos", "EgWKAQIQAWoKEAkQChAFEAMQBA=="),
    }

    suspend fun search(query: String, kind: Kind): List<Track> = withContext(Dispatchers.IO) {
        val client = JSONObject()
            .put("clientName", "WEB_REMIX").put("clientVersion", "1.20260101.01.00").put("hl", "es")
        val body = JSONObject()
            .put("context", JSONObject().put("client", client))
            .put("query", query)
            .put("params", kind.params)
        try {
            val connection = URL(API).openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = 10_000
                connection.readTimeout = 10_000
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
                parse(connection.inputStream.bufferedReader().use { it.readText() })
            } finally {
                connection.disconnect()
            }
        } catch (e: IOException) {
            throw SourceException("No se ha podido buscar. Comprueba la conexión", e)
        } catch (e: JSONException) {
            throw SourceException("YouTube Music ha dado una respuesta que no se entiende", e)
        }
    }

    internal companion object {
        const val API = "https://youtubei.googleapis.com/youtubei/v1/search?prettyPrint=false"

        fun parse(json: String): List<Track> {
            val sections = JSONObject(json).optJSONObject("contents")
                ?.optJSONObject("tabbedSearchResultsRenderer")
                ?.optJSONArray("tabs")?.optJSONObject(0)
                ?.optJSONObject("tabRenderer")?.optJSONObject("content")
                ?.optJSONObject("sectionListRenderer")?.optJSONArray("contents")
            return sections.objects()
                .flatMap { it.optJSONObject("musicShelfRenderer")?.optJSONArray("contents").objects() }
                .mapNotNull { it.optJSONObject("musicResponsiveListItemRenderer")?.let(::parseItem) }
        }

        private fun parseItem(item: JSONObject): Track? {
            // Lo que no está disponible en el país no trae id.
            val id = item.optJSONObject("playlistItemData")?.text("videoId") ?: return null
            val title = runs(item, 0).firstOrNull() ?: return null
            val official = title.optJSONObject("navigationEndpoint")?.optJSONObject("watchEndpoint")
                ?.optJSONObject("watchEndpointMusicSupportedConfigs")?.optJSONObject("watchEndpointMusicConfig")
                ?.text("musicVideoType") == "MUSIC_VIDEO_TYPE_ATV"

            // "Artista, Otro y Otro más • Álbum • 4:06" (en los vídeos, reproducciones en vez de álbum).
            val details = runs(item, 1)
            val fields = mutableListOf(mutableListOf<JSONObject>())
            for (run in details) {
                if (run.optString("text").trim() == "•") fields.add(mutableListOf()) else fields.last().add(run)
            }
            val duration = fields.last().firstOrNull()?.let { seconds(it.optString("text")) }
            // Algunos vídeos salen como episodios: "5 may 2022 • Canal", sin duración.
            val names = if (duration != null) fields.first() else fields.last()
            // Los nombres van en las posiciones pares; entre ellos, ", " o " y ".
            val artist = names.filterIndexed { i, _ -> i % 2 == 0 }.mapNotNull { it.text("text") }.joinToString(", ")
            val album = details.firstOrNull {
                it.optJSONObject("navigationEndpoint")?.optJSONObject("browseEndpoint")
                    ?.optString("browseId")?.startsWith("MPRE") == true
            }

            return Track(
                url = "https://${if (official) "music" else "www"}.youtube.com/watch?v=$id",
                title = title.optString("text"),
                artist = artist.ifEmpty { null },
                album = album?.text("text"),
                thumbnail = item.optJSONObject("thumbnail")?.optJSONObject("musicThumbnailRenderer")
                    ?.optJSONObject("thumbnail")?.optJSONArray("thumbnails").objects().lastOrNull()?.text("url"),
                duration = duration,
            )
        }

        private fun runs(item: JSONObject, column: Int): List<JSONObject> =
            item.optJSONArray("flexColumns")?.optJSONObject(column)
                ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                ?.optJSONObject("text")?.optJSONArray("runs").objects()

        /** "4:06" o "1:00:53" en segundos. */
        fun seconds(text: String): Int? {
            val parts = text.trim().split(':')
            if (parts.size !in 2..3) return null
            return parts.fold(0) { total, part -> total * 60 + (part.toIntOrNull() ?: return null) }
        }

        private fun JSONArray?.objects(): List<JSONObject> =
            if (this == null) emptyList() else (0 until length()).mapNotNull { optJSONObject(it) }
    }
}
