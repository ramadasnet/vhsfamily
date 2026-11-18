package net.ramadas.vhsfamily.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.SmartDisplay
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.data.AlbumDTO
import net.ramadas.vhsfamily.data.AlbumDetail
import net.ramadas.vhsfamily.data.VideoDTO
import java.util.Locale

data class AlbumDetailState(val detail: AlbumDetail? = null, val loading: Boolean = true, val error: String? = null, val queued: Boolean = false)

/** One album: cover, details, "Add videos" from the Photo Picker and the playable film list. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AlbumDetailScreen(
    album: AlbumDTO,
    state: AlbumDetailState,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onAddVideos: () -> Unit,
    onPlay: (VideoDTO) -> Unit,
) {
    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.album)) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.close)) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        PullToRefreshBox(isRefreshing = false, onRefresh = onRefresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyColumn(contentPadding = PaddingValues(22.dp), verticalArrangement = Arrangement.spacedBy(24.dp), modifier = Modifier.fillMaxSize()) {
                item {
                    Box {
                        AuthenticatedImage(album.coverUrl, Modifier.fillMaxWidth().height(224.dp).clip(RoundedCornerShape(24.dp)))
                        Row(
                            Modifier.align(Alignment.BottomStart).padding(16.dp).clip(RoundedCornerShape(50)).background(Color.Black.copy(alpha = 0.45f)).padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Icon(Icons.Outlined.SmartDisplay, null, Modifier.size(14.dp))
                            Text(stringResource(R.string.family_original), style = Eyebrow)
                        }
                    }
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(album.name, style = SerifTitle)
                        album.description?.takeIf { it.isNotEmpty() }?.let { Text(it, color = Secondary) }
                        val count = state.detail?.videos?.size ?: album.videoCount
                        Text(pluralStringResource(R.plurals.films_count, count, count), style = Mono, color = Tape)
                    }
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = onAddVideos, modifier = Modifier.fillMaxWidth().height(52.dp)) {
                            Icon(Icons.Outlined.Add, null)
                            Spacer(Modifier.size(8.dp))
                            Text(stringResource(R.string.add_videos))
                        }
                        if (state.queued) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Icon(Icons.Outlined.CheckCircle, null, tint = Tape, modifier = Modifier.size(18.dp))
                                Text(stringResource(R.string.added_to_uploads), color = Tape)
                            }
                        }
                        state.error?.let {
                            ErrorBanner(it)
                            FilledTonalButton(onClick = onRefresh) { Text(stringResource(R.string.try_again)) }
                        }
                    }
                }
                val videos = state.detail?.videos
                when {
                    state.loading -> item { Box(Modifier.fillMaxWidth(), Alignment.Center) { CircularProgressIndicator() } }
                    videos != null && videos.isEmpty() -> item {
                        GlassCard(padding = 30.dp) {
                            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                Icon(Icons.Outlined.Movie, null, Modifier.size(40.dp), tint = Tape)
                                Text(stringResource(R.string.opening_scene), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Text(stringResource(R.string.opening_scene_subtitle), color = Secondary, textAlign = TextAlign.Center)
                            }
                        }
                    }
                    videos != null -> items(videos, key = { it.id }) { video -> VideoRow(video) { onPlay(video) } }
                }
            }
        }
    }
}

@Composable
private fun VideoRow(video: VideoDTO, onPlay: () -> Unit) {
    val ready = video.status == "ready"
    val label = stringResource(R.string.play_video, video.title)
    Row(
        Modifier.fillMaxWidth().clickable(enabled = ready, onClick = onPlay).alpha(if (ready) 1f else 0.5f).semantics { contentDescription = label },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Box {
            AuthenticatedImage(video.thumbnailUrl, Modifier.size(132.dp, 82.dp).clip(RoundedCornerShape(12.dp)))
            video.durationSec?.let { seconds ->
                Text(
                    duration(seconds),
                    Modifier.align(Alignment.BottomEnd).padding(6.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.7f)).padding(horizontal = 6.dp, vertical = 2.dp),
                    style = Mono.copy(fontSize = 10.sp),
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text(video.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(video.uploadedByName, style = MaterialTheme.typography.labelMedium, color = Secondary, fontFamily = FontFamily.Default)
        }
        Icon(Icons.Outlined.PlayCircle, null, tint = Tape, modifier = Modifier.size(28.dp))
    }
}

private fun duration(seconds: Double): String {
    val total = seconds.toLong()
    return String.format(Locale.ROOT, "%d:%02d", total / 60, total % 60)
}
