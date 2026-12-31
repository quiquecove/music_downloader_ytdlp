package com.quiquecove.musicdownloader.download

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import com.quiquecove.musicdownloader.Settings
import com.quiquecove.musicdownloader.library.MusicStore
import com.quiquecove.musicdownloader.source.DownloadRequest
import com.quiquecove.musicdownloader.source.Preset
import com.quiquecove.musicdownloader.source.Progress
import com.quiquecove.musicdownloader.source.SourceException
import com.quiquecove.musicdownloader.source.Sources
import com.quiquecove.musicdownloader.source.Track
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job as CoroutineJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONException

/** Por qué está parada la cola, si lo está. */
enum class Hold { NONE, NO_CONNECTION, WAITING_WIFI }

/**
 * La cola de descargas. Todo su estado se toca desde el hilo principal ([scope]); lo pesado va
 * aparte. [DownloadService] solo mantiene viva la app mientras quede algo pendiente.
 */
class DownloadManager(
    private val context: Context,
    private val sources: Sources,
    settings: Settings,
    network: NetworkMonitor,
    private val scope: CoroutineScope,
) {
    private val file = AtomicFile(File(context.filesDir, "queue.json"))
    private val workRoot = File(context.cacheDir, "descargas")
    private val store = MusicStore(context)
    private val running = mutableMapOf<String, CoroutineJob>()

    private val _jobs = MutableStateFlow<List<Job>>(emptyList())
    val jobs: StateFlow<List<Job>> = _jobs

    /** Enlaces ya descargados, con la canción que dejaron. */
    private val _downloaded = MutableStateFlow<Map<String, String>>(emptyMap())
    val downloaded: StateFlow<Map<String, String>> = _downloaded

    val hold: StateFlow<Hold> = combine(network.connection, settings.data) { connection, s ->
        when {
            connection == Connection.NONE -> Hold.NO_CONNECTION
            connection == Connection.METERED && s.wifiOnly -> Hold.WAITING_WIFI
            else -> Hold.NONE
        }
    }.stateIn(scope, SharingStarted.Eagerly, Hold.NO_CONNECTION)

    init {
        load()
        scope.launch {
            hold.collect { hold ->
                // Al pasar de Wi‑Fi a datos se para lo que estaba bajando; sigue donde iba al volver.
                if (hold == Hold.WAITING_WIFI) running.keys.toList().forEach { stop(it, Status.QUEUED) }
                pump()
            }
        }
    }

    fun enqueue(tracks: List<Track>, preset: Preset, folder: String?, album: Boolean) {
        val waiting = _jobs.value.filter { it.pending }.map { it.track.url to it.folder }.toSet()
        val target = folder?.let(::sanitizeFolder)
        val new = tracks.filter { (it.url to target) !in waiting }.map {
            // Fuera de una playlist, el número no significa nada.
            val track = if (target == null) it.copy(index = null) else it
            Job(UUID.randomUUID().toString(), track, preset, target, album)
        }
        _jobs.update { it + new }
        save()
        resume()
    }

    /** Sigue con lo que quede. Hay que llamarlo con la app a la vista, porque arranca el servicio. */
    fun resume() {
        if (_jobs.value.any { it.pending }) DownloadService.start(context)
        pump()
    }

    fun retry(id: String) = retry { it.id == id }

    fun retryFailed() = retry { true }

    private fun retry(which: (Job) -> Boolean) {
        _jobs.update { list ->
            list.map {
                if (it.status == Status.FAILED && which(it)) it.copy(status = Status.QUEUED, error = null) else it
            }
        }
        save()
        resume()
    }

    /** Quita una descarga de la lista, parándola si hace falta. La canción ya bajada no se borra. */
    fun remove(id: String) {
        running.remove(id)?.cancel()
        _jobs.update { list -> list.filter { it.id != id } }
        save()
        cleanWork(id)
        pump()
    }

    fun cancelPending() = _jobs.value.filter { it.pending }.forEach { remove(it.id) }

    fun clearDone() {
        _jobs.update { list -> list.filter { it.status != Status.DONE } }
        save()
    }

    private fun stop(id: String, status: Status) {
        running.remove(id)?.cancel()
        change(id) { it.copy(status = status, progress = null, processing = false) }
    }

    private fun pump() {
        while (hold.value == Hold.NONE && running.size < PARALLEL) {
            val next = _jobs.value.firstOrNull { it.status == Status.QUEUED && it.id !in running } ?: return
            change(next.id) { it.copy(status = Status.RUNNING, progress = null, processing = false) }
            running[next.id] = scope.launch { process(next) }
        }
    }

    private suspend fun process(job: Job) {
        val result = try {
            val uri = withContext(Dispatchers.IO) {
                val work = File(workRoot, job.id)
                val request = DownloadRequest(job.track, job.preset, job.album)
                val song = sources.forUrl(job.track.url).download(request, work) { p ->
                    change(job.id) {
                        when (p) {
                            is Progress.Downloading -> it.copy(progress = p.fraction, processing = false)
                            Progress.Processing -> it.copy(processing = true)
                            is Progress.Info -> it.copy(
                                track = it.track.copy(
                                    title = p.title,
                                    artist = p.artist ?: it.track.artist,
                                    thumbnail = it.track.thumbnail ?: p.thumbnail,
                                ),
                            )
                        }
                    }
                }
                store.save(song, job.folder)
            }
            Result.success(uri.toString())
        } catch (e: CancellationException) {
            throw e
        } catch (e: SourceException) {
            Result.failure(e)
        } catch (e: IOException) {
            Log.w(TAG, "No se pudo guardar", e)
            Result.failure(SourceException("No se ha podido guardar la canción. ¿Queda espacio en el móvil?", e))
        } catch (e: Exception) {
            // Un fallo inesperado en una canción no puede tirar la cola entera.
            Log.e(TAG, "Fallo en la descarga", e)
            Result.failure(SourceException("Ha fallado: ${e.message ?: e.javaClass.simpleName}", e))
        }
        running.remove(job.id)
        result.onSuccess { uri ->
            _downloaded.update { it + (job.track.url to uri) }
            change(job.id) { it.copy(status = Status.DONE, processing = false, uri = uri) }
            cleanWork(job.id)
        }.onFailure { e ->
            change(job.id) { it.copy(status = Status.FAILED, processing = false, error = e.message) }
        }
        save()
        pump()
    }

    /** El progreso llega desde el hilo de yt-dlp, y puede hacerlo cuando la descarga ya no está. */
    private fun change(id: String, f: (Job) -> Job) =
        _jobs.update { list -> list.map { if (it.id == id) f(it) else it } }

    private fun cleanWork(id: String) {
        scope.launch(Dispatchers.IO) { File(workRoot, id).deleteRecursively() }
    }

    private fun load() {
        try {
            val saved = SavedQueue.fromJson(String(file.readFully()))
            _jobs.value = saved.jobs
            _downloaded.value = saved.downloaded
        } catch (_: IOException) {
            // Primera vez: no hay archivo.
        } catch (e: JSONException) {
            Log.w(TAG, "La cola guardada no se entiende", e)
        }
        // Restos de descargas que ya no están en la lista.
        val alive = _jobs.value.map { it.id }.toSet()
        scope.launch(Dispatchers.IO) {
            workRoot.listFiles()?.filter { it.name !in alive }?.forEach { it.deleteRecursively() }
        }
    }

    private fun save() {
        val json = SavedQueue(_jobs.value, _downloaded.value).toJson()
        scope.launch(saver) {
            try {
                val out = file.startWrite()
                try {
                    out.write(json.toByteArray())
                    file.finishWrite(out)
                } catch (e: IOException) {
                    file.failWrite(out)
                    throw e
                }
            } catch (e: IOException) {
                Log.w(TAG, "No se pudo guardar la cola", e)
            }
        }
    }

    /** De una en una, para que la última escritura sea la que queda. */
    private val saver = Dispatchers.IO.limitedParallelism(1)

    private companion object {
        const val TAG = "DownloadManager"

        /** Cada descarga lanza su Python: más de dos a la vez ahogan un móvil modesto. */
        const val PARALLEL = 2
    }
}
