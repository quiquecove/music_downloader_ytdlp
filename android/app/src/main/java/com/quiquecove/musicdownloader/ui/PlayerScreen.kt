package com.quiquecove.musicdownloader.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.Player
import com.quiquecove.musicdownloader.player.PlayerState

@Composable
fun PlayerScreen(model: AppViewModel, state: PlayerState) {
    val song = state.current ?: return
    var queueOpen by rememberSaveable { mutableStateOf(false) }
    // Sin efecto, pero evita que los toques lleguen a la pantalla de debajo.
    Surface(Modifier.fillMaxSize().clickable(enabled = false) {}) {
        Column(Modifier.safeDrawingPadding().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { model.showPlayer(false) }) { Icon(Icons.Down, "Cerrar el reproductor") }
                Text(
                    if (queueOpen) "Cola" else "Reproduciendo",
                    Modifier.weight(1f).padding(start = 8.dp),
                    style = MaterialTheme.typography.titleMedium,
                )
                IconButton(onClick = { queueOpen = !queueOpen }) {
                    Icon(Icons.Queue, if (queueOpen) "Ver la portada" else "Ver la cola", tint = active(queueOpen))
                }
            }

            if (queueOpen) {
                PlayQueue(model, state, Modifier.weight(1f))
            } else {
                Column(Modifier.weight(1f).padding(16.dp), verticalArrangement = Arrangement.Center) {
                    SongCover(song.uri, Modifier.weight(1f, fill = false).aspectRatio(1f), large = true)
                }
            }

            Text(song.title, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleLarge)
            Text(
                state.error ?: song.artist.orEmpty(),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = if (state.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
            SeekBar(model, state)
            Controls(model, state)
        }
    }
}

@Composable
private fun SeekBar(model: AppViewModel, state: PlayerState) {
    val position by model.player.position.collectAsStateWithLifecycle()
    // Mientras se arrastra manda el dedo, no la canción.
    var dragging by remember { mutableStateOf<Float?>(null) }
    val duration = state.duration.coerceAtLeast(1)
    val shown = dragging ?: position.toFloat().coerceIn(0f, duration.toFloat())
    Slider(
        value = shown,
        onValueChange = { dragging = it },
        onValueChangeFinished = {
            dragging?.let { model.player.seek(it.toLong()) }
            dragging = null
        },
        valueRange = 0f..duration.toFloat(),
        enabled = state.duration > 0,
    )
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(time(shown.toLong()), style = MaterialTheme.typography.bodySmall)
        Text(time(state.duration), style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun Controls(model: AppViewModel, state: PlayerState) = Row(
    Modifier.fillMaxWidth().padding(vertical = 16.dp),
    horizontalArrangement = Arrangement.SpaceEvenly,
    verticalAlignment = Alignment.CenterVertically,
) {
    IconButton(onClick = model.player::toggleShuffle) {
        Icon(Icons.Shuffle, if (state.shuffle) "Quitar aleatorio" else "Aleatorio", tint = active(state.shuffle))
    }
    IconButton(onClick = model.player::previous) { Icon(Icons.Previous, "Anterior", Modifier.size(36.dp)) }
    FilledIconButton(onClick = model.player::toggle, Modifier.size(72.dp)) {
        Icon(
            if (state.playing) Icons.Pause else Icons.Play,
            if (state.playing) "Pausar" else "Reproducir",
            Modifier.size(40.dp),
        )
    }
    IconButton(onClick = model.player::next, enabled = state.hasNext) { Icon(Icons.Next, "Siguiente", Modifier.size(36.dp)) }
    IconButton(onClick = model.player::cycleRepeat) {
        Icon(
            if (state.repeat == Player.REPEAT_MODE_ONE) Icons.RepeatOne else Icons.Repeat,
            when (state.repeat) {
                Player.REPEAT_MODE_ONE -> "Repitiendo esta canción"
                Player.REPEAT_MODE_ALL -> "Repitiendo la cola"
                else -> "Repetir"
            },
            tint = active(state.repeat != Player.REPEAT_MODE_OFF),
        )
    }
}

@Composable
private fun PlayQueue(model: AppViewModel, state: PlayerState, modifier: Modifier) {
    val list = rememberLazyListState(initialFirstVisibleItemIndex = state.index)
    LazyColumn(modifier.fillMaxWidth(), list) {
        itemsIndexed(state.queue) { i, item ->
            Row(
                Modifier.fillMaxWidth().clickable { model.player.jump(i) }.padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                SongCover(item.uri, Modifier.size(40.dp))
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(
                        item.title,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        color = if (i == state.index) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                    )
                    Text(
                        item.artist.orEmpty(),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = { model.player.removeAt(i) }) { Icon(Icons.Close, "Quitar ${item.title} de la cola") }
            }
        }
    }
}

@Composable
private fun active(on: Boolean) =
    if (on) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
