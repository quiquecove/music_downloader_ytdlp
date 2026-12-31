package com.quiquecove.musicdownloader.source

import java.net.URI

private val URL = Regex("""https?://[^\s<>"'`]+""", RegexOption.IGNORE_CASE)

/** Un enlace pegado sin "https://": "youtu.be/abc". */
private val BARE_URL = Regex("""^(?:[\w-]+\.)+[a-z]{2,}/\S+$""", RegexOption.IGNORE_CASE)

private val STREAMING = mapOf("spotify.com" to "Spotify", "tidal.com" to "Tidal", "qobuz.com" to "Qobuz")

/** Todos los enlaces del texto, sin repetir y sin la puntuación final. */
fun extractUrls(text: String): List<String> {
    val found = URL.findAll(text).map { it.value.trimEnd(')', ',', '.', ';', ':', '!', '?', ']') }.distinct().toList()
    if (found.isNotEmpty()) return found
    val plain = text.trim()
    return if (BARE_URL.matches(plain)) listOf("https://$plain") else emptyList()
}

/** Servicios de los que solo se podría leer la lista, no el audio. Null si el enlace no es de uno. */
fun streamingService(url: String): String? {
    val host = runCatching { URI(url).host?.lowercase() }.getOrNull() ?: return null
    return STREAMING.entries.firstOrNull { host == it.key || host.endsWith(".${it.key}") }?.value
}
