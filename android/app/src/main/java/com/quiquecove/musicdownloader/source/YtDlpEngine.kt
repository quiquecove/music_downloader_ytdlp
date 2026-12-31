package com.quiquecove.musicdownloader.source

import android.content.Context
import android.util.Log
import androidx.core.content.edit
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLException
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.supervisorScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * El yt-dlp que viaja dentro de la app, con su Python, ffmpeg y QuickJS.
 *
 * El que trae la librería es antiguo y las webs cambian a menudo, así que se actualiza solo antes
 * del primer uso y luego cada pocos días.
 */
class YtDlpEngine(private val context: Context) {
    private val prefs = context.getSharedPreferences("engine", Context.MODE_PRIVATE)
    private val lock = Mutex()

    /** Donde lo deja y lo busca la librería. */
    private val updater = YtDlpUpdater(
        File(context.noBackupFilesDir, "${YoutubeDL.baseName}/${YoutubeDL.ytdlpDirName}/${YoutubeDL.ytdlpBin}"),
    )
    private var initialized = false
    private var active = 0

    private val _version = MutableStateFlow<String?>(null)
    val version: StateFlow<String?> = _version

    /** Prepara yt-dlp y lo actualiza si toca. Si la actualización falla, sigue con el que haya. */
    private suspend fun acquire() = lock.withLock {
        prepare()
        val now = System.currentTimeMillis()
        val due = now - prefs.getLong(UPDATED, 0) > UPDATE_EVERY && now - prefs.getLong(TRIED, 0) > RETRY_AFTER
        // Nunca con otro yt-dlp en marcha: se le cambiaría el archivo a medias.
        if (due && active == 0) {
            try {
                update()
            } catch (e: IOException) {
                Log.w(TAG, "No se pudo actualizar yt-dlp", e)
            }
        }
        active++
    }

    private suspend fun prepare() = withContext(Dispatchers.IO) {
        if (!initialized) {
            try {
                YoutubeDL.getInstance().init(context)
                FFmpeg.getInstance().init(context)
            } catch (e: YoutubeDLException) {
                throw SourceException("No se ha podido preparar yt-dlp. ¿Queda espacio en el móvil?", e)
            }
            initialized = true
            _version.value = updater.version()
        }
    }

    private suspend fun update() = withContext(Dispatchers.IO) {
        prefs.edit { putLong(TRIED, System.currentTimeMillis()) }
        if (updater.update()) _version.value = updater.version()
        prefs.edit { putLong(UPDATED, System.currentTimeMillis()) }
    }

    /** Actualiza ahora, a petición del usuario. */
    suspend fun updateNow() = lock.withLock {
        if (active > 0) throw SourceException("Espera a que terminen las descargas para actualizar yt-dlp")
        prepare()
        try {
            update()
        } catch (e: IOException) {
            throw SourceException("No se ha podido actualizar yt-dlp. Comprueba la conexión", e)
        }
    }

    /** Ejecuta yt-dlp y devuelve su salida. Si se cancela la corrutina, mata el proceso. */
    suspend fun run(processId: String, url: String, args: List<String>, onLine: (String) -> Unit = {}): String {
        acquire()
        try {
            return supervisorScope {
                val process = async(Dispatchers.IO) {
                    val request = YoutubeDLRequest(url).addCommands(args)
                    YoutubeDL.getInstance().execute(request, processId) { _, _, line -> onLine(line) }.out
                }
                try {
                    process.await()
                } catch (e: CancellationException) {
                    withContext(NonCancellable) {
                        // En bucle por si se cancela justo antes de que arranque el proceso.
                        while (!process.isCompleted) {
                            YoutubeDL.getInstance().destroyProcessById(processId)
                            delay(100)
                        }
                    }
                    throw e
                } catch (e: YoutubeDL.CanceledException) {
                    throw SourceException("La descarga se ha interrumpido", e)
                } catch (e: YoutubeDLException) {
                    Log.w(TAG, "yt-dlp ha fallado", e)
                    throw SourceException(YtDlpParser.errorMessage(e.message.orEmpty()), e)
                }
            }
        } finally {
            withContext(NonCancellable) { lock.withLock { active-- } }
        }
    }

    private companion object {
        const val TAG = "YtDlpEngine"
        const val UPDATED = "updated"
        const val TRIED = "tried"
        val UPDATE_EVERY = TimeUnit.DAYS.toMillis(3)
        val RETRY_AFTER = TimeUnit.HOURS.toMillis(1)
    }
}
