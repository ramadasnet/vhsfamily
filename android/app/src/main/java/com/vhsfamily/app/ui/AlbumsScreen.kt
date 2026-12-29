package com.vhsfamily.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.FlightLand
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.LocationOn
import androidx.compose.material.icons.outlined.RadioButtonChecked
import androidx.compose.material.icons.outlined.Upload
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.vhsfamily.app.R
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.holiday.HolidayUiState
import com.vhsfamily.app.upload.UploadJob

data class AlbumsState(val albums: List<AlbumDTO> = emptyList(), val loading: Boolean = true, val error: String? = null)

/** Primary Albums screen: inline upload banner, holiday prompt, home-base setup card and the album grid. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AlbumsScreen(
    state: AlbumsState,
    holidays: HolidayUiState,
    uploadJobs: List<UploadJob> = emptyList(),
    uploadStorageError: String? = null,
    onRefresh: () -> Unit,
    onAlbum: (AlbumDTO) -> Unit,
    onNewAlbum: () -> Unit,
    onOpenUploads: () -> Unit = {},
    onSettings: () -> Unit,
    onUseLocation: () -> Unit,
    onTrip: () -> Unit,
) {
    val hasFailedUpload = uploadJobs.any { !it.terminal && it.error != null } || uploadStorageError != null
    Scaffold(
        containerColor = Color.Transparent,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.tab_albums), fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    Image(painterResource(R.drawable.ic_brand_mark), stringResource(R.string.app_name), Modifier.padding(start = 16.dp, end = 12.dp).size(32.dp))
                },
                actions = {
                    if (uploadJobs.isNotEmpty() || uploadStorageError != null) {
                        IconButton(onClick = onOpenUploads) {
                            Icon(
                                Icons.Outlined.Upload,
                                stringResource(R.string.uploads_title),
                                tint = if (hasFailedUpload) MaterialTheme.colorScheme.error else Tape,
                            )
                        }
                    }
                    IconButton(onClick = onNewAlbum) { Icon(Icons.Outlined.Add, stringResource(R.string.new_album)) }
                    IconButton(onClick = onSettings) { Icon(Icons.Outlined.AccountCircle, stringResource(R.string.settings)) }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        PullToRefreshBox(isRefreshing = false, onRefresh = onRefresh, modifier = Modifier.padding(padding).fillMaxSize()) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(155.dp),
                contentPadding = PaddingValues(22.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                if (uploadJobs.any { !it.terminal } || uploadStorageError != null) {
                    full { UploadStatusBanner(uploadJobs, uploadStorageError, onClick = onOpenUploads) }
                }
                holidays.pendingTrip?.let { trip ->
                    full {
                        GlassCard(Modifier.clickable(onClick = onTrip), padding = 20.dp) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Outlined.FlightLand, null)
                                Text(stringResource(R.string.holiday_prompt_title), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(trip.place, fontFamily = FontFamily.Serif)
                            Spacer(Modifier.height(10.dp))
                            Text(stringResource(R.string.choose_memories), style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                if (holidays.homeName == null) {
                    full {
                        GlassCard(shape = RoundedCornerShape(22.dp), padding = 18.dp) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Outlined.Home, null)
                                Text(stringResource(R.string.home_base_title), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            }
                            Spacer(Modifier.height(12.dp))
                            Text(stringResource(R.string.home_base_subtitle), color = Secondary, style = MaterialTheme.typography.bodyMedium)
                            Spacer(Modifier.height(12.dp))
                            FilledTonalButton(onClick = onUseLocation, enabled = !holidays.locatingHome) {
                                Icon(Icons.Outlined.LocationOn, null, Modifier.size(18.dp))
                                Spacer(Modifier.size(8.dp))
                                Text(stringResource(R.string.use_current_location))
                            }
                            holidays.error?.let {
                                Spacer(Modifier.height(12.dp))
                                ErrorBanner(it)
                            }
                        }
                    }
                }
                full {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Eyebrow(stringResource(R.string.home_collection), Icons.Outlined.RadioButtonChecked)
                        Spacer(Modifier.weight(1f))
                        Text("${state.albums.size}", style = Mono, color = Secondary)
                    }
                }
                state.error?.let { error ->
                    full {
                        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            ErrorBanner(error)
                            FilledTonalButton(onClick = onRefresh) { Text(stringResource(R.string.try_again)) }
                        }
                    }
                }
                when {
                    state.loading -> full { Box(Modifier.fillMaxWidth().padding(80.dp), Alignment.Center) { CircularProgressIndicator() } }
                    state.albums.isEmpty() && state.error == null -> full {
                        Column {
                            CollectionEmpty(stringResource(R.string.albums_empty_title), stringResource(R.string.albums_empty_subtitle))
                            Button(onClick = onNewAlbum, Modifier.fillMaxWidth().height(52.dp)) {
                                Icon(Icons.Outlined.Add, null)
                                Spacer(Modifier.size(8.dp))
                                Text(stringResource(R.string.make_first_album))
                            }
                        }
                    }
                    else -> items(state.albums, key = { it.id }) { album -> AlbumCard(album) { onAlbum(album) } }
                }
            }
        }
    }
}

private fun LazyGridScope.full(content: @Composable () -> Unit) = item(span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun AlbumCard(album: AlbumDTO, onClick: () -> Unit) {
    Column(Modifier.clip(RoundedCornerShape(18.dp)).clickable(onClick = onClick)) {
        AuthenticatedImage(album.coverUrl, Modifier.fillMaxWidth().height(166.dp))
        Column(Modifier.fillMaxWidth().heightIn(min = 68.dp).background(Tape).padding(12.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(album.name, color = Color.Black, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
            Text(pluralStringResource(R.plurals.films_count, album.videoCount, album.videoCount), color = Color.Black.copy(alpha = 0.6f), style = MaterialTheme.typography.labelSmall)
        }
    }
}
