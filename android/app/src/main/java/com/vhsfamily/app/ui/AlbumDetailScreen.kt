package com.vhsfamily.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.PhotoLibrary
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
import com.vhsfamily.app.R
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumDetail
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.upload.UploadJob
import java.util.Locale

data class AlbumDetailState(val detail: AlbumDetail? = null, val loading: Boolean = true, val error: String? = null, val queued: Boolean = false)

/** One album: cover, details, "Add media", album-scoped "Create highlights", inline upload banner, videos and photos. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AlbumDetailScreen(
    album: AlbumDTO,
    state: AlbumDetailState,
    uploadJobs: List<UploadJob> = emptyList(),
    uploadStorageError: String? = null,
    onBack: () -> Unit,
    onRefresh: () -> Unit,
    onAddMedia: () -> Unit,
    onCreateHighlights: () -> Unit = {},
    onOpenUploads: () -> Unit = {},
    onPlay: (VideoDTO) -> Unit,
    onViewPhoto: (VideoDTO) -> Unit = {},
) {
    val videos = state.detail?.videos
    val photos = state.detail?.photos.orEmpty()
    val hasReadyMedia = state.detail?.allMedia?.any { it.status == "ready" } == true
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
                        val videoCount = videos?.size ?: album.videoCount
                        val photoCount = photos.size
                        val summary = when {
                            videoCount > 0 && photoCount > 0 -> stringResource(
                                R.string.album_media_summary,
                                pluralStringResource(R.plurals.films_count, videoCount, videoCount),
                                pluralStringResource(R.plurals.photos_count, photoCount, photoCount),
                            )
                            photoCount > 0 -> pluralStringResource(R.plurals.photos_count, photoCount, photoCount)
                            else -> pluralStringResource(R.plurals.films_count, videoCount, videoCount)
                        }
                        Text(summary, style = Mono, color = Tape)
                    }
                }
                item {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = onAddMedia, modifier = Modifier.fillMaxWidth().height(52.dp)) {
                            Icon(Icons.Outlined.Add, null)
                            Spacer(Modifier.size(8.dp))
                            Text(stringResource(R.string.add_media))
                        }
                        FilledTonalButton(
                            onClick = onCreateHighlights,
                            enabled = hasReadyMedia,
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                        ) {
                            Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(18.dp))
                            Spacer(Modifier.size(8.dp))
                            Text(stringResource(R.string.create_highlights))
                        }
                        if (uploadJobs.any { !it.terminal } || uploadStorageError != null) {
                            UploadStatusBanner(uploadJobs, uploadStorageError, onClick = onOpenUploads)
                        } else if (state.queued) {
                            Row(
                                Modifier.clickable(onClick = onOpenUploads),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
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
                when {
                    state.loading -> item { Box(Modifier.fillMaxWidth(), Alignment.Center) { CircularProgressIndicator() } }
                    videos != null && videos.isEmpty() && photos.isEmpty() -> item {
                        GlassCard(padding = 30.dp) {
                            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                                Icon(Icons.Outlined.Movie, null, Modifier.size(40.dp), tint = Tape)
                                Text(stringResource(R.string.opening_scene), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Text(stringResource(R.string.opening_scene_subtitle), color = Secondary, textAlign = TextAlign.Center)
                            }
                        }
                    }
                    else -> {
                        if (!videos.isNullOrEmpty()) {
                            items(videos, key = { it.id }) { video -> VideoRow(video) { onPlay(video) } }
                        }
                        if (photos.isNotEmpty()) {
                            item {
                                Eyebrow(stringResource(R.string.album_photos_section), Icons.Outlined.PhotoLibrary)
                            }
                            items(photos.chunked(3), key = { row -> row.first().id }) { row ->
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    row.forEach { photo ->
                                        PhotoTile(photo, Modifier.weight(1f)) { onViewPhoto(photo) }
                                    }
                                    repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                                }
                            }
                        }
                    }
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

@Composable
private fun PhotoTile(photo: VideoDTO, modifier: Modifier, onView: () -> Unit) {
    val ready = photo.status == "ready"
    val label = stringResource(R.string.view_photo, photo.title)
    AuthenticatedImage(
        photo.thumbnailUrl ?: photo.streamUrl,
        modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(12.dp))
            .clickable(enabled = ready, onClick = onView)
            .alpha(if (ready) 1f else 0.5f)
            .semantics { contentDescription = label },
    )
}

private fun duration(seconds: Double): String {
    val total = seconds.toLong()
    return String.format(Locale.ROOT, "%d:%02d", total / 60, total % 60)
}
