package com.quiquecove.musicdownloader

import com.quiquecove.musicdownloader.source.YtDlpUpdater
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class YtDlpUpdaterTest {
    @get:Rule
    val folder = TemporaryFolder()

    @Test
    fun `lee la suma del archivo que toca`() {
        assertEquals("bb", YtDlpUpdater.checksum("aa  yt-dlp.exe\nbb  yt-dlp\ncc  yt-dlp_macos\n"))
    }

    @Test
    fun `lee la version de dentro`() {
        val zip = ByteArrayOutputStream()
        ZipOutputStream(zip).use {
            it.putNextEntry(ZipEntry("yt_dlp/version.py"))
            it.write("# Autogenerado\n__version__ = '2026.12.12'\n".toByteArray())
        }
        assertEquals("2026.12.12", YtDlpUpdater.version("#!/usr/bin/env python3\n".toByteArray() + zip.toByteArray()))
    }

    /** Contra GitHub de verdad: `REAL_UPDATE=1 ./gradlew testDebugUnitTest`. */
    @Test
    fun `se actualiza de verdad, y solo una vez`() {
        assumeTrue(System.getenv("REAL_UPDATE") != null)
        val updater = YtDlpUpdater(folder.newFile("yt-dlp"))
        assertTrue(updater.update())
        assertNotNull(updater.version())
        assertFalse(updater.update())
    }
}
