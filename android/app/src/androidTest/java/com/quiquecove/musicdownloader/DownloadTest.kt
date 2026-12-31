package com.quiquecove.musicdownloader

import android.util.Size
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.quiquecove.musicdownloader.download.Status
import com.quiquecove.musicdownloader.source.Preset
import com.quiquecove.musicdownloader.source.Resolved
import com.quiquecove.musicdownloader.source.Track
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * El camino entero en un Android de verdad: yt-dlp, ffmpeg, etiquetas, portada y biblioteca, contra
 * una web de mentira que sirve el propio test (con los audios de `tests/fixtures`).
 */
@RunWith(AndroidJUnit4::class)
class DownloadTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val app = instrumentation.targetContext.applicationContext as App
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val base = "http://127.0.0.1:${server.localPort}"

    @Before
    fun serve() {
        thread(isDaemon = true) {
            while (!server.isClosed) {
                val socket = runCatching { server.accept() }.getOrNull() ?: break
                thread(isDaemon = true) {
                    runCatching {
                        socket.use {
                            val request = it.getInputStream().bufferedReader()
                            val (method, path) = request.readLine().split(' ')
                            do { val header = request.readLine() } while (!header.isNullOrEmpty())
                            val name = path.trim('/')
                            val (type, body) = if (name.startsWith("pagina-")) {
                                "text/html; charset=utf-8" to page(name.removePrefix("pagina-")).toByteArray()
                            } else {
                                val types = mapOf("m4a" to "audio/mp4", "webm" to "audio/webm", "jpg" to "image/jpeg")
                                types.getValue(name.substringAfter('.')) to
                                    instrumentation.context.assets.open(name).use { file -> file.readBytes() }
                            }
                            val out = it.getOutputStream()
                            out.write("HTTP/1.1 200 OK\r\nContent-Type: $type\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray())
                            if (method != "HEAD") out.write(body)
                        }
                    }
                }
            }
        }
    }

    private fun page(audio: String) = """
        <html><head><title>Grupo Ñ - Canción de prueba (Official Video)</title>
        <meta property="og:title" content="Grupo Ñ - Canción de prueba (Official Video)">
        <meta property="og:image" content="$base/cover.jpg"></head>
        <body><audio src="$base/$audio"></audio></body></html>"""

    @After
    fun close() {
        server.close()
        clean()
    }

    private fun clean() = runBlocking {
        withContext(Dispatchers.Main) { app.downloads.jobs.value.forEach { app.downloads.remove(it.id) } }
        app.library.songs.first { it != null }.orEmpty().filter { it.folder == FOLDER }.forEach {
            app.contentResolver.delete(it.uri, null, null)
        }
        withTimeout(TIMEOUT) { app.library.songs.first { list -> list.orEmpty().none { it.folder == FOLDER } } }
        Unit
    }

    @Test
    fun original() = download("audio.m4a", Preset.COMPATIBLE, "audio/mp4")

    @Test
    fun opusToMp3() = download("audio.webm", Preset.COMPATIBLE, "audio/mpeg")

    @Test
    fun opus() = download("audio.webm", Preset.BEST, "audio/ogg")

    private fun download(audio: String, preset: Preset, mime: String) = runBlocking {
        clean()
        val url = "$base/pagina-$audio"
        val track = (app.sources.forUrl(url).resolve(url) as Resolved.Single).track
        assertEquals("$base/cover.jpg", track.thumbnail)

        withContext(Dispatchers.Main) {
            app.settings.update { it.copy(wifiOnly = false) }
            app.downloads.enqueue(listOf(track.copy(index = 7)), preset, FOLDER, false)
        }
        withTimeout(TIMEOUT) { app.downloads.jobs.first { list -> list.all { !it.pending } } }
        val job = app.downloads.jobs.value.single()
        assertNull(job.error)
        assertEquals(Status.DONE, job.status)
        assertEquals("Canción de prueba (1)", job.track.title)

        val song = withTimeout(TIMEOUT) {
            app.library.songs.first { list -> list.orEmpty().any { it.folder == FOLDER } }!!.single { it.folder == FOLDER }
        }
        // El "(1)" lo pone yt-dlp a los audios que encuentra en una página cualquiera.
        assertEquals("Canción de prueba (1)", song.title)
        assertEquals("Grupo Ñ", song.artist)
        assertEquals(7, song.track)
        assertEquals(mime, app.contentResolver.getType(song.uri))
        // La miniatura es apaisada y la portada tiene que salir cuadrada. Android no lee la de los Opus.
        if (preset != Preset.BEST) {
            val cover = app.contentResolver.loadThumbnail(song.uri, Size(200, 200), null)
            assertEquals(cover.width, cover.height)
        }
    }

    @Test
    fun brokenLink() = runBlocking {
        clean()
        withContext(Dispatchers.Main) {
            app.settings.update { it.copy(wifiOnly = false) }
            app.downloads.enqueue(listOf(Track("$base/no-existe.m4a", "Rota")), Preset.COMPATIBLE, null, false)
        }
        withTimeout(TIMEOUT) { app.downloads.jobs.first { list -> list.all { !it.pending } } }
        assertEquals(Status.FAILED, app.downloads.jobs.value.single().status)
    }

    private companion object {
        const val FOLDER = "Prueba automática"
        const val TIMEOUT = 600_000L
    }
}
