package com.quiquecove.musicdownloader

import com.quiquecove.musicdownloader.source.Track
import com.quiquecove.musicdownloader.source.YouTubeMusicSearch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

class YouTubeMusicSearchTest {
    private fun item(id: String?, title: String, type: String, details: String) = """
        {"musicResponsiveListItemRenderer":{
          "playlistItemData":${if (id == null) "null" else """{"videoId":"$id"}"""},
          "thumbnail":{"musicThumbnailRenderer":{"thumbnail":{"thumbnails":[{"url":"s"},{"url":"l"}]}}},
          "flexColumns":[
            {"musicResponsiveListItemFlexColumnRenderer":{"text":{"runs":[{"text":"$title","navigationEndpoint":
              {"watchEndpoint":{"watchEndpointMusicSupportedConfigs":{"watchEndpointMusicConfig":{"musicVideoType":"$type"}}}}}]}}},
            {"musicResponsiveListItemFlexColumnRenderer":{"text":{"runs":[$details]}}}]}}"""

    private fun response(vararg items: String) = """
        {"contents":{"tabbedSearchResultsRenderer":{"tabs":[{"tabRenderer":{"content":{"sectionListRenderer":{"contents":[
          {"itemSectionRenderer":{}},{"musicShelfRenderer":{"contents":[${items.joinToString(",")}]}}]}}}}]}}}"""

    @Test
    fun `lee canciones con varios artistas y videos sin album`() {
        val album = """"navigationEndpoint":{"browseEndpoint":{"browseId":"MPREb_x"}}"""
        val tracks = YouTubeMusicSearch.parse(
            response(
                item(
                    "a", "Me Porto Bonito", "MUSIC_VIDEO_TYPE_ATV",
                    """{"text":"Bad Bunny"},{"text":" y "},{"text":"Chencho Corleone"},{"text":" • "},
                       {"text":"Un Verano Sin Ti",$album},{"text":" • "},{"text":"2:59"}""",
                ),
                item(null, "No disponible", "", ""),
                item("b", "Directo", "MUSIC_VIDEO_TYPE_UGC", """{"text":"5 may 2022"},{"text":" • "},{"text":"Canal"}"""),
            ),
        )
        assertEquals(
            listOf(
                Track("https://music.youtube.com/watch?v=a", "Me Porto Bonito", "Bad Bunny, Chencho Corleone", "Un Verano Sin Ti", "l", 179),
                Track("https://www.youtube.com/watch?v=b", "Directo", "Canal", null, "l", null),
            ),
            tracks,
        )
    }

    @Test
    fun `una respuesta desconocida no da resultados`() {
        assertTrue(YouTubeMusicSearch.parse("{}").isEmpty())
        assertNull(YouTubeMusicSearch.seconds("872 M"))
        assertEquals(3853, YouTubeMusicSearch.seconds("1:04:13"))
    }

    /** Contra YouTube Music de verdad: `REAL_SEARCH=1 ./gradlew testDebugUnitTest`. */
    @Test
    fun `busca de verdad`() = runBlocking {
        assumeTrue(System.getenv("REAL_SEARCH") != null)
        for (kind in YouTubeMusicSearch.Kind.entries) {
            val tracks = YouTubeMusicSearch().search("bad bunny moscow mule", kind)
            assertTrue(tracks.size > 5)
            assertEquals("Moscow Mule", tracks.first().title)
            assertTrue(tracks.all { it.artist != null && it.thumbnail != null })
        }
    }
}
