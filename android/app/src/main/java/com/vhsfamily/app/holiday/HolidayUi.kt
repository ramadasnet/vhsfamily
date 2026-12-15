package com.vhsfamily.app.holiday

import android.Manifest
import android.content.ActivityNotFoundException
import android.net.Uri
import android.util.Size
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.outlined.ArrowCircleUp
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.MyLocation
import androidx.compose.material.icons.outlined.Photo
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.movie.CreateMovieRoute
import com.vhsfamily.app.ui.Brand
import com.vhsfamily.app.ui.CinemaBackground
import com.vhsfamily.app.ui.ErrorBanner
import com.vhsfamily.app.ui.Eyebrow
import com.vhsfamily.app.ui.GlassCard
import com.vhsfamily.app.ui.LocalPreviewImages
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.Mono
import com.vhsfamily.app.ui.Secondary
import com.vhsfamily.app.ui.SerifTitle
import com.vhsfamily.app.ui.Tape
import java.text.DateFormat
import java.util.Date

/** Shows the system permission dialogs the detector asks for, after the location disclosure Play requires; rendered once at the app root. */
@Composable
fun HolidayPermissionHost() {
    val holidays = VhsApplication.instance.holidays
    val request by holidays.permissionRequest.collectAsStateWithLifecycle()
    var launched by rememberSaveable { mutableLongStateOf(0L) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { holidays.permissionsAnswered(launched) }
    val launch = { current: HolidayPermissionRequest ->
        launched = current.id
        try {
            launcher.launch(current.permissions.toTypedArray())
        } catch (_: ActivityNotFoundException) {
            holidays.permissionsAnswered(current.id)
        }
    }
    val current = request?.takeIf { it.id != launched } ?: return
    val background = Manifest.permission.ACCESS_BACKGROUND_LOCATION in current.permissions
    if (!background && current.permissions.none { it in HolidayDetector.LOCATION }) {
        LaunchedEffect(current.id) { launch(current) }
        return
    }
    LocationDisclosure(background, onContinue = { launch(current) }, onNotNow = {
        launched = current.id
        holidays.permissionsAnswered(current.id)
    })
}

/** Prominent disclosure before each location request: what is collected, why, and that it runs in the background. */
@Composable
private fun LocationDisclosure(background: Boolean, onContinue: () -> Unit, onNotNow: () -> Unit) {
    Dialog(onDismissRequest = onNotNow, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        CinemaBackground {
            CompositionLocalProvider(LocalContentColor provides Color.White) {
                Box(Modifier.fillMaxSize().systemBarsPadding(), contentAlignment = Alignment.Center) {
                    Column(Modifier.verticalScroll(rememberScrollState()).padding(28.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                        Eyebrow(stringResource(R.string.holiday_reminders).uppercase(), Icons.Outlined.MyLocation)
                        Text(stringResource(R.string.location_disclosure_title), style = SerifTitle)
                        Text(stringResource(R.string.location_disclosure_body))
                        if (background) Text(stringResource(R.string.location_disclosure_background))
                        Text(stringResource(R.string.location_disclosure_privacy), color = Tape, style = MaterialTheme.typography.bodySmall)
                        Spacer(Modifier.height(4.dp))
                        Button(onClick = onContinue, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.location_disclosure_continue)) }
                        TextButton(onClick = onNotNow, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.holiday_not_now)) }
                    }
                }
            }
        }
    }
}

/** Trip sheet state; [media] is null while the gallery query runs, and [albumId] null means a new album named [albumName]. */
data class TripSheetUiState(
    val trip: HolidayTrip,
    val media: List<TripMedia>? = null,
    val selected: Set<Uri> = emptySet(),
    val albums: List<AlbumDTO> = emptyList(),
    val albumId: String? = null,
    val albumName: String = trip.suggestedName,
    val error: String? = null,
) {
    val destinationValid: Boolean get() = albumId != null || albumName.isNotBlank()
    val selectedMedia: List<TripMedia> get() = media.orEmpty().filter { it.uri in selected }
}

private data class MovieInput(val uris: List<Uri>, val name: String, val albumId: String?)

/** Full-screen trip sheet wired to the detector, the upload queue and the movie maker. Every way out marks the trip actioned. */
@Composable
fun TripSheetRoute(trip: HolidayTrip, onDismiss: () -> Unit) {
    val app = VhsApplication.instance
    val context = LocalContext.current
    var state by remember(trip.id) { mutableStateOf(TripSheetUiState(trip)) }
    var movie by remember(trip.id) { mutableStateOf<MovieInput?>(null) }
    val close = {
        app.holidays.markActioned(trip.id)
        onDismiss()
    }
    LaunchedEffect(trip.id) {
        val media = withContext(Dispatchers.IO) { HolidayMedia.items(context, trip.start, trip.end) }
        state = state.copy(media = media, selected = media.map { it.uri }.toSet())
    }
    LaunchedEffect(trip.id) {
        // Read state only after the request: the media effect may update it meanwhile.
        try {
            val albums = app.api.request<List<AlbumDTO>>("/api/albums")
            state = state.copy(albums = albums)
        } catch (failure: ApiException) {
            state = state.copy(error = failure.message)
        }
    }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        val input = movie
        if (input != null) {
            CreateMovieRoute(preselected = input.uris, suggestedAlbumName = input.name, suggestedAlbumId = input.albumId, onClose = {
                movie = null
                close()
            })
            return@Dialog
        }
        TripSheet(
            state = state,
            onToggle = { uri -> state = state.copy(selected = if (uri in state.selected) state.selected - uri else state.selected + uri) },
            onToggleAll = {
                val all = state.media.orEmpty().map { it.uri }.toSet()
                state = state.copy(selected = if (state.selected.size == all.size) emptySet() else all)
            },
            onAlbum = { state = state.copy(albumId = it) },
            onAlbumName = { state = state.copy(albumName = it.take(80)) },
            onUpload = {
                try {
                    app.uploads.enqueue(
                        uris = state.selectedMedia.filter { it.video }.map { it.uri },
                        albumId = state.albumId,
                        newAlbumName = if (state.albumId == null) state.albumName else null,
                    )
                    close()
                } catch (failure: ApiException) {
                    state = state.copy(error = failure.message)
                }
            },
            onMovie = {
                app.holidays.markActioned(trip.id)
                movie = MovieInput(state.selectedMedia.map { it.uri }, if (state.albumId == null) state.albumName else trip.suggestedName, state.albumId)
            },
            onNotNow = close,
        )
    }
}

/** Stateless trip sheet: the trip's memories preselected, an album destination, and upload or movie actions. */
@Composable
fun TripSheet(
    state: TripSheetUiState,
    onToggle: (Uri) -> Unit,
    onToggleAll: () -> Unit,
    onAlbum: (String?) -> Unit,
    onAlbumName: (String) -> Unit,
    onUpload: () -> Unit,
    onMovie: () -> Unit,
    onNotNow: () -> Unit,
) {
    val media = state.media.orEmpty()
    CinemaBackground {
        CompositionLocalProvider(LocalContentColor provides Color.White) {
            Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp)) {
                    TextButton(onClick = onNotNow, modifier = Modifier.align(Alignment.CenterStart)) { Text(stringResource(R.string.holiday_not_now)) }
                    Text(
                        stringResource(R.string.your_holiday), Modifier.align(Alignment.Center),
                        style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold,
                    )
                }
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(96.dp),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(22.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    fullWidth { Header(state, onToggleAll) }
                    items(media, key = { it.uri.toString() }) { item -> TripTile(item, item.uri in state.selected) { onToggle(item.uri) } }
                    fullWidth { Footer(state, onAlbum, onAlbumName, onUpload, onMovie) }
                }
            }
        }
    }
}

private fun LazyGridScope.fullWidth(content: @Composable () -> Unit) = item(span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun Header(state: TripSheetUiState, onToggleAll: () -> Unit) {
    val trip = state.trip
    val media = state.media.orEmpty()
    val format = DateFormat.getDateInstance(DateFormat.MEDIUM)
    Column(Modifier.padding(bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Eyebrow(stringResource(R.string.holiday_welcome_back), Icons.Outlined.MyLocation)
        Text(trip.place, style = SerifTitle)
        Text(stringResource(R.string.holiday_date_range, format.format(Date(trip.start)), format.format(Date(trip.end))), color = Secondary)
        Text(stringResource(R.string.holiday_intro), color = Tape)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(pluralStringResource(R.plurals.holiday_selected, state.selected.size, state.selected.size), style = Mono)
            Spacer(Modifier.weight(1f))
            if (media.isNotEmpty()) {
                FilledTonalButton(onClick = onToggleAll) {
                    Text(stringResource(if (state.selected.size == media.size) R.string.holiday_deselect_all else R.string.holiday_select_all))
                }
            }
        }
        if (state.media?.isEmpty() == true) Text(stringResource(R.string.holiday_no_memories), color = Secondary)
    }
}

@Composable
private fun TripTile(item: TripMedia, selected: Boolean, onToggle: () -> Unit) {
    val label = stringResource(if (item.video) R.string.holiday_trip_video else R.string.holiday_trip_photo)
    Box(
        Modifier
            .height(108.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Color.White.copy(alpha = 0.06f))
            .toggleable(value = selected, role = Role.Checkbox, onValueChange = { onToggle() })
            .semantics { contentDescription = label },
    ) {
        TripThumbnail(item.uri, Modifier.matchParentSize())
        Box(Modifier.align(Alignment.TopEnd).padding(7.dp).size(22.dp), contentAlignment = Alignment.Center) {
            if (selected) {
                Box(Modifier.size(14.dp).background(Color.White, CircleShape))
                Icon(Icons.Filled.CheckCircle, null, Modifier.matchParentSize(), tint = Brand)
            } else {
                Icon(Icons.Outlined.RadioButtonUnchecked, null, Modifier.matchParentSize(), tint = Color.White)
            }
        }
        if (item.video) Icon(Icons.Filled.Videocam, null, Modifier.align(Alignment.BottomStart).padding(7.dp).size(18.dp), tint = Color.White)
    }
}

/** MediaStore thumbnail; preview mode draws a placeholder tile instead of touching the ContentResolver. */
@Composable
private fun TripThumbnail(uri: Uri, modifier: Modifier) {
    if (LocalPreviewMode.current) {
        val sample = LocalPreviewImages.current[uri.toString()]
        if (sample != null) {
            Image(sample, null, modifier, contentScale = ContentScale.Crop)
            return
        }
        val hue = (uri.hashCode() * 47 and 0x7fffffff) % 360f
        Box(modifier.background(Brush.linearGradient(listOf(Color.hsv(hue, 0.35f, 0.55f), Color.hsv((hue + 40) % 360, 0.45f, 0.25f)))))
        return
    }
    val context = LocalContext.current
    val image by produceState<ImageBitmap?>(null, uri) {
        value = withContext(Dispatchers.IO) { runCatching { context.contentResolver.loadThumbnail(uri, Size(300, 300), null).asImageBitmap() }.getOrNull() }
    }
    Box(modifier, contentAlignment = Alignment.Center) {
        val bitmap = image
        if (bitmap != null) Image(bitmap, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        else Icon(Icons.Outlined.Photo, null, tint = Tape)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Footer(state: TripSheetUiState, onAlbum: (String?) -> Unit, onAlbumName: (String) -> Unit, onUpload: () -> Unit, onMovie: () -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    val selected = state.selectedMedia
    Column(Modifier.padding(top = 14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        GlassCard(shape = RoundedCornerShape(20.dp), padding = 18.dp) {
            ExposedDropdownMenuBox(expanded = expanded, onExpandedChange = { expanded = it }) {
                OutlinedTextField(
                    value = state.albums.firstOrNull { it.id == state.albumId }?.name ?: stringResource(R.string.new_album),
                    onValueChange = {},
                    readOnly = true,
                    label = { Text(stringResource(R.string.album)) },
                    trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded) },
                    modifier = Modifier.fillMaxWidth().menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable),
                )
                ExposedDropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                    DropdownMenuItem(text = { Text(stringResource(R.string.new_album)) }, onClick = {
                        onAlbum(null)
                        expanded = false
                    })
                    state.albums.forEach { album ->
                        DropdownMenuItem(text = { Text(album.name) }, onClick = {
                            onAlbum(album.id)
                            expanded = false
                        })
                    }
                }
            }
            if (state.albumId == null) {
                OutlinedTextField(
                    state.albumName, onAlbumName, Modifier.fillMaxWidth().padding(top = 14.dp),
                    label = { Text(stringResource(R.string.album_name)) }, singleLine = true,
                )
            }
        }
        state.error?.let { ErrorBanner(it) }
        Button(onClick = onUpload, enabled = state.destinationValid && selected.any { it.video }, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.ArrowCircleUp, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.holiday_upload_videos))
        }
        OutlinedButton(onClick = onMovie, enabled = state.destinationValid && selected.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.AutoAwesome, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.holiday_create_movie))
        }
        Text(stringResource(R.string.holiday_footer), style = MaterialTheme.typography.bodySmall, color = Secondary)
    }
}
