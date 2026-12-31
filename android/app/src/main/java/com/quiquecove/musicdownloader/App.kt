package com.quiquecove.musicdownloader

import android.app.Application
import com.quiquecove.musicdownloader.download.DownloadManager
import com.quiquecove.musicdownloader.download.NetworkMonitor
import com.quiquecove.musicdownloader.library.Library
import com.quiquecove.musicdownloader.source.DownloadSource
import com.quiquecove.musicdownloader.source.Sources
import com.quiquecove.musicdownloader.source.YouTubeMusicSearch
import com.quiquecove.musicdownloader.source.YtDlpEngine
import com.quiquecove.musicdownloader.source.YtDlpSource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/** Lo que dura lo mismo que la app. Se crea a mano: no hay tantas piezas como para inyectarlas. */
class App : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    lateinit var settings: Settings private set
    lateinit var engine: YtDlpEngine private set
    lateinit var library: Library private set
    lateinit var downloads: DownloadManager private set
    val search = YouTubeMusicSearch()

    /** Las fuentes de descarga, por orden de preferencia. yt-dlp va al final porque lo acepta todo. */
    val sources by lazy { Sources(listOf<DownloadSource>(YtDlpSource(engine))) }

    override fun onCreate() {
        super.onCreate()
        settings = Settings(this)
        engine = YtDlpEngine(this)
        library = Library(this, settings, scope)
        downloads = DownloadManager(this, sources, settings, NetworkMonitor(this), scope)
    }
}
