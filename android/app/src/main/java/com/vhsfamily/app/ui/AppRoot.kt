package com.vhsfamily.app.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.launch
import com.vhsfamily.app.BuildConfig
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumDetail
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.holiday.HolidayPermissionHost
import com.vhsfamily.app.holiday.TripSheetRoute
import com.vhsfamily.app.movie.CreateMovieRoute
import com.vhsfamily.app.upload.UploadJob

/** Restoring spinner, sign-in, or the Albums library (no bottom tab bar), with settings, uploads and trip sheets on top. */
@Composable
fun AppRoot(onWebSignIn: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    var settings by remember { mutableStateOf(false) }
    var familySettings by remember { mutableStateOf(false) }
    var uploadsSheet by remember { mutableStateOf(false) }
    val activity = LocalActivity.current ?: return
    val scope = rememberCoroutineScope()
    var nativeGoogle by remember { mutableStateOf(false) }
    // Re-check on every resume too, so a transient providers failure doesn't hide Google until restart.
    val resumed = LocalLifecycleOwner.current.lifecycle.currentStateAsState().value.isAtLeast(Lifecycle.State.RESUMED)
    LaunchedEffect(session.user, settings, resumed) {
        if (session.user == null && !settings && resumed) {
            nativeGoogle = app.session.nativeGoogleAvailable()
        }
    }
    CinemaBackground {
        when {
            session.user != null -> AlbumsRoot(
                onSettings = { settings = true },
                onOpenUploads = { uploadsSheet = true },
            )
            session.restoring -> CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White)
            else -> SignInScreen(session, onGoogle = { scope.launch { app.session.signInWithGoogle(activity) } }, onOtherOptions = onWebSignIn, onSettings = { settings = true }, nativeGoogle = nativeGoogle)
        }
    }
    HolidayPermissionHost()
    if (settings) {
        SettingsRoute(
            onDismiss = { settings = false },
            onFamilySettings = {
                settings = false
                familySettings = true
            },
        )
    }
    if (familySettings && session.user != null) {
        FamilySettingsRoute(onDismiss = { familySettings = false })
    }
    if (uploadsSheet && session.user != null) {
        UploadsSheetRoute(onDismiss = { uploadsSheet = false })
    }
}

@Composable
private fun SettingsRoute(onDismiss: () -> Unit, onFamilySettings: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val cellular by app.settings.uploadOverCellular.collectAsStateWithLifecycle()
    val reminders by app.settings.holidayReminders.collectAsStateWithLifecycle()
    val holidays by app.holidays.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    SettingsSheet(
        SettingsState(session.user, session.family, cellular, reminders, holidays, app.api.baseUrl.toString().trimEnd('/'), BuildConfig.DEBUG),
        onDismiss = onDismiss,
        onFamilySettings = onFamilySettings,
        onCellular = app.settings::setUploadOverCellular,
        onReminders = { scope.launch { app.holidays.setReminders(it) } },
        onUseLocation = app.holidays::requestHome,
        onServer = {
            app.session.signOut()
            app.settings.setServerUrl(it)
            onDismiss()
        },
        onSignOut = {
            app.session.signOut()
            onDismiss()
        },
    )
}

@Composable
private fun AlbumsRoot(onSettings: () -> Unit, onOpenUploads: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val holidays by app.holidays.state.collectAsStateWithLifecycle()
    val revision by app.uploads.revision.collectAsStateWithLifecycle()
    val allJobs by app.uploads.jobs.collectAsStateWithLifecycle()
    val storageError by app.uploads.storageError.collectAsStateWithLifecycle()
    val server = app.api.baseUrl.toString()
    val userJobs = remember(allJobs, session.user?.id, server) {
        allJobs.filter { it.userId == session.user?.id && it.server == server }.reversed()
    }
    val scope = rememberCoroutineScope()
    var state by remember { mutableStateOf(AlbumsState()) }
    var open by remember { mutableStateOf<AlbumDTO?>(null) }
    var newAlbum by remember { mutableStateOf(false) }
    val load: suspend () -> Unit = {
        state = try {
            state.copy(albums = app.api.request<List<AlbumDTO>>("/api/albums"), loading = false, error = null)
        } catch (error: ApiException) {
            state.copy(loading = false, error = error.message)
        }
    }
    LaunchedEffect(revision) {
        app.holidays.foreground()
        load()
    }
    open?.let { album ->
        BackHandler { open = null }
        AlbumDetailRoute(
            album = album,
            uploadJobs = userJobs,
            uploadStorageError = storageError,
            onBack = { open = null },
            onOpenUploads = onOpenUploads,
        )
    } ?: run {
        AlbumsScreen(
            state = state,
            holidays = holidays,
            uploadJobs = userJobs,
            uploadStorageError = storageError,
            onRefresh = { scope.launch { load() } },
            onAlbum = { open = it },
            onNewAlbum = { newAlbum = true },
            onOpenUploads = onOpenUploads,
            onSettings = onSettings,
            onUseLocation = app.holidays::requestHome,
            onTrip = { holidays.pendingTrip?.let(app.holidays::present) },
        )
        if (newAlbum) NewAlbumSheet(onDismiss = { newAlbum = false }, onCreated = { state = state.copy(albums = listOf(it) + state.albums) })
    }
    holidays.presentedTrip?.let { trip -> TripSheetRoute(trip, onDismiss = { app.holidays.present(null) }) }
}

@Composable
private fun AlbumDetailRoute(
    album: AlbumDTO,
    uploadJobs: List<UploadJob>,
    uploadStorageError: String?,
    onBack: () -> Unit,
    onOpenUploads: () -> Unit,
) {
    val app = VhsApplication.instance
    val revision by app.uploads.revision.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var state by remember(album.id) { mutableStateOf(AlbumDetailState()) }
    var playing by remember { mutableStateOf<VideoDTO?>(null) }
    var viewingPhoto by remember { mutableStateOf<VideoDTO?>(null) }
    var creatingHighlights by remember(album.id) { mutableStateOf(false) }
    val load: suspend () -> Unit = {
        state = try {
            state.copy(detail = app.api.request<AlbumDetail>("/api/albums/${album.id}"), loading = false, error = null)
        } catch (error: ApiException) {
            state.copy(loading = false, error = error.message)
        }
    }
    // The Photo Picker shows on-device and Google Photos cloud photos and videos without a media permission.
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        state = try {
            app.uploads.enqueue(uris = uris, albumId = album.id)
            state.copy(queued = true, error = null)
        } catch (error: ApiException) {
            state.copy(error = error.message)
        }
    }
    LaunchedEffect(album.id, revision) { load() }
    if (creatingHighlights) {
        BackHandler { creatingHighlights = false }
        CreateMovieRoute(
            album = album,
            media = state.detail?.allMedia.orEmpty(),
            onClose = { creatingHighlights = false },
            onSaved = { scope.launch { load() } },
        )
        return
    }
    val albumJobs = remember(uploadJobs, album.id) { uploadJobs.filter { it.albumId == album.id } }
    AlbumDetailScreen(
        album = album,
        state = state,
        uploadJobs = albumJobs,
        uploadStorageError = uploadStorageError,
        onBack = onBack,
        onRefresh = { scope.launch { load() } },
        onAddMedia = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
        onCreateHighlights = { creatingHighlights = true },
        onOpenUploads = onOpenUploads,
        onPlay = { playing = it },
        onViewPhoto = { viewingPhoto = it },
    )
    playing?.let { VideoPlayerDialog(it, onDismiss = { playing = null }) }
    viewingPhoto?.let { PhotoViewerDialog(it, onDismiss = { viewingPhoto = null }) }
}

@Composable
private fun UploadsSheetRoute(onDismiss: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val jobs by app.uploads.jobs.collectAsStateWithLifecycle()
    val storageError by app.uploads.storageError.collectAsStateWithLifecycle()
    // Status text depends on the network and the cellular setting as well as the job.
    app.uploads.wifiAvailable.collectAsStateWithLifecycle().value
    app.settings.uploadOverCellular.collectAsStateWithLifecycle().value
    val server = app.api.baseUrl.toString()
    UploadsSheet(
        jobs = jobs.filter { it.userId == session.user?.id && it.server == server }.reversed(),
        status = app.uploads::status,
        storageError = storageError,
        onRetry = { app.uploads.retry(it.id) },
        onCancel = { app.uploads.cancel(it.id) },
        onClearFinished = app.uploads::clearFinished,
        onDismiss = onDismiss,
    )
}
