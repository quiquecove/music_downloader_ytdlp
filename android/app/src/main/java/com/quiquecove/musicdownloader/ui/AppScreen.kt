package com.quiquecove.musicdownloader.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.quiquecove.musicdownloader.player.PlayerState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AppScreen(model: AppViewModel) {
    val tab by model.tab.collectAsStateWithLifecycle()
    val jobs by model.downloads.jobs.collectAsStateWithLifecycle()
    val player by model.player.state.collectAsStateWithLifecycle()
    val playerOpen by model.playerOpen.collectAsStateWithLifecycle()
    var settingsOpen by rememberSaveable { mutableStateOf(false) }
    val pending = jobs.count { it.pending }

    AskForNotifications(needed = pending > 0)

    Box {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text(tab.label) },
                    actions = {
                        IconButton(onClick = { settingsOpen = true }) { Icon(Icons.Settings, "Ajustes") }
                    },
                )
            },
            bottomBar = {
                Column {
                    if (player.current != null) MiniPlayer(model, player)
                    NavigationBar {
                        for (t in Tab.entries) {
                            NavigationBarItem(
                                selected = t == tab,
                                onClick = { model.show(t) },
                                icon = {
                                    BadgedBox(badge = { if (t == Tab.DOWNLOADS && pending > 0) Badge { Text("$pending") } }) {
                                        Icon(tabIcon(t), contentDescription = null)
                                    }
                                },
                                label = { Text(t.label) },
                            )
                        }
                    }
                }
            },
        ) { padding ->
            Box(Modifier.padding(padding)) {
                when (tab) {
                    Tab.SEARCH -> SearchScreen(model)
                    Tab.DOWNLOADS -> DownloadsScreen(model)
                    Tab.LIBRARY -> LibraryScreen(model)
                }
            }
        }

        AnimatedVisibility(
            visible = playerOpen && player.current != null,
            enter = slideInVertically { it },
            exit = slideOutVertically { it },
        ) {
            BackHandler { model.showPlayer(false) }
            PlayerScreen(model, player)
        }
    }

    if (settingsOpen) SettingsSheet(model, onClose = { settingsOpen = false })
}

private fun tabIcon(tab: Tab) = when (tab) {
    Tab.SEARCH -> Icons.Search
    Tab.DOWNLOADS -> Icons.Download
    Tab.LIBRARY -> Icons.Library
}

/** Se pide con la primera descarga, cuando se entiende para qué es. Sin él, todo funciona igual. */
@Composable
private fun AskForNotifications(needed: Boolean) {
    if (Build.VERSION.SDK_INT < 33) return
    var asked by rememberSaveable { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(needed) {
        if (needed && !asked) {
            asked = true
            launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}

@Composable
private fun MiniPlayer(model: AppViewModel, state: PlayerState) {
    val song = state.current ?: return
    val position by model.player.position.collectAsStateWithLifecycle()
    Surface(color = MaterialTheme.colorScheme.surfaceContainerHigh) {
        Column(Modifier.clickable(onClickLabel = "Abrir el reproductor") { model.showPlayer(true) }) {
            LinearProgressIndicator(
                progress = { if (state.duration > 0) (position.toFloat() / state.duration).coerceIn(0f, 1f) else 0f },
                modifier = Modifier.fillMaxWidth(),
                gapSize = 0.dp,
                drawStopIndicator = {},
            )
            Row(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                SongCover(song.uri, Modifier.size(40.dp))
                Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                    Text(song.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(
                        state.error ?: song.artist.orEmpty(),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = MaterialTheme.typography.bodySmall,
                        color = if (state.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = model.player::toggle) {
                    Icon(if (state.playing) Icons.Pause else Icons.Play, if (state.playing) "Pausar" else "Reproducir")
                }
                IconButton(onClick = model.player::next, enabled = state.hasNext) { Icon(Icons.Next, "Siguiente") }
            }
        }
    }
}
