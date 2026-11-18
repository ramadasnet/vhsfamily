package net.ramadas.vhsfamily.movie

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.VhsApplication
import net.ramadas.vhsfamily.data.AlbumDTO
import net.ramadas.vhsfamily.data.ApiException
import net.ramadas.vhsfamily.ui.Brand
import net.ramadas.vhsfamily.ui.ErrorBanner
import net.ramadas.vhsfamily.ui.Eyebrow
import net.ramadas.vhsfamily.ui.GlassCard
import net.ramadas.vhsfamily.ui.LocalPreviewMode
import net.ramadas.vhsfamily.ui.Mono
import net.ramadas.vhsfamily.ui.Secondary
import net.ramadas.vhsfamily.ui.SerifTitle
import net.ramadas.vhsfamily.ui.Tape
import net.ramadas.vhsfamily.ui.TapeArtwork
import java.io.File
import kotlin.math.roundToInt

/** Create tab and trip "Create a movie" flow; [onClose] adds a close button when shown full-screen. */
@Composable
fun CreateMovieRoute(
    preselected: List<Uri> = emptyList(),
    suggestedAlbumName: String? = null,
    suggestedAlbumId: String? = null,
    onSettings: () -> Unit = {},
    onClose: (() -> Unit)? = null,
) {
    val app = VhsApplication.instance
    val movies = app.movies
    val state by movies.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var albums by remember { mutableStateOf<List<AlbumDTO>?>(null) }
    var albumId by remember { mutableStateOf("") }
    var newAlbumName by remember { mutableStateOf(suggestedAlbumName.orEmpty()) }
    LaunchedEffect(preselected) { if (preselected.isNotEmpty()) movies.select(preselected) }
    val view = LocalView.current
    val creating = state.stage != null
    DisposableEffect(creating) {
        view.keepScreenOn = creating
        onDispose { view.keepScreenOn = false }
    }
    // The Photo Picker shows on-device and Google Photos cloud media without a media permission.
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        if (uris.isNotEmpty()) movies.select(uris)
    }
    CreateMovieScreen(
        state,
        onChoose = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
        onMood = movies::setMood,
        onLength = movies::setLength,
        onMake = { movies.create(suggestedAlbumName, suggestedAlbumId) },
        onCancel = movies::cancel,
        onTitle = movies::setTitle,
        onUpload = {
            scope.launch {
                try {
                    val list = app.api.request<List<AlbumDTO>>("/api/albums")
                    val suggestedId = movies.suggestedAlbumId?.takeIf { id -> list.any { it.id == id } }
                    albumId = suggestedId ?: if (movies.suggestedAlbumName == null) list.firstOrNull()?.id.orEmpty() else ""
                    if (newAlbumName.isEmpty()) newAlbumName = movies.suggestedAlbumName.orEmpty()
                    albums = list
                } catch (error: ApiException) {
                    movies.setError(error.message)
                }
            }
        },
        onSave = movies::save,
        onAnother = movies::reset,
        onSettings = onSettings,
        onClose = onClose,
    )
    albums?.let { choices ->
        MovieAlbumSheet(
            choices, albumId, newAlbumName, state.error,
            onAlbum = { albumId = it },
            onName = { newAlbumName = it.take(80) },
            onUpload = {
                val movie = state.movie ?: return@MovieAlbumSheet
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) {
                            app.uploads.enqueue(
                                localFiles = listOf(movie),
                                albumId = albumId.ifEmpty { null },
                                newAlbumName = if (albumId.isEmpty()) newAlbumName else null,
                                title = state.title.trim(),
                            )
                        }
                        movies.markQueued()
                        albums = null
                    } catch (error: ApiException) {
                        movies.setError(error.message)
                    }
                }
            },
            onDismiss = { albums = null },
        )
    }
}

/** Stateless Create screen: setup, progress or result depending on [state]. */
@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateMovieScreen(
    state: CreateMovieUiState,
    onChoose: () -> Unit,
    onMood: (MovieMood) -> Unit,
    onLength: (Int) -> Unit,
    onMake: () -> Unit,
    onCancel: () -> Unit,
    onTitle: (String) -> Unit,
    onUpload: () -> Unit,
    onSave: () -> Unit,
    onAnother: () -> Unit,
    onSettings: () -> Unit,
    onClose: (() -> Unit)? = null,
) {
    Scaffold(
        containerColor = Color.Transparent,
        contentColor = MaterialTheme.colorScheme.onBackground,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.tab_create), fontWeight = FontWeight.Bold) },
                navigationIcon = { onClose?.let { IconButton(onClick = it) { Icon(Icons.Outlined.Close, stringResource(R.string.close)) } } },
                actions = { IconButton(onClick = onSettings) { Icon(Icons.Outlined.AccountCircle, stringResource(R.string.settings)) } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(rememberScrollState()).padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(26.dp),
        ) {
            Eyebrow(stringResource(R.string.movie_directors_cut), Icons.Outlined.AutoAwesome)
            val movie = state.movie
            when {
                state.stage != null -> ProgressSection(state.stage, state.progress, onCancel)
                movie != null -> ResultSection(state, movie, onTitle, onUpload, onSave, onAnother)
                else -> SetupSection(state, onChoose, onMood, onLength, onMake)
            }
            state.error?.let { ErrorBanner(it) }
        }
    }
}

@Composable
private fun SetupSection(state: CreateMovieUiState, onChoose: () -> Unit, onMood: (MovieMood) -> Unit, onLength: (Int) -> Unit, onMake: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(24.dp)) {
        TapeArtwork(Modifier.fillMaxWidth().height(220.dp).clip(RoundedCornerShape(24.dp)), large = true)
        Text(stringResource(R.string.movie_headline), style = SerifTitle)
        Text(stringResource(R.string.movie_explainer), color = Secondary)
        OutlinedButton(onClick = onChoose, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.PhotoLibrary, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(if (state.selection.isEmpty()) R.string.choose_memories else R.string.movie_change_selection), Modifier.padding(vertical = 8.dp))
        }
        if (state.selection.isNotEmpty()) {
            Text(pluralStringResource(R.plurals.movie_memories_selected, state.selection.size, state.selection.size), style = Mono, color = Tape)
        }
        Text(stringResource(R.string.movie_set_the_mood), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            MovieMood.entries.forEach { option ->
                FilterChip(
                    selected = state.mood == option,
                    onClick = { onMood(option) },
                    label = { Text(stringResource(option.label), fontWeight = FontWeight.Bold) },
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Brand, selectedLabelColor = Color.White),
                )
            }
        }
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            listOf(30, 60, 90).forEachIndexed { index, seconds ->
                SegmentedButton(
                    selected = state.length == seconds,
                    onClick = { onLength(seconds) },
                    shape = SegmentedButtonDefaults.itemShape(index, 3),
                    label = { Text(stringResource(R.string.movie_length_seconds, seconds)) },
                )
            }
        }
        Text(stringResource(R.string.movie_short_selection), style = MaterialTheme.typography.bodySmall, color = Secondary)
        Button(onClick = onMake, enabled = state.selection.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.AutoFixHigh, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.movie_make), Modifier.padding(vertical = 8.dp))
        }
    }
}

@Composable
private fun ProgressSection(stage: MovieStage, progress: Double, onCancel: () -> Unit) {
    GlassCard(shape = RoundedCornerShape(26.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(28.dp)) {
            TapeArtwork(Modifier.fillMaxWidth().height(240.dp).clip(RoundedCornerShape(24.dp)), large = true)
            Text(stringResource(stage.label), style = SerifTitle)
            Text(stringResource(R.string.movie_family_classic), color = Tape)
            LinearProgressIndicator(progress = { progress.toFloat() }, Modifier.fillMaxWidth(), color = Brand)
            Text("${(progress * 100).roundToInt()}%", style = Mono)
            Text(stringResource(R.string.movie_keep_open), style = MaterialTheme.typography.bodyMedium, color = Secondary)
            OutlinedButton(onClick = onCancel) {
                Icon(Icons.Outlined.Close, null, Modifier.size(18.dp))
                Spacer(Modifier.size(6.dp))
                Text(stringResource(R.string.cancel))
            }
        }
    }
}

@Composable
private fun ResultSection(state: CreateMovieUiState, movie: File, onTitle: (String) -> Unit, onUpload: () -> Unit, onSave: () -> Unit, onAnother: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
        MoviePreview(movie, Modifier.fillMaxWidth().height(270.dp).clip(RoundedCornerShape(22.dp)))
        Text(stringResource(R.string.movie_premiere), style = SerifTitle)
        OutlinedTextField(state.title, onTitle, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.movie_title)) }, singleLine = true)
        Button(onClick = onUpload, enabled = state.title.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.Upload, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.movie_upload_to_album))
        }
        if (state.queued) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.CheckCircle, null, tint = Tape)
                Text(stringResource(R.string.added_to_uploads), color = Tape)
            }
        }
        OutlinedButton(onClick = onSave, enabled = !state.saving && !state.saved, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.Download, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(if (state.saved) R.string.movie_saved_to_device else R.string.movie_save_to_device))
        }
        OutlinedButton(onClick = onAnother, enabled = !state.saving, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.Replay, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.movie_make_another))
        }
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun MoviePreview(movie: File, modifier: Modifier) {
    if (LocalPreviewMode.current) {
        TapeArtwork(modifier, large = true)
        return
    }
    val context = LocalContext.current
    val player = remember(movie) {
        ExoPlayer.Builder(context).build().apply {
            setMediaItem(MediaItem.fromUri(Uri.fromFile(movie)))
            prepare()
        }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    AndroidView(factory = { PlayerView(it).apply { this.player = player } }, modifier = modifier)
}

/** "Give it a home": pick an album or name a new one (id ""), then queue the upload. */
@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MovieAlbumSheet(
    albums: List<AlbumDTO>,
    albumId: String,
    newAlbumName: String,
    error: String?,
    onAlbum: (String) -> Unit,
    onName: (String) -> Unit,
    onUpload: () -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier.padding(horizontal = 22.dp).navigationBarsPadding().imePadding().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) }
                Text(stringResource(R.string.movie_give_it_a_home), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            }
            Text(stringResource(R.string.album), style = MaterialTheme.typography.labelLarge, color = Secondary)
            AlbumOption(stringResource(R.string.new_album), albumId.isEmpty()) { onAlbum("") }
            albums.forEach { album -> AlbumOption(album.name, albumId == album.id) { onAlbum(album.id) } }
            if (albumId.isEmpty()) {
                OutlinedTextField(newAlbumName, onName, Modifier.fillMaxWidth(), label = { Text(stringResource(R.string.album_name)) }, singleLine = true)
            }
            error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(
                onClick = onUpload,
                enabled = albumId.isNotEmpty() || newAlbumName.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.movie_upload_to_album)) }
            Spacer(Modifier.size(12.dp))
        }
    }
}

@Composable
private fun AlbumOption(name: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().selectable(selected, onClick = onClick, role = Role.RadioButton).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null)
        Spacer(Modifier.size(12.dp))
        Text(name)
    }
}
