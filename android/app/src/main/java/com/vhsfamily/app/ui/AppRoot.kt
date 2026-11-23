package com.vhsfamily.app.ui

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ViewCarousel
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.launch
import com.vhsfamily.app.BuildConfig
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumDetail
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.holiday.HolidayPermissionHost
import com.vhsfamily.app.holiday.TripSheetRoute
import com.vhsfamily.app.movie.CreateMovieRoute

/** Restoring spinner, sign-in, or the three library tabs, with settings and the trip sheet on top. */
@Composable
fun AppRoot(onWebSignIn: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    var settings by remember { mutableStateOf(false) }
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
            session.user != null -> LibraryTabs(onSettings = { settings = true })
            session.restoring -> CircularProgressIndicator(Modifier.align(Alignment.Center), color = Color.White)
            else -> SignInScreen(session, onGoogle = { scope.launch { app.session.signInWithGoogle(activity) } }, onOtherOptions = onWebSignIn, onSettings = { settings = true }, nativeGoogle = nativeGoogle)
        }
    }
    HolidayPermissionHost()
    if (settings) SettingsRoute(onDismiss = { settings = false })
}

@Composable
private fun SettingsRoute(onDismiss: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val cellular by app.settings.uploadOverCellular.collectAsStateWithLifecycle()
    val reminders by app.settings.holidayReminders.collectAsStateWithLifecycle()
    val holidays by app.holidays.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    SettingsSheet(
        SettingsState(session.user, session.family, cellular, reminders, holidays, app.api.baseUrl.toString().trimEnd('/'), BuildConfig.DEBUG),
        onDismiss = onDismiss,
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
private fun LibraryTabs(onSettings: () -> Unit) {
    val app = VhsApplication.instance
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val holidays by app.holidays.state.collectAsStateWithLifecycle()
    Scaffold(
        containerColor = Color.Transparent,
        bottomBar = {
            NavigationBar {
                listOf(
                    Triple(R.string.tab_albums, Icons.Outlined.ViewCarousel, 0),
                    Triple(R.string.tab_create, Icons.Outlined.AutoAwesome, 1),
                    Triple(R.string.tab_uploads, Icons.Outlined.Upload, 2),
                ).forEach { (label, icon, index) ->
                    NavigationBarItem(selected = tab == index, onClick = { tab = index }, icon = { Icon(icon, null) }, label = { Text(stringResource(label)) })
                }
            }
        },
    ) { padding ->
        Box(Modifier.padding(padding).fillMaxSize()) {
            when (tab) {
                0 -> AlbumsRoute(onSettings)
                1 -> CreateMovieRoute(onSettings = onSettings)
                else -> UploadsRoute(onSettings)
            }
        }
    }
    holidays.presentedTrip?.let { trip -> TripSheetRoute(trip, onDismiss = { app.holidays.present(null) }) }
}

@Composable
private fun AlbumsRoute(onSettings: () -> Unit) {
    val app = VhsApplication.instance
    val holidays by app.holidays.state.collectAsStateWithLifecycle()
    val revision by app.uploads.revision.collectAsStateWithLifecycle()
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
        AlbumDetailRoute(album, onBack = { open = null })
        return
    }
    AlbumsScreen(
        state, holidays,
        onRefresh = { scope.launch { load() } },
        onAlbum = { open = it },
        onNewAlbum = { newAlbum = true },
        onSettings = onSettings,
        onUseLocation = app.holidays::requestHome,
        onTrip = { holidays.pendingTrip?.let(app.holidays::present) },
    )
    if (newAlbum) NewAlbumSheet(onDismiss = { newAlbum = false }, onCreated = { state = state.copy(albums = listOf(it) + state.albums) })
}

@Composable
private fun AlbumDetailRoute(album: AlbumDTO, onBack: () -> Unit) {
    val app = VhsApplication.instance
    val revision by app.uploads.revision.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var state by remember(album.id) { mutableStateOf(AlbumDetailState()) }
    var playing by remember { mutableStateOf<VideoDTO?>(null) }
    val load: suspend () -> Unit = {
        state = try {
            state.copy(detail = app.api.request<AlbumDetail>("/api/albums/${album.id}"), loading = false, error = null)
        } catch (error: ApiException) {
            state.copy(loading = false, error = error.message)
        }
    }
    // The Photo Picker shows on-device and Google Photos cloud videos without a media permission.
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
    AlbumDetailScreen(
        album, state, onBack,
        onRefresh = { scope.launch { load() } },
        onAddVideos = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.VideoOnly)) },
        onPlay = { playing = it },
    )
    playing?.let { VideoPlayerDialog(it, onDismiss = { playing = null }) }
}

@Composable
private fun UploadsRoute(onSettings: () -> Unit) {
    val app = VhsApplication.instance
    val session by app.session.state.collectAsStateWithLifecycle()
    val jobs by app.uploads.jobs.collectAsStateWithLifecycle()
    val storageError by app.uploads.storageError.collectAsStateWithLifecycle()
    // Status text depends on the network and the cellular setting as well as the job.
    app.uploads.wifiAvailable.collectAsStateWithLifecycle().value
    app.settings.uploadOverCellular.collectAsStateWithLifecycle().value
    val server = app.api.baseUrl.toString()
    UploadsScreen(
        jobs = jobs.filter { it.userId == session.user?.id && it.server == server }.reversed(),
        status = app.uploads::status,
        storageError = storageError,
        onRetry = { app.uploads.retry(it.id) },
        onCancel = { app.uploads.cancel(it.id) },
        onSettings = onSettings,
    )
}
