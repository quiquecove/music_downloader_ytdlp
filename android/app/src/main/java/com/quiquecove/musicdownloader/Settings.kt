package com.quiquecove.musicdownloader

import android.content.Context
import androidx.core.content.edit
import com.quiquecove.musicdownloader.source.Preset
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Preferencias que se recuerdan entre sesiones. */
data class SettingsData(
    val preset: Preset = Preset.COMPATIBLE,
    /** Descargar solo por Wi‑Fi, para no gastar datos. */
    val wifiOnly: Boolean = true,
    /** Enseñar toda la música del móvil, no solo la que ha bajado la app. */
    val allMusic: Boolean = false,
)

class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val _data = MutableStateFlow(
        SettingsData(
            preset = Preset.entries.firstOrNull { it.name == prefs.getString("preset", null) } ?: Preset.COMPATIBLE,
            wifiOnly = prefs.getBoolean("wifiOnly", true),
            allMusic = prefs.getBoolean("allMusic", false),
        ),
    )
    val data: StateFlow<SettingsData> = _data

    fun update(change: (SettingsData) -> SettingsData) {
        val new = change(_data.value)
        _data.value = new
        prefs.edit {
            putString("preset", new.preset.name)
            putBoolean("wifiOnly", new.wifiOnly)
            putBoolean("allMusic", new.allMusic)
        }
    }
}
