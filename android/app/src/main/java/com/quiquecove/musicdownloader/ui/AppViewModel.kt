package com.quiquecove.musicdownloader.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.quiquecove.musicdownloader.App
import com.quiquecove.musicdownloader.library.Song
import com.quiquecove.musicdownloader.player.PlayerConnection
import com.quiquecove.musicdownloader.source.Resolved
import com.quiquecove.musicdownloader.source.SourceException
import com.quiquecove.musicdownloader.source.Track
import com.quiquecove.musicdownloader.source.YouTubeMusicSearch
import com.quiquecove.musicdownloader.source.extractUrls
import com.quiquecove.musicdownloader.source.streamingService
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class Tab(val label: String) { SEARCH("Buscar"), DOWNLOADS("Descargas"), LIBRARY("Biblioteca") }

sealed interface SearchResult {
    data object Idle : SearchResult

    /** Leer un enlace tarda bastante más que buscar, y la pantalla lo avisa. */
    data class Loading(val link: Boolean) : SearchResult
    data class Failed(val message: String) : SearchResult
    data class Songs(val tracks: List<Track>) : SearchResult
    data class Playlist(
        val title: String,
        /** Carpeta en la que se guarda, o null si son enlaces sueltos. */
        val folder: String?,
        val album: Boolean,
        val tracks: List<Track>,
        /** Posiciones marcadas. */
        val selected: Set<Int>,
    ) : SearchResult
}

class AppViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as App
    val settings = app.settings
    val downloads = app.downloads
    val library = app.library
    val engine = app.engine
    val player = PlayerConnection(application, viewModelScope)

    private val _tab = MutableStateFlow(Tab.SEARCH)
    val tab: StateFlow<Tab> = _tab
    private val _playerOpen = MutableStateFlow(false)
    val playerOpen: StateFlow<Boolean> = _playerOpen

    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query
    private val _kind = MutableStateFlow(YouTubeMusicSearch.Kind.SONGS)
    val kind: StateFlow<YouTubeMusicSearch.Kind> = _kind
    private val _result = MutableStateFlow<SearchResult>(SearchResult.Idle)
    val result: StateFlow<SearchResult> = _result
    private var searching: Job? = null

    /** Null: sin actualizar; si no, lo que hay que decir de la actualización de yt-dlp. */
    private val _engineMessage = MutableStateFlow<String?>(null)
    val engineMessage: StateFlow<String?> = _engineMessage

    fun show(tab: Tab) {
        _tab.value = tab
        _playerOpen.value = false
    }

    fun showPlayer(open: Boolean) {
        _playerOpen.value = open
    }

    fun setQuery(text: String) {
        _query.value = text
    }

    fun setKind(kind: YouTubeMusicSearch.Kind) {
        _kind.value = kind
        if (_result.value !is SearchResult.Playlist && _query.value.isNotBlank()) search()
    }

    /** Texto que llega de «Compartir» en otra app. */
    fun openShared(text: String) {
        show(Tab.SEARCH)
        // YouTube y otras apps comparten "Título\nhttps://…": sobra el título.
        _query.value = extractUrls(text).joinToString("\n").ifEmpty { text.trim() }
        search()
    }

    fun clearSearch() {
        searching?.cancel()
        _query.value = ""
        _result.value = SearchResult.Idle
    }

    fun search() {
        val text = _query.value.trim()
        if (text.isEmpty()) return
        val urls = extractUrls(text)
        searching?.cancel()
        _result.value = SearchResult.Loading(urls.isNotEmpty())
        searching = viewModelScope.launch {
            _result.value = try {
                when (urls.size) {
                    0 -> SearchResult.Songs(app.search.search(text, _kind.value))
                    1 -> when (val r = resolve(urls.first())) {
                        is Resolved.Single -> SearchResult.Songs(listOf(r.track))
                        is Resolved.Playlist ->
                            SearchResult.Playlist(r.title, r.title, r.album, r.tracks, r.tracks.indices.toSet())
                    }
                    else -> {
                        val tracks = urls.flatMap { url ->
                            when (val r = resolve(url)) {
                                is Resolved.Single -> listOf(r.track)
                                is Resolved.Playlist -> r.tracks
                            }
                        }
                        SearchResult.Playlist("${urls.size} enlaces", null, false, tracks, tracks.indices.toSet())
                    }
                }
            } catch (e: SourceException) {
                SearchResult.Failed(e.message.orEmpty())
            }
        }
    }

    private suspend fun resolve(url: String): Resolved {
        streamingService(url)?.let {
            throw SourceException("Las listas de $it todavía no se pueden leer en el móvil. En la app de escritorio, sí")
        }
        return app.sources.forUrl(url).resolve(url)
    }

    fun toggleSelected(index: Int) = select { if (index in it) it - index else it + index }

    fun selectAll(all: Boolean) = _result.update {
        if (it is SearchResult.Playlist) it.copy(selected = if (all) it.tracks.indices.toSet() else emptySet()) else it
    }

    private fun select(change: (Set<Int>) -> Set<Int>) = _result.update {
        if (it is SearchResult.Playlist) it.copy(selected = change(it.selected)) else it
    }

    fun download(track: Track) = downloads.enqueue(listOf(track), settings.data.value.preset, null, false)

    fun downloadSelected() {
        val playlist = _result.value as? SearchResult.Playlist ?: return
        val tracks = playlist.tracks.filterIndexed { i, _ -> i in playlist.selected }
        downloads.enqueue(tracks, settings.data.value.preset, playlist.folder, playlist.album)
        show(Tab.DOWNLOADS)
    }

    fun deleted(song: Song) {
        player.forget(song.uri)
        library.refresh()
    }

    fun updateEngine() {
        _engineMessage.value = "Actualizando…"
        viewModelScope.launch {
            _engineMessage.value = try {
                engine.updateNow()
                "yt-dlp está al día"
            } catch (e: SourceException) {
                e.message
            }
        }
    }

    override fun onCleared() = player.release()
}
