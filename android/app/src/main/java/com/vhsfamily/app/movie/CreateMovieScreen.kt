package com.vhsfamily.app.movie

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudDownload
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.MediaItem
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumMediaAvailability
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.ui.Brand
import com.vhsfamily.app.ui.ErrorBanner
import com.vhsfamily.app.ui.Eyebrow
import com.vhsfamily.app.ui.GlassCard
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.Mono
import com.vhsfamily.app.ui.Secondary
import com.vhsfamily.app.ui.SerifTitle
import com.vhsfamily.app.ui.Tape
import com.vhsfamily.app.ui.TapeArtwork
import java.io.File
import kotlin.math.roundToInt

/** Album-scoped highlights movie creator: uses media already on-device by default, with optional download for missing items. */
@Composable
fun CreateMovieRoute(
    album: AlbumDTO,
    media: List<VideoDTO>,
    onClose: () -> Unit,
    onSaved: () -> Unit = {},
) {
    val app = VhsApplication.instance
    val movies = app.movies
    val baseState by movies.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()

    var availability by remember(album.id) { mutableStateOf(AlbumMediaAvailability()) }
    var checkingMedia by remember(album.id) { mutableStateOf(true) }
    var downloadJob by remember(album.id) { mutableStateOf<Job?>(null) }
    var downloadedCount by remember(album.id) { mutableIntStateOf(0) }
    var downloadTotal by remember(album.id) { mutableIntStateOf(0) }
    var downloadProgress by remember(album.id) { mutableDoubleStateOf(0.0) }
    var downloadError by remember(album.id) { mutableStateOf<String?>(null) }

    val refreshAvailability: suspend () -> Unit = {
        checkingMedia = true
        availability = app.albumMedia.resolve(media)
        checkingMedia = false
    }

    LaunchedEffect(album.id, media) {
        refreshAvailability()
    }

    DisposableEffect(album.id) {
        onDispose { downloadJob?.cancel() }
    }

    val view = LocalView.current
    val keepAwake = baseState.stage != null || downloadJob != null
    DisposableEffect(keepAwake) {
        view.keepScreenOn = keepAwake
        onDispose { view.keepScreenOn = false }
    }

    val albumState = baseState.forAlbum(album.id, album.name)
    val uiState = albumState.copy(
        onDeviceCount = availability.onDeviceCount,
        missingCount = availability.missingCount,
        checkingMedia = checkingMedia,
        downloading = downloadJob != null,
        downloadedCount = downloadedCount,
        downloadTotal = downloadTotal,
        downloadProgress = downloadProgress,
        error = downloadError ?: albumState.error,
    )

    val cloud = remember(album.id) { CloudHighlights(app, app.api, app.scope, album.id, onSaved) }
    val cloudState by cloud.state.collectAsStateWithLifecycle()
    LifecycleStartEffect(cloud) {
        val watching = lifecycleScope.launch { cloud.watch() }
        onStopOrDispose { watching.cancel() }
    }
    // The phone makes the film unless the member chooses the cloud, or a cloud film is already there.
    var inCloud by remember(album.id) { mutableStateOf<Boolean?>(null) }
    val cloudFilm = cloudState.album?.shown?.any { it.state != "failed" } == true
    LaunchedEffect(cloudFilm) { if (cloudFilm && inCloud == null) inCloud = true }
    val musicPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri -> uri?.let(cloud::uploadMusic) }
    val cloudActions = remember(cloud) {
        CloudActions(
            onForm = cloud::change, onSubmit = cloud::submit, onBack = { cloud.back() },
            onStop = cloud::stop, onSave = cloud::save, onChange = cloud::edit, onRemove = cloud::remove,
            onPrivacy = cloud::openPrivacy, onPeople = cloud::setPeople, onAi = cloud::setAi, onReloadConsent = cloud::loadConsentText,
            onSavePrivacy = cloud::savePrivacy, onWithdraw = cloud::withdraw,
            onReloadMusic = cloud::loadMusic, onRights = cloud::setRights, onPickMusic = { musicPicker.launch(arrayOf("audio/*")) }, onRemoveMusic = cloud::removeMusic,
        )
    }
    val showCloud = cloudState.offered && inCloud == true
    BackHandler(showCloud && cloudState.step != CloudStep.Films) { cloud.back() }

    CreateMovieScreen(
        cloud = if (cloudState.offered) {
            CloudPlace(showCloud, cloudState.step, onSelect = { inCloud = it }) { CloudHighlightsContent(album.name, media, cloudState, cloudActions) }
        } else null,
        footer = { if (cloudState.album != null && !cloudState.offered) CloudConsentFooter(cloudState, cloud::withdraw) },
        state = uiState,
        onDownloadMissing = {
            if (downloadJob != null || availability.missing.isEmpty()) return@CreateMovieScreen
            downloadError = null
            val missing = availability.missing
            downloadedCount = 0
            downloadTotal = missing.size
            downloadProgress = 0.0
            downloadJob = scope.launch {
                try {
                    app.albumMedia.downloadMissing(missing) { completed, total, fraction ->
                        downloadedCount = completed
                        downloadTotal = total
                        downloadProgress = fraction
                    }
                } catch (error: Exception) {
                    if (error !is CancellationException) {
                        downloadError = app.movieError(error, R.string.movie_error_download)
                    }
                } finally {
                    downloadJob = null
                    scope.launch { refreshAvailability() }
                }
            }
        },
        onCancelDownload = { downloadJob?.cancel() },
        onMood = movies::setMood,
        onLength = movies::setLength,
        onMake = {
            downloadError = null
            movies.create(album.id, album.name, availability.sources)
        },
        onCancel = movies::cancel,
        onTitle = movies::setTitle,
        onUpload = movies::upload,
        onSave = movies::save,
        onAnother = movies::reset,
        onClose = { if (!showCloud || !cloud.back()) onClose() },
    )
}

/** The choice between this phone and the cloud, and what the cloud side shows. Only there while the server offers it. */
class CloudPlace(val selected: Boolean, val step: CloudStep, val onSelect: (Boolean) -> Unit, val content: @Composable () -> Unit)

/** Stateless album highlights screen: setup (with on-device/missing media status), progress, or result. */
@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CreateMovieScreen(
    state: CreateMovieUiState,
    onDownloadMissing: () -> Unit,
    onCancelDownload: () -> Unit,
    onMood: (MovieMood) -> Unit,
    onLength: (Int) -> Unit,
    onMake: () -> Unit,
    onCancel: () -> Unit,
    onTitle: (String) -> Unit,
    onUpload: () -> Unit,
    onSave: () -> Unit,
    onAnother: () -> Unit,
    onClose: () -> Unit,
    cloud: CloudPlace? = null,
    footer: @Composable () -> Unit = {},
) {
    val scroll = rememberScrollState()
    LaunchedEffect(cloud?.selected, cloud?.step) { scroll.scrollTo(0) }
    Scaffold(
        containerColor = Color.Transparent,
        contentColor = MaterialTheme.colorScheme.onBackground,
        topBar = {
            TopAppBar(
                title = { Text(stringResource(R.string.create_highlights), fontWeight = FontWeight.Bold) },
                navigationIcon = {
                    IconButton(onClick = onClose) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, stringResource(R.string.close))
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = Color.Transparent),
            )
        },
    ) { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().verticalScroll(scroll).padding(22.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            Eyebrow(stringResource(R.string.movie_directors_cut), Icons.Outlined.AutoAwesome)
            if (cloud != null && cloud.step == CloudStep.Films) PlacePicker(cloud)
            if (cloud?.selected == true) {
                cloud.content()
                return@Column
            }
            val movie = state.movie
            when {
                state.stage != null -> ProgressSection(state.stage, state.progress, onCancel)
                movie != null -> ResultSection(state, movie, onTitle, onUpload, onSave, onAnother)
                else -> SetupSection(state, onDownloadMissing, onCancelDownload, onMood, onLength, onMake)
            }
            state.error?.let { ErrorBanner(it) }
            footer()
        }
    }
}

@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PlacePicker(cloud: CloudPlace) {
    val label = stringResource(R.string.cloud_where)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().semantics { contentDescription = label }) {
        listOf(R.string.cloud_on_phone, R.string.cloud_in_cloud).forEachIndexed { index, text ->
            SegmentedButton(
                selected = cloud.selected == (index == 1),
                onClick = { cloud.onSelect(index == 1) },
                shape = SegmentedButtonDefaults.itemShape(index, 2),
                label = { Text(stringResource(text)) },
            )
        }
    }
}

@Composable
internal fun MoodPicker(mood: MovieMood, onMood: (MovieMood) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        MovieMood.entries.forEach { option ->
            FilterChip(
                selected = mood == option,
                onClick = { onMood(option) },
                label = { Text(stringResource(option.label), fontWeight = FontWeight.Bold) },
                colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Brand, selectedLabelColor = Color.White),
            )
        }
    }
}

@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun LengthPicker(length: Int, onLength: (Int) -> Unit) {
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        listOf(30, 60, 90).forEachIndexed { index, seconds ->
            SegmentedButton(
                selected = length == seconds,
                onClick = { onLength(seconds) },
                shape = SegmentedButtonDefaults.itemShape(index, 3),
                label = { Text(stringResource(R.string.movie_length_seconds, seconds)) },
            )
        }
    }
}

@Composable
private fun SetupSection(
    state: CreateMovieUiState,
    onDownloadMissing: () -> Unit,
    onCancelDownload: () -> Unit,
    onMood: (MovieMood) -> Unit,
    onLength: (Int) -> Unit,
    onMake: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
        TapeArtwork(Modifier.fillMaxWidth().height(200.dp).clip(RoundedCornerShape(24.dp)), large = true)
        if (state.albumName.isNotEmpty()) {
            Text(state.albumName, style = SerifTitle)
        } else {
            Text(stringResource(R.string.movie_headline), style = SerifTitle)
        }
        Text(stringResource(R.string.movie_album_explainer), color = Secondary)

        MediaAvailabilityCard(state, onDownloadMissing, onCancelDownload)

        Text(stringResource(R.string.movie_set_the_mood), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
        MoodPicker(state.mood, onMood)
        LengthPicker(state.length, onLength)
        Text(stringResource(R.string.movie_short_selection), style = MaterialTheme.typography.bodySmall, color = Secondary)
        Button(
            onClick = onMake,
            enabled = state.onDeviceCount > 0 && !state.downloading && !state.checkingMedia && state.busyAlbum == null,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Icon(Icons.Outlined.AutoFixHigh, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(stringResource(R.string.movie_make), Modifier.padding(vertical = 8.dp))
        }
        state.busyAlbum?.let { Text(stringResource(R.string.movie_busy_other_album, it), style = MaterialTheme.typography.bodySmall, color = Secondary) }
    }
}

@Composable
private fun MediaAvailabilityCard(
    state: CreateMovieUiState,
    onDownloadMissing: () -> Unit,
    onCancelDownload: () -> Unit,
) {
    GlassCard(shape = RoundedCornerShape(20.dp), padding = 18.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when {
                state.checkingMedia -> {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                        Text(stringResource(R.string.movie_checking_media), color = Secondary)
                    }
                }
                state.downloading -> {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            stringResource(R.string.movie_downloading_progress, state.downloadedCount, state.downloadTotal),
                            Modifier.weight(1f),
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Text("${(state.downloadProgress * 100).roundToInt()}%", style = Mono, color = Tape)
                    }
                    LinearProgressIndicator(progress = { state.downloadProgress.toFloat() }, Modifier.fillMaxWidth(), color = Brand)
                    OutlinedButton(onClick = onCancelDownload) {
                        Icon(Icons.Outlined.Close, null, Modifier.size(16.dp))
                        Spacer(Modifier.size(6.dp))
                        Text(stringResource(R.string.cancel))
                    }
                }
                state.totalCount == 0 -> {
                    Text(stringResource(R.string.movie_album_empty), color = Secondary)
                }
                state.missingCount == 0 -> {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Outlined.CheckCircle, null, tint = Tape, modifier = Modifier.size(20.dp))
                        Text(
                            pluralStringResource(R.plurals.movie_all_on_device, state.onDeviceCount, state.onDeviceCount),
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = Tape,
                        )
                    }
                }
                state.onDeviceCount == 0 -> {
                    Text(
                        pluralStringResource(R.plurals.movie_none_on_device_title, state.totalCount, state.totalCount),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(stringResource(R.string.movie_none_on_device_body), style = MaterialTheme.typography.bodySmall, color = Secondary)
                    Button(onClick = onDownloadMissing, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Outlined.CloudDownload, null, Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text(pluralStringResource(R.plurals.movie_download_missing, state.missingCount, state.missingCount))
                    }
                }
                else -> {
                    Text(
                        pluralStringResource(R.plurals.movie_partial_on_device_title, state.totalCount, state.onDeviceCount, state.totalCount),
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        color = Tape,
                    )
                    Text(
                        stringResource(R.string.movie_partial_on_device_body),
                        style = MaterialTheme.typography.bodySmall,
                        color = Secondary,
                    )
                    FilledTonalButton(onClick = onDownloadMissing, modifier = Modifier.fillMaxWidth()) {
                        Icon(Icons.Outlined.CloudDownload, null, Modifier.size(18.dp))
                        Spacer(Modifier.size(8.dp))
                        Text(pluralStringResource(R.plurals.movie_download_missing, state.missingCount, state.missingCount))
                    }
                }
            }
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
        Button(onClick = onUpload, enabled = state.title.isNotBlank() && !state.queued && !state.uploading, modifier = Modifier.fillMaxWidth()) {
            Icon(Icons.Outlined.Upload, null, Modifier.size(18.dp))
            Spacer(Modifier.size(8.dp))
            Text(
                if (state.albumName.isNotEmpty()) stringResource(R.string.movie_upload_to_this_album, state.albumName)
                else stringResource(R.string.movie_upload_to_album),
            )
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
        OutlinedButton(onClick = onAnother, enabled = !state.saving && !state.uploading, modifier = Modifier.fillMaxWidth()) {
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
