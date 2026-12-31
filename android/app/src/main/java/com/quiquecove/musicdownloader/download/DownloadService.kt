package com.quiquecove.musicdownloader.download

import android.app.ForegroundServiceStartNotAllowedException
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.quiquecove.musicdownloader.App
import com.quiquecove.musicdownloader.MainActivity
import com.quiquecove.musicdownloader.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Mantiene viva la app, con una notificación, mientras quede algo por descargar. */
class DownloadService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val downloads get() = (application as App).downloads

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        val notifications = getSystemService(NotificationManager::class.java)
        notifications.createNotificationChannel(
            NotificationChannel(CHANNEL, "Descargas", NotificationManager.IMPORTANCE_LOW),
        )
        scope.launch {
            combine(downloads.jobs, downloads.hold) { jobs, hold -> jobs to hold }.conflate().collect { (jobs, hold) ->
                if (jobs.none { it.pending }) {
                    ServiceCompat.stopForeground(this@DownloadService, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    stopSelf()
                } else {
                    notifications.notify(ID, notification(jobs, hold))
                    // Android descarta las notificaciones que cambian más a menudo.
                    delay(500)
                }
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            val type = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            ServiceCompat.startForeground(this, ID, notification(downloads.jobs.value, downloads.hold.value), type)
        } catch (e: IllegalStateException) {
            // Sin tiempo de segundo plano (6 h al día desde Android 15): sigue mientras la app esté abierta.
            Log.w(TAG, "No se pudo pasar a primer plano", e)
            stopSelf()
        }
        if (intent?.action == CANCEL) downloads.cancelPending()
        return START_NOT_STICKY
    }

    /** Android 15 corta los servicios de datos a las 6 horas. La cola queda guardada. */
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private fun notification(jobs: List<Job>, hold: Hold): Notification {
        val pending = jobs.filter { it.pending }
        val current = pending.firstOrNull { it.status == Status.RUNNING }
        val title = when (pending.size) {
            0 -> "Descargas terminadas"
            1 -> "Descargando 1 canción"
            else -> "Quedan ${pending.size} canciones"
        }
        val text = when (hold) {
            Hold.NO_CONNECTION -> "Esperando a que haya conexión"
            Hold.WAITING_WIFI -> "Esperando a que haya Wi‑Fi"
            Hold.NONE -> current?.track?.title
        }
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).setAction(MainActivity.OPEN_DOWNLOADS), PendingIntent.FLAG_IMMUTABLE,
        )
        val cancel = PendingIntent.getService(
            this, 1, Intent(this, DownloadService::class.java).setAction(CANCEL), PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, ((current?.progress ?: 0f) * 100).toInt(), current != null && current.progress == null)
            .addAction(0, "Cancelar", cancel)
            .build()
    }

    companion object {
        private const val TAG = "DownloadService"
        private const val CHANNEL = "downloads"
        private const val ID = 1
        private const val CANCEL = "cancel"

        fun start(context: Context) {
            try {
                ContextCompat.startForegroundService(context, Intent(context, DownloadService::class.java))
            } catch (e: IllegalStateException) {
                if (Build.VERSION.SDK_INT >= 31 && e !is ForegroundServiceStartNotAllowedException) throw e
                // La app no está a la vista: descargará igual mientras Android no la cierre.
                Log.w(TAG, "No se pudo arrancar el servicio", e)
            }
        }
    }
}
