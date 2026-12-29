package com.vhsfamily.app.ui

import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import coil3.compose.SubcomposeAsyncImage
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.VideoDTO

/** Full-screen playback of an album film, streamed with the bearer token and resumed from saved progress. */
@OptIn(UnstableApi::class)
@Composable
fun VideoPlayerDialog(video: VideoDTO, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val api = VhsApplication.instance.api
    val player = remember(video.id) {
        ExoPlayer.Builder(context).setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(api.authorizedHttp))).build().apply {
            val start = video.progress?.takeIf { !it.completed && it.positionSec > 1 }?.positionSec ?: 0.0
            setMediaItem(MediaItem.fromUri(api.resolve(video.streamUrl).toString()), (start * 1000).toLong())
            prepare()
            playWhenReady = true
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            AndroidView(
                factory = { PlayerView(it).apply { layoutParams = ViewGroup.LayoutParams(-1, -1); this.player = player } },
                modifier = Modifier.fillMaxSize(),
            )
            FilledTonalIconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(16.dp)) {
                Icon(Icons.Outlined.Close, stringResource(R.string.close))
            }
        }
    }
}

/** Full-screen viewer for an album photo, loaded with the bearer token. */
@Composable
fun PhotoViewerDialog(photo: VideoDTO, onDismiss: () -> Unit) {
    val api = VhsApplication.instance.api
    val url = remember(photo.streamUrl) { runCatching { api.resolve(photo.streamUrl).toString() }.getOrNull() }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black)) {
            SubcomposeAsyncImage(
                model = url,
                contentDescription = photo.title,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Fit,
            )
            FilledTonalIconButton(onClick = onDismiss, modifier = Modifier.align(Alignment.TopEnd).statusBarsPadding().padding(16.dp)) {
                Icon(Icons.Outlined.Close, stringResource(R.string.close))
            }
            Column(
                Modifier.align(Alignment.BottomStart).fillMaxWidth().background(Color.Black.copy(alpha = 0.55f)).navigationBarsPadding().padding(20.dp),
            ) {
                Text(photo.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold, color = Color.White)
                Text(photo.uploadedByName, style = MaterialTheme.typography.bodySmall, color = Secondary)
            }
        }
    }
}
