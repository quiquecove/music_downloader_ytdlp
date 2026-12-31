package com.quiquecove.musicdownloader.ui

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.quiquecove.musicdownloader.BuildConfig
import com.quiquecove.musicdownloader.source.Preset

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(model: AppViewModel, onClose: () -> Unit) = ModalBottomSheet(onDismissRequest = onClose) {
    val settings by model.settings.data.collectAsStateWithLifecycle()
    val version by model.engine.version.collectAsStateWithLifecycle()
    val engineMessage by model.engineMessage.collectAsStateWithLifecycle()
    val music = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        model.settings.update { it.copy(allMusic = granted) }
        model.library.refresh()
    }

    Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp)) {
        Heading("Formato")
        for (preset in Preset.entries) {
            Row(
                Modifier.fillMaxWidth().selectable(preset == settings.preset, role = Role.RadioButton) {
                    model.settings.update { it.copy(preset = preset) }
                }.padding(vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = preset == settings.preset, onClick = null)
                Labels(preset.label, preset.description, Modifier.padding(start = 12.dp))
            }
        }

        Heading("Descargas y biblioteca")
        Toggle("Descargar solo por Wi‑Fi", "Con datos móviles, la cola espera", settings.wifiOnly) { on ->
            model.settings.update { it.copy(wifiOnly = on) }
        }
        Toggle("Toda la música del móvil", "En la biblioteca, no solo la que baja la app", settings.allMusic) { on ->
            if (on) {
                music.launch(
                    if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE,
                )
            } else {
                model.settings.update { it.copy(allMusic = false) }
            }
        }

        Heading("yt-dlp")
        Row(verticalAlignment = Alignment.CenterVertically) {
            Labels(
                version?.let { "Versión $it" } ?: "Se prepara con la primera descarga",
                engineMessage ?: "Se actualiza solo cada pocos días. Si las descargas fallan, prueba a actualizarlo.",
                Modifier.weight(1f),
            )
            TextButton(onClick = model::updateEngine) { Text("Actualizar") }
        }

        Text(
            "Music Downloader ${BuildConfig.VERSION_NAME}",
            Modifier.padding(top = 24.dp),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun Heading(text: String) = Text(
    text,
    Modifier.padding(top = 16.dp, bottom = 4.dp),
    style = MaterialTheme.typography.titleSmall,
    color = MaterialTheme.colorScheme.primary,
)

@Composable
private fun Labels(title: String, text: String, modifier: Modifier = Modifier) = Column(modifier) {
    Text(title)
    Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Toggle(title: String, text: String, on: Boolean, onChange: (Boolean) -> Unit) = Row(
    Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = onChange).padding(vertical = 8.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Labels(title, text, Modifier.weight(1f).padding(end = 12.dp))
    Switch(checked = on, onCheckedChange = null)
}
