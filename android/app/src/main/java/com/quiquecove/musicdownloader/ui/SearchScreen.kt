package com.quiquecove.musicdownloader.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.quiquecove.musicdownloader.source.Track
import com.quiquecove.musicdownloader.source.YouTubeMusicSearch

@Composable
fun SearchScreen(model: AppViewModel) {
    val query by model.query.collectAsStateWithLifecycle()
    val kind by model.kind.collectAsStateWithLifecycle()
    val result by model.result.collectAsStateWithLifecycle()
    val keyboard = LocalSoftwareKeyboardController.current

    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = model::setQuery,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            placeholder = { Text("Canción, artista o enlace") },
            leadingIcon = { Icon(Icons.Search, contentDescription = null) },
            trailingIcon = {
                if (query.isNotEmpty()) IconButton(onClick = model::clearSearch) { Icon(Icons.Close, "Borrar") }
            },
            // Con varias líneas, el teclado cambia «Buscar» por un salto de línea.
            singleLine = true,
            shape = RoundedCornerShape(16.dp),
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = {
                keyboard?.hide()
                model.search()
            }),
        )
        if (result !is SearchResult.Playlist) {
            Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (k in YouTubeMusicSearch.Kind.entries) {
                    FilterChip(selected = k == kind, onClick = { model.setKind(k) }, label = { Text(k.label) })
                }
            }
        }

        when (val r = result) {
            SearchResult.Idle -> EmptyMessage(
                Icons.Search,
                "Busca una canción o pega un enlace",
                "También puedes usar «Compartir» en YouTube, SoundCloud o el navegador y elegir Music Downloader.",
            )
            is SearchResult.Loading -> Column(
                Modifier.fillMaxSize().padding(32.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                CircularProgressIndicator()
                if (r.link) Text("Leyendo el enlace. La primera vez tarda un poco más.")
            }
            is SearchResult.Failed -> EmptyMessage(Icons.Close, "No ha podido ser", r.message)
            is SearchResult.Songs -> if (r.tracks.isEmpty()) {
                EmptyMessage(Icons.Search, "Sin resultados", "Prueba con otro nombre o mira en «Vídeos».")
            } else {
                Results(model, r.tracks)
            }
            is SearchResult.Playlist -> PlaylistPreview(model, r)
        }
    }
}

@Composable
private fun Results(model: AppViewModel, tracks: List<Track>) {
    val state = downloadState(model)
    LazyColumn(Modifier.fillMaxSize()) {
        itemsIndexed(tracks) { _, track ->
            TrackRow(track, onClick = null) {
                when {
                    track.url in state.pending -> CircularProgressIndicator(Modifier.padding(12.dp).size(24.dp), strokeWidth = 2.dp)
                    track.url in state.done -> Icon(
                        Icons.Check, "Ya descargada", Modifier.padding(12.dp), tint = MaterialTheme.colorScheme.primary,
                    )
                    else -> IconButton(onClick = { model.download(track) }) { Icon(Icons.Download, "Descargar ${track.title}") }
                }
            }
        }
    }
}

@Composable
private fun PlaylistPreview(model: AppViewModel, playlist: SearchResult.Playlist) {
    val state = downloadState(model)
    val all = playlist.selected.size == playlist.tracks.size
    Column {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text(playlist.title, style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = model::downloadSelected, enabled = playlist.selected.isNotEmpty()) {
                    Text("Descargar ${playlist.selected.size}")
                }
                TextButton(onClick = { model.selectAll(!all) }) { Text(if (all) "Quitar todas" else "Marcar todas") }
            }
        }
        LazyColumn(Modifier.fillMaxSize()) {
            itemsIndexed(playlist.tracks) { i, track ->
                TrackRow(track, note = if (track.url in state.done) "Ya descargada" else null, onClick = { model.toggleSelected(i) }) {
                    Checkbox(checked = i in playlist.selected, onCheckedChange = { model.toggleSelected(i) })
                }
            }
        }
    }
}

private class DownloadState(val pending: Set<String>, val done: Set<String>)

/** Qué enlaces están en la cola y cuáles ya están en la biblioteca (si se borró la canción, no cuenta). */
@Composable
private fun downloadState(model: AppViewModel): DownloadState {
    val jobs by model.downloads.jobs.collectAsStateWithLifecycle()
    val downloaded by model.downloads.downloaded.collectAsStateWithLifecycle()
    val songs by model.library.songs.collectAsStateWithLifecycle()
    val ids = songs.orEmpty().mapNotNull { it.uri.lastPathSegment }.toSet()
    return DownloadState(
        pending = jobs.filter { it.pending }.map { it.track.url }.toSet(),
        // La misma canción tiene una dirección al guardarla y otra al listarla; el id es el mismo.
        done = downloaded.filterValues { it.substringAfterLast('/') in ids }.keys,
    )
}

@Composable
private fun TrackRow(track: Track, note: String? = null, onClick: (() -> Unit)?, action: @Composable () -> Unit) = Row(
    Modifier
        .fillMaxWidth()
        .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
        .padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    RemoteCover(track.thumbnail, Modifier.size(COVER))
    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
        Text(track.title, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(
            listOfNotNull(note, track.artist, track.album, track.duration?.let { time(it * 1000L) }).joinToString(" · "),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    action()
}
