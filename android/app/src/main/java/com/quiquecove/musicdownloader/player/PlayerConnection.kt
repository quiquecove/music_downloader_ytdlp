package com.quiquecove.musicdownloader.player

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.core.net.toUri
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import com.quiquecove.musicdownloader.library.Song
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.guava.await
import kotlinx.coroutines.launch

data class QueueItem(val uri: Uri, val title: String, val artist: String?)

data class PlayerState(
    val queue: List<QueueItem> = emptyList(),
    val index: Int = 0,
    val playing: Boolean = false,
    val shuffle: Boolean = false,
    /** [Player.REPEAT_MODE_OFF], `ALL` u `ONE`. */
    val repeat: Int = Player.REPEAT_MODE_OFF,
    val hasNext: Boolean = false,
    /** En milisegundos; 0 si aún no se sabe. */
    val duration: Long = 0,
    val error: String? = null,
) {
    val current get() = queue.getOrNull(index)
}

/** El mando a distancia de [PlaybackService] para las pantallas. */
class PlayerConnection(private val context: Context, private val scope: CoroutineScope) {
    private var controller: MediaController? = null

    private val _state = MutableStateFlow(PlayerState())
    val state: StateFlow<PlayerState> = _state

    private val _position = MutableStateFlow(0L)
    val position: StateFlow<Long> = _position

    init {
        scope.launch {
            val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
            val connected = MediaController.Builder(context, token).buildAsync().await()
            controller = connected
            connected.addListener(object : Player.Listener {
                override fun onEvents(player: Player, events: Player.Events) = publish(player, events)
            })
            publish(connected, null)
            while (true) {
                _position.value = connected.currentPosition
                delay(500)
            }
        }
    }

    private fun publish(player: Player, events: Player.Events?) {
        val old = _state.value
        val queue = if (events == null || events.contains(Player.EVENT_TIMELINE_CHANGED)) {
            (0 until player.mediaItemCount).map {
                val item = player.getMediaItemAt(it)
                QueueItem(
                    item.mediaId.toUri(),
                    item.mediaMetadata.title?.toString().orEmpty(),
                    item.mediaMetadata.artist?.toString(),
                )
            }
        } else {
            old.queue
        }
        _state.value = PlayerState(
            queue = queue,
            index = player.currentMediaItemIndex,
            playing = player.playWhenReady && player.playbackState != Player.STATE_ENDED && player.playerError == null,
            shuffle = player.shuffleModeEnabled,
            repeat = player.repeatMode,
            hasNext = player.hasNextMediaItem(),
            duration = player.duration.coerceAtLeast(0),
            error = player.playerError?.let(::describe),
        )
        _position.value = player.currentPosition
    }

    private fun describe(error: PlaybackException) = when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND -> "La canción ya no está en el móvil"
        else -> "No se puede reproducir esta canción"
    }

    fun play(songs: List<Song>, start: Int = 0, shuffle: Boolean = false) = control {
        shuffleModeEnabled = shuffle
        setMediaItems(songs.map(::item), if (shuffle) songs.indices.random() else start, 0)
        prepare()
        play()
    }

    fun addNext(song: Song) = control {
        addMediaItem(if (mediaItemCount == 0) 0 else currentMediaItemIndex + 1, item(song))
        prepare()
    }

    fun addLast(song: Song) = control {
        addMediaItem(item(song))
        prepare()
    }

    fun toggle() = control {
        if (playWhenReady && playbackState != Player.STATE_ENDED && playerError == null) {
            pause()
        } else {
            if (playbackState == Player.STATE_ENDED) seekToDefaultPosition()
            prepare()
            play()
        }
    }

    fun next() = control { seekToNextMediaItem() }

    /** Al principio de la canción va a la anterior; si no, la empieza otra vez. */
    fun previous() = control { seekToPrevious() }

    fun seek(position: Long) = control {
        seekTo(position)
        _position.value = position
    }

    fun jump(index: Int) = control {
        seekTo(index, 0)
        prepare()
        play()
    }

    fun removeAt(index: Int) = control { removeMediaItem(index) }

    /** Quita de la cola las canciones que se han borrado del móvil. */
    fun forget(uri: Uri) = control {
        for (i in mediaItemCount - 1 downTo 0) if (getMediaItemAt(i).mediaId == uri.toString()) removeMediaItem(i)
    }

    fun toggleShuffle() = control { shuffleModeEnabled = !shuffleModeEnabled }

    fun cycleRepeat() = control {
        repeatMode = when (repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun release() {
        controller?.release()
        controller = null
    }

    private fun control(action: MediaController.() -> Unit) {
        controller?.action()
    }

    private fun item(song: Song) = MediaItem.Builder()
        .setMediaId(song.uri.toString())
        .setMediaMetadata(
            MediaMetadata.Builder().setTitle(song.title).setArtist(song.artist).setAlbumTitle(song.album).build(),
        )
        .build()
}
