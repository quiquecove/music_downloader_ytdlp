package com.quiquecove.musicdownloader

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.quiquecove.musicdownloader.ui.AppScreen
import com.quiquecove.musicdownloader.ui.AppTheme
import com.quiquecove.musicdownloader.ui.AppViewModel
import com.quiquecove.musicdownloader.ui.Tab

class MainActivity : ComponentActivity() {
    private val model: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        // Al girar la pantalla se vuelve a crear con el mismo intent, que ya se atendió.
        if (savedInstanceState == null) handle(intent)
        setContent { AppTheme { AppScreen(model) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onStart() {
        super.onStart()
        (application as App).downloads.resume()
    }

    private fun handle(intent: Intent) {
        when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let(model::openShared)
            OPEN_DOWNLOADS -> model.show(Tab.DOWNLOADS)
            OPEN_PLAYER -> model.showPlayer(true)
        }
    }

    companion object {
        const val OPEN_DOWNLOADS = "com.quiquecove.musicdownloader.DOWNLOADS"
        const val OPEN_PLAYER = "com.quiquecove.musicdownloader.PLAYER"
    }
}
