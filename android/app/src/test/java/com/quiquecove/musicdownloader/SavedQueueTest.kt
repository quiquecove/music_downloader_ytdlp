package com.quiquecove.musicdownloader

import com.quiquecove.musicdownloader.download.Job
import com.quiquecove.musicdownloader.download.SavedQueue
import com.quiquecove.musicdownloader.download.Status
import com.quiquecove.musicdownloader.source.Preset
import com.quiquecove.musicdownloader.source.Track
import org.junit.Assert.assertEquals
import org.junit.Test

class SavedQueueTest {
    private val full = Job(
        id = "1",
        track = Track("https://y/1", "Tema \"raro\"", "Grupo", "Disco", "t.jpg", 61, 3),
        preset = Preset.MP3,
        folder = "Mi lista",
        album = true,
        status = Status.FAILED,
        error = "No está",
    )

    @Test
    fun `la cola se recupera igual`() {
        val done = Job("2", Track("https://y/2", "Otra"), Preset.BEST, status = Status.DONE, uri = "content://x/2")
        val saved = SavedQueue(listOf(full, done), mapOf("https://y/2" to "content://x/2"))
        assertEquals(saved, SavedQueue.fromJson(saved.toJson()))
    }

    @Test
    fun `lo que estaba a medias vuelve a la cola`() {
        val saved = SavedQueue(listOf(full.copy(status = Status.RUNNING, progress = 0.4f, error = null)))
        val job = SavedQueue.fromJson(saved.toJson()).jobs.single()
        assertEquals(Status.QUEUED, job.status)
        assertEquals(null, job.progress)
    }
}
