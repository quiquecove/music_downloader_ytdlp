package com.quiquecove.musicdownloader.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.quiquecove.musicdownloader.download.Hold
import com.quiquecove.musicdownloader.download.Job
import com.quiquecove.musicdownloader.download.Status

@Composable
fun DownloadsScreen(model: AppViewModel) {
    val jobs by model.downloads.jobs.collectAsStateWithLifecycle()
    val hold by model.downloads.hold.collectAsStateWithLifecycle()
    val songs by model.library.songs.collectAsStateWithLifecycle()

    if (jobs.isEmpty()) {
        EmptyMessage(Icons.Download, "Nada por aquí", "Lo que descargues sale aquí mientras baja. Puedes salir de la app: sigue sola.")
        return
    }
    val failed = jobs.filter { it.status == Status.FAILED }
    val pending = jobs.filter { it.pending }.sortedBy { it.status != Status.RUNNING }
    val done = jobs.filter { it.status == Status.DONE }.asReversed()

    LazyColumn(Modifier.fillMaxSize()) {
        if (pending.isNotEmpty() && hold != Hold.NONE) item { HoldBanner(hold) }
        section("Con error", failed, "Reintentar todas", model.downloads::retryFailed) { job ->
            JobRow(job) {
                IconButton(onClick = { model.downloads.retry(job.id) }) { Icon(Icons.Retry, "Reintentar ${job.track.title}") }
                IconButton(onClick = { model.downloads.remove(job.id) }) { Icon(Icons.Close, "Quitar ${job.track.title}") }
            }
        }
        section("En curso", pending, "Cancelar todas", model.downloads::cancelPending) { job ->
            JobRow(job) {
                IconButton(onClick = { model.downloads.remove(job.id) }) { Icon(Icons.Close, "Cancelar ${job.track.title}") }
            }
        }
        section("Terminadas", done, "Limpiar", model.downloads::clearDone) { job ->
            val song = songs?.firstOrNull { it.uri.lastPathSegment == job.uri?.substringAfterLast('/') }
            JobRow(job) {
                if (song != null) {
                    IconButton(onClick = { model.player.play(listOf(song)) }) { Icon(Icons.Play, "Escuchar ${job.track.title}") }
                }
            }
        }
    }
}

private fun LazyListScope.section(
    title: String,
    jobs: List<Job>,
    action: String,
    onAction: () -> Unit,
    row: @Composable (Job) -> Unit,
) {
    if (jobs.isEmpty()) return
    item(key = title) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("$title (${jobs.size})", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            TextButton(onClick = onAction) { Text(action) }
        }
    }
    items(jobs, key = { it.id }) { row(it) }
}

@Composable
private fun HoldBanner(hold: Hold) = Surface(
    color = MaterialTheme.colorScheme.secondaryContainer,
    shape = MaterialTheme.shapes.medium,
    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
) {
    Text(
        if (hold == Hold.WAITING_WIFI) {
            "En pausa hasta que haya Wi‑Fi. En Ajustes puedes permitir los datos móviles."
        } else {
            "En pausa hasta que haya conexión."
        },
        Modifier.padding(12.dp),
        style = MaterialTheme.typography.bodyMedium,
    )
}

@Composable
private fun JobRow(job: Job, actions: @Composable () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    RemoteCover(job.track.thumbnail, Modifier.size(COVER))
    Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
        Text(job.track.title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        val failed = job.status == Status.FAILED
        Text(
            when {
                failed -> job.error.orEmpty()
                job.processing -> "Preparando el archivo…"
                job.status == Status.RUNNING -> job.progress?.let { "${(it * 100).toInt()} %" } ?: "Conectando…"
                else -> listOfNotNull(job.track.artist, job.folder).joinToString(" · ")
            },
            maxLines = if (failed) 3 else 1,
            overflow = TextOverflow.Ellipsis,
            style = MaterialTheme.typography.bodySmall,
            color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (job.status == Status.RUNNING) {
            val bar = Modifier.fillMaxWidth().padding(top = 6.dp)
            val progress = job.progress
            if (progress == null || job.processing) LinearProgressIndicator(bar) else LinearProgressIndicator({ progress }, bar)
        }
    }
    actions()
}
