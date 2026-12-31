package com.quiquecove.musicdownloader

import com.quiquecove.musicdownloader.download.sanitizeFolder
import com.quiquecove.musicdownloader.source.extractUrls
import com.quiquecove.musicdownloader.source.streamingService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinksTest {
    @Test
    fun `saca los enlaces de lo que comparten otras apps`() {
        assertEquals(
            listOf("https://youtu.be/abc?si=1"),
            extractUrls("Mira esto (https://youtu.be/abc?si=1), y otra vez https://youtu.be/abc?si=1."),
        )
        assertEquals(listOf("https://youtu.be/abc"), extractUrls(" youtu.be/abc "))
        assertEquals(emptyList<String>(), extractUrls("AC/DC Back in Black"))
        assertEquals(emptyList<String>(), extractUrls("will.i.am"))
    }

    @Test
    fun `reconoce los servicios de los que no se puede bajar`() {
        assertEquals("Spotify", streamingService("https://open.spotify.com/playlist/x"))
        assertEquals("Tidal", streamingService("https://tidal.com/browse/album/1"))
        assertNull(streamingService("https://notspotify.com/x"))
        assertNull(streamingService("https://music.youtube.com/watch?v=x"))
    }

    @Test
    fun `los nombres de playlist valen como carpeta`() {
        assertEquals("AC_DC_ lo mejor", sanitizeFolder("AC/DC: lo mejor..."))
        assertEquals("Playlist", sanitizeFolder(" .. "))
        assertEquals("oculta", sanitizeFolder(".oculta"))
    }
}
