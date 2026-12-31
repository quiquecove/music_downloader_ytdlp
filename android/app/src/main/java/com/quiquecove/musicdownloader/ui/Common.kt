package com.quiquecove.musicdownloader.ui

import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.util.LruCache
import android.util.Size
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext

/** "3:07" o "1:00:53". */
fun time(millis: Long): String {
    val s = millis / 1000
    return if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)
}

/** Miniatura de internet, con una nota mientras no hay imagen. */
@Composable
fun RemoteCover(url: String?, modifier: Modifier = Modifier) = CoverBox(modifier) {
    AsyncImage(url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
}

/** La portada que lleva dentro una canción del móvil. */
@Composable
fun SongCover(uri: Uri?, modifier: Modifier = Modifier, large: Boolean = false) {
    val context = LocalContext.current
    val bitmap by produceState(uri?.let { Covers.cached(it, large) }, uri, large) {
        value = uri?.let { Covers.load(context, it, large) }
    }
    CoverBox(modifier) {
        bitmap?.let {
            Image(it.asImageBitmap(), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        }
    }
}

@Composable
private fun CoverBox(modifier: Modifier, content: @Composable () -> Unit) = Box(
    modifier.clip(RoundedCornerShape(8.dp)).background(MaterialTheme.colorScheme.surfaceVariant),
    contentAlignment = Alignment.Center,
) {
    Icon(Icons.Note, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    content()
}

private object Covers {
    private const val SMALL = 160
    private const val LARGE = 800
    private val cache = object : LruCache<String, Bitmap>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    /** Al pasar la lista deprisa se piden decenas a la vez. */
    private val limit = Semaphore(4)

    private fun key(uri: Uri, large: Boolean) = "$uri#$large"

    fun cached(uri: Uri, large: Boolean): Bitmap? = cache.get(key(uri, large))

    suspend fun load(context: Context, uri: Uri, large: Boolean): Bitmap? = cached(uri, large) ?: limit.withPermit {
        withContext(Dispatchers.IO) {
            val side = if (large) LARGE else SMALL
            try {
                context.contentResolver.loadThumbnail(uri, Size(side, side), null).also { cache.put(key(uri, large), it) }
            } catch (_: IOException) {
                null // Sin portada, o la canción ya no está.
            } catch (_: SecurityException) {
                null // Sin permiso para una canción que no bajó la app.
            }
        }
    }
}

@Composable
fun EmptyMessage(icon: ImageVector, title: String, text: String, modifier: Modifier = Modifier) = Column(
    modifier.fillMaxSize().padding(32.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    Icon(icon, contentDescription = null, Modifier.size(48.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
    )
}

val COVER: Dp = 48.dp
