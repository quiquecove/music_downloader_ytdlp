package com.quiquecove.musicdownloader.ui

import android.app.Activity
import android.app.RecoverableSecurityException
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.os.Build
import android.provider.MediaStore
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.quiquecove.musicdownloader.library.Song
import com.quiquecove.musicdownloader.library.SongGroup
import com.quiquecove.musicdownloader.library.albums
import com.quiquecove.musicdownloader.library.folders
import com.quiquecove.musicdownloader.library.matches

private enum class Section(val label: String) { SONGS("Canciones"), ALBUMS("Discos"), FOLDERS("Carpetas") }

@Composable
fun LibraryScreen(model: AppViewModel) {
    val songs by model.library.songs.collectAsStateWithLifecycle()
    var section by rememberSaveable { mutableStateOf(Section.SONGS) }
    var query by rememberSaveable { mutableStateOf("") }
    // Solo el nombre: si cambia la biblioteca, el grupo se vuelve a buscar.
    var openGroup by rememberSaveable { mutableStateOf<String?>(null) }

    val all = songs ?: return
    if (all.isEmpty()) {
        EmptyMessage(Icons.Library, "Aún no hay música", "Lo que descargues se guarda en Música › Music Downloader y sale aquí.")
        return
    }
    val groups = remember(all, section) {
        when (section) {
            Section.SONGS -> emptyList()
            Section.ALBUMS -> albums(all)
            Section.FOLDERS -> folders(all)
        }
    }
    val group = groups.firstOrNull { it.name == openGroup }
    if (group != null) {
        BackHandler { openGroup = null }
        GroupScreen(model, group, onBack = { openGroup = null })
        return
    }

    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            value = query,
            onValueChange = { query = it },
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            placeholder = { Text("Buscar en la biblioteca") },
            leadingIcon = { Icon(Icons.Search, contentDescription = null) },
            trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Close, "Borrar") } },
            singleLine = true,
            shape = RoundedCornerShape(16.dp),
        )
        if (query.isBlank()) {
            Row(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (s in Section.entries) {
                    FilterChip(selected = s == section, onClick = { section = s }, label = { Text(s.label) })
                }
            }
        }
        val shown = remember(all, query) { if (query.isBlank()) all else all.filter { matches(it, query) } }
        when {
            query.isNotBlank() && shown.isEmpty() ->
                EmptyMessage(Icons.Search, "Sin resultados", "No hay ninguna canción con ese nombre en la biblioteca.")
            query.isNotBlank() || section == Section.SONGS -> Songs(model, shown)
            groups.isEmpty() -> EmptyMessage(
                Icons.Folder,
                if (section == Section.ALBUMS) "Aún no hay discos" else "Aún no hay carpetas",
                "Al descargar una playlist o un disco se guarda en su propia carpeta.",
            )
            else -> LazyColumn(Modifier.fillMaxSize()) {
                items(groups, key = { it.name }) { g -> GroupRow(g) { openGroup = g.name } }
            }
        }
    }
}

@Composable
private fun GroupRow(group: SongGroup, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    SongCover(group.songs.first().uri, Modifier.size(56.dp))
    Column(Modifier.padding(start = 12.dp)) {
        Text(group.name, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Muted(listOfNotNull(group.subtitle, count(group.songs.size)).joinToString(" · "))
    }
}

@Composable
private fun GroupScreen(model: AppViewModel, group: SongGroup, onBack: () -> Unit) = Column(Modifier.fillMaxSize()) {
    Row(Modifier.padding(end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack) { Icon(Icons.Back, "Volver") }
        SongCover(group.songs.first().uri, Modifier.size(56.dp))
        Column(Modifier.padding(start = 12.dp)) {
            Text(group.name, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Muted(listOfNotNull(group.subtitle, count(group.songs.size)).joinToString(" · "))
        }
    }
    Songs(model, group.songs)
}

@Composable
private fun Songs(model: AppViewModel, songs: List<Song>) {
    val player by model.player.state.collectAsStateWithLifecycle()
    var deleting by remember { mutableStateOf<Song?>(null) }
    LazyColumn(Modifier.fillMaxSize()) {
        item {
            Row(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { model.player.play(songs) }) {
                    Icon(Icons.Play, contentDescription = null, Modifier.size(20.dp))
                    Text("Reproducir", Modifier.padding(start = 8.dp))
                }
                OutlinedButton(onClick = { model.player.play(songs, shuffle = true) }) {
                    Icon(Icons.Shuffle, contentDescription = null, Modifier.size(20.dp))
                    Text("Aleatorio", Modifier.padding(start = 8.dp))
                }
            }
        }
        itemsIndexed(songs, key = { _, s -> s.uri.toString() }) { i, song ->
            SongRow(
                song,
                current = player.current?.uri == song.uri,
                onClick = { model.player.play(songs, i) },
                onNext = { model.player.addNext(song) },
                onLast = { model.player.addLast(song) },
                onDelete = { deleting = song },
            )
        }
    }
    deleting?.let { song -> DeleteSong(song, onClose = { deleting = null }, onDeleted = { model.deleted(song) }) }
}

@Composable
private fun SongRow(
    song: Song,
    current: Boolean,
    onClick: () -> Unit,
    onNext: () -> Unit,
    onLast: () -> Unit,
    onDelete: () -> Unit,
) {
    val context = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 16.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SongCover(song.uri, Modifier.size(COVER))
        Column(Modifier.weight(1f).padding(horizontal = 12.dp)) {
            Text(
                song.title,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = if (current) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                fontWeight = if (current) FontWeight.SemiBold else null,
            )
            Muted(listOfNotNull(song.artist, time(song.duration)).joinToString(" · "))
        }
        Box {
            IconButton(onClick = { menu = true }) { Icon(Icons.More, "Más opciones de ${song.title}") }
            DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                val actions = listOf(
                    "Reproducir a continuación" to onNext,
                    "Añadir a la cola" to onLast,
                    "Compartir" to { share(context, song) },
                    "Borrar del móvil" to onDelete,
                )
                for ((label, action) in actions) {
                    DropdownMenuItem(text = { Text(label) }, onClick = {
                        menu = false
                        action()
                    })
                }
            }
        }
    }
}

private fun share(context: Context, song: Song) {
    val send = Intent(Intent.ACTION_SEND)
        .setType("audio/*")
        .putExtra(Intent.EXTRA_STREAM, song.uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(Intent.createChooser(send, null))
}

/** Borra la canción. Si no la bajó esta instalación de la app, es Android quien pide confirmación. */
@Composable
private fun DeleteSong(song: Song, onClose: () -> Unit, onDeleted: () -> Unit) {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            // Hasta Android 10 el permiso solo deja borrar; desde el 11, el sistema ya la ha borrado.
            if (Build.VERSION.SDK_INT < 30) context.contentResolver.delete(song.uri, null, null)
            onDeleted()
        }
        onClose()
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text("¿Borrar «${song.title}» del móvil?") },
        text = { Text("Se borra el archivo. No se puede deshacer.") },
        confirmButton = {
            TextButton(onClick = {
                try {
                    context.contentResolver.delete(song.uri, null, null)
                    onDeleted()
                    onClose()
                } catch (e: SecurityException) {
                    launcher.launch(IntentSenderRequest.Builder(permission(context, song, e)).build())
                }
            }) { Text("Borrar") }
        },
        dismissButton = { TextButton(onClick = onClose) { Text("Cancelar") } },
    )
}

private fun permission(context: Context, song: Song, error: SecurityException): IntentSender = when {
    Build.VERSION.SDK_INT >= 30 -> MediaStore.createDeleteRequest(context.contentResolver, listOf(song.uri)).intentSender
    error is RecoverableSecurityException -> error.userAction.actionIntent.intentSender
    else -> throw error
}

private fun count(n: Int) = if (n == 1) "1 canción" else "$n canciones"

@Composable
private fun Muted(text: String) = Text(
    text,
    maxLines = 1,
    overflow = TextOverflow.Ellipsis,
    style = MaterialTheme.typography.bodySmall,
    color = MaterialTheme.colorScheme.onSurfaceVariant,
)
