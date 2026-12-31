package com.quiquecove.musicdownloader.source

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.zip.ZipInputStream

/**
 * Cambia el yt-dlp de la app ([binary]) por el último publicado. No usa la API de GitHub, como hace la
 * librería, porque solo admite 60 consultas por hora y dirección, y las redes móviles las comparten.
 */
class YtDlpUpdater(private val binary: File) {
    /** Devuelve si había uno más nuevo. */
    fun update(): Boolean {
        val expected = checksum(download("SHA2-256SUMS").decodeToString())
            ?: throw IOException("La publicación de yt-dlp no trae la suma de comprobación")
        if (binary.isFile && sha256(binary.readBytes()) == expected) return false

        val new = download("yt-dlp")
        if (sha256(new) != expected) throw IOException("El yt-dlp descargado está incompleto")
        // Se escribe aparte y se cambia de golpe: si algo falla, queda el anterior entero.
        val temporary = File(binary.path + ".new")
        temporary.writeBytes(new)
        if (!temporary.renameTo(binary)) throw IOException("No se ha podido cambiar yt-dlp")
        return true
    }

    /** La versión que lleva escrita dentro ("2026.12.12"). */
    fun version(): String? = if (binary.isFile) version(binary.readBytes()) else null

    private fun download(name: String): ByteArray {
        val connection = URL("$RELEASE/$name").openConnection() as HttpURLConnection
        try {
            connection.connectTimeout = 10_000
            connection.readTimeout = 20_000
            return connection.inputStream.use { it.readBytes() }
        } finally {
            connection.disconnect()
        }
    }

    internal companion object {
        const val RELEASE = "https://github.com/yt-dlp/yt-dlp/releases/latest/download"

        fun checksum(sums: String): String? =
            sums.lines().map { it.trim().split(Regex("\\s+")) }.firstOrNull { it.size == 2 && it[1] == "yt-dlp" }?.first()

        fun sha256(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        /** yt-dlp es un zip con una primera línea ("#!/usr/bin/env python3") que hay que saltar. */
        fun version(bytes: ByteArray): String? {
            val start = bytes.indexOf('\n'.code.toByte()) + 1
            ZipInputStream(bytes.inputStream(start, bytes.size - start)).use { zip ->
                while (true) {
                    val entry = zip.nextEntry ?: return null
                    if (entry.name == "yt_dlp/version.py") {
                        return Regex("""__version__ = '([^']+)'""").find(zip.readBytes().decodeToString())?.groupValues?.get(1)
                    }
                }
            }
        }
    }
}
