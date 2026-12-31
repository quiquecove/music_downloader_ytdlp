package com.quiquecove.musicdownloader

import com.quiquecove.musicdownloader.source.DownloadRequest
import com.quiquecove.musicdownloader.source.Preset
import com.quiquecove.musicdownloader.source.Progress
import com.quiquecove.musicdownloader.source.Resolved
import com.quiquecove.musicdownloader.source.SourceException
import com.quiquecove.musicdownloader.source.Track
import com.quiquecove.musicdownloader.source.YtDlpArgs
import com.quiquecove.musicdownloader.source.YtDlpParser
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class YtDlpTest {
    @Test
    fun `lee una cancion suelta`() {
        val json = """{"title":"Tema","channel":"Grupo - Topic","artist":null,"duration":61.5,
            "webpage_url":"https://y/1","thumbnail":"t.jpg"}"""
        assertEquals(
            Resolved.Single(Track("https://y/1", "Tema", "Grupo", null, "t.jpg", 61)),
            YtDlpParser.parse("https://y/original", json),
        )
    }

    @Test
    fun `lee una playlist y salta lo que no se puede abrir`() {
        val json = """{"_type":"playlist","id":"OLAK5uy_x","title":"Album - Disco","entries":[
            {"url":"u1","title":"Uno","thumbnails":[{"url":"s","width":60},{"url":"l","width":300}]},
            null,
            {"url":"https://s/world-on-fire?x=1","playlist_index":3}]}"""
        val playlist = YtDlpParser.parse("x", json) as Resolved.Playlist
        assertEquals("Disco", playlist.title)
        assertTrue(playlist.album)
        assertEquals(listOf(1, 3), playlist.tracks.map { it.index })
        assertEquals("world on fire", playlist.tracks[1].title)
        assertEquals("l", playlist.tracks[0].thumbnail)
    }

    @Test
    fun `una playlist vacia es un error`() {
        assertThrows(SourceException::class.java) {
            YtDlpParser.parse("x", """{"_type":"playlist","title":"Vacía","entries":[]}""")
        }
    }

    @Test
    fun `explica los errores`() {
        assertEquals("El vídeo es privado", YtDlpParser.errorMessage("WARNING: x\nERROR: [youtube] abc-1: Private video. Sign in"))
        assertEquals("Algo raro", YtDlpParser.errorMessage("ERROR: [youtube] abc-1: Algo raro; please report this issue on https://x\n"))
        assertEquals("yt-dlp ha fallado sin decir por qué", YtDlpParser.errorMessage(""))
    }

    @Test
    fun `lee el progreso`() {
        assertEquals(Progress.Downloading(0.5f), YtDlpArgs.progress("MDL_PROGRESS|50|100|NA"))
        assertEquals(Progress.Downloading(0.25f), YtDlpArgs.progress("MDL_PROGRESS|50|NA|200.0"))
        assertEquals(Progress.Downloading(null), YtDlpArgs.progress("MDL_PROGRESS|50|NA|NA"))
        assertEquals(Progress.Processing, YtDlpArgs.progress("MDL_POST|ExtractAudio"))
        assertEquals(
            Progress.Info("Tema", "Canal", null),
            YtDlpArgs.progress("""MDL_INFO|{"title": "Tema", "artist": null, "uploader": "Canal"}"""),
        )
        assertNull(YtDlpArgs.progress("[download] Destination: x"))
    }

    @Test
    fun `numera las canciones de las playlists`() {
        fun template(index: Int?, album: Boolean): String {
            val args = YtDlpArgs.download(DownloadRequest(Track("u", "t", index = index), Preset.COMPATIBLE, album), "/w")
            return args[args.indexOf("-o") + 1]
        }
        assertEquals("%(artist,creator,uploader|Desconocido)s - %(title)s.%(ext)s", template(null, false))
        assertEquals("03 - %(artist,creator,uploader|Desconocido)s - %(title)s.%(ext)s", template(3, false))
        assertEquals("03 - %(title)s.%(ext)s", template(3, true))
    }
}
