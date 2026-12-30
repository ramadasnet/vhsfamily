package com.vhsfamily.app

import android.app.Application
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.RobolectricDeviceQualifiers
import com.github.takahirom.roborazzi.captureRoboImage
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumDetail
import com.vhsfamily.app.data.FamilyDTO
import com.vhsfamily.app.data.FamilyDetailsResponse
import com.vhsfamily.app.data.FamilyInviteDTO
import com.vhsfamily.app.data.FamilyMemberDTO
import com.vhsfamily.app.data.PlanUsage
import com.vhsfamily.app.data.SessionState
import com.vhsfamily.app.data.SessionUser
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.holiday.HolidayTrip
import com.vhsfamily.app.holiday.HolidayUiState
import com.vhsfamily.app.holiday.TripMedia
import com.vhsfamily.app.holiday.TripSheet
import com.vhsfamily.app.holiday.TripSheetUiState
import com.vhsfamily.app.movie.CreateMovieScreen
import com.vhsfamily.app.movie.CreateMovieUiState
import com.vhsfamily.app.movie.MovieMood
import com.vhsfamily.app.movie.MovieStage
import com.vhsfamily.app.ui.AlbumDetailScreen
import com.vhsfamily.app.ui.AlbumDetailState
import com.vhsfamily.app.ui.AlbumsScreen
import com.vhsfamily.app.ui.AlbumsState
import com.vhsfamily.app.ui.CinemaBackground
import com.vhsfamily.app.ui.FamilySettingsContent
import com.vhsfamily.app.ui.FamilySettingsUiState
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.SettingsContent
import com.vhsfamily.app.ui.SettingsState
import com.vhsfamily.app.ui.SignInScreen
import com.vhsfamily.app.ui.UploadsSheetContent
import com.vhsfamily.app.ui.VhsTheme
import com.vhsfamily.app.upload.UploadJob
import com.vhsfamily.app.upload.UploadPhase
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** Screens rendered with sample data; `./gradlew recordRoborazziDebug` writes them to app/build/screenshots. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = RobolectricDeviceQualifiers.Pixel7, application = Application::class)
class ScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true) {
                VhsTheme { CinemaBackground { content() } }
            }
        }
        compose.onRoot().captureRoboImage("build/screenshots/$name.png")
    }

    @Test
    fun signIn() = capture("sign-in") { SignInScreen(SessionState(restoring = false), {}, {}, {}, nativeGoogle = true) }

    @Test
    fun signInError() = capture("sign-in-error") {
        SignInScreen(SessionState(restoring = false, error = stringResource(R.string.google_not_completed)), {}, {}, {}, nativeGoogle = true)
    }

    @Test
    @Config(qualifiers = "+pt-rBR")
    fun signInPortuguese() = capture("sign-in-pt-BR") { SignInScreen(SessionState(restoring = false), {}, {}, {}, nativeGoogle = true) }

    @Test
    fun albums() = capture("albums") {
        AlbumsScreen(AlbumsState(albums, loading = false), HolidayUiState(homeName = "Berlin, Berlin", pendingTrip = trip), jobs, null, {}, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun albumsHomeSetup() = capture("albums-home-setup") {
        AlbumsScreen(AlbumsState(emptyList(), loading = false), HolidayUiState(), emptyList(), null, {}, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun albumDetail() = capture("album-detail") {
        AlbumDetailScreen(albums[0], AlbumDetailState(AlbumDetail(albums[0], videos, photos), loading = false, queued = true), emptyList(), null, {}, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun uploads() = capture("uploads") {
        Box(Modifier.fillMaxSize().background(androidx.compose.material3.MaterialTheme.colorScheme.surface)) {
            UploadsSheetContent(jobs, { status(it) }, null, {}, {}, {}, {})
        }
    }

    @Test
    fun settings() = capture("settings") {
        Box(Modifier.fillMaxSize().background(androidx.compose.material3.MaterialTheme.colorScheme.surface)) {
            SettingsContent(
                SettingsState(user, family, cellular = false, reminders = true, holidays = HolidayUiState(homeName = "Berlin, Berlin"), serverUrl = "https://vhsfamily.com", showDevelopment = true),
                {}, {}, {}, {}, {}, {}, {},
            )
        }
    }

    @Test
    fun familySettings() = capture("family-settings") { FamilySettings() }

    // Tall enough to show the invites, which sit below the fold of the scrolling sheet.
    @Test
    @Config(qualifiers = "+h1250dp")
    fun familyInviteSent() = capture("family-invite-sent") { FamilySettings("sent") }

    @Test
    @Config(qualifiers = "+h1250dp")
    fun familyInviteNotSent() = capture("family-invite-not-sent") { FamilySettings("failed") }

    @Test
    @Config(qualifiers = "+pt-rBR-h1250dp")
    fun familyInviteLimitedPortuguese() = capture("family-invite-limited-pt-BR") { FamilySettings("limited") }

    /** [emailStatus] is the result of the invite just created, if any. */
    @Composable
    private fun FamilySettings(emailStatus: String? = null) {
        val invite = FamilyInviteDTO(
            "i1", "tok", "mom@example.com", "https://vhsfamily.com/invite/tok", "Ana Ramadas", 1_800_000_000_000.0,
            emailedAt = if (emailStatus == "sent") 1_799_000_000_000.0 else null, emailStatus = emailStatus,
        )
        Box(Modifier.fillMaxSize().background(androidx.compose.material3.MaterialTheme.colorScheme.surface)) {
            FamilySettingsContent(
                FamilySettingsUiState(
                    loading = false,
                    details = FamilyDetailsResponse(family, members, usage = PlanUsage(4, 12, 1_500_000_000.0, 2)),
                    invites = listOf(invite),
                    emailedInvite = invite.takeIf { emailStatus != null },
                    currentUserId = user.id,
                    isOwner = true,
                ),
                {}, {}, {}, {}, {}, {}, {}, {},
            )
        }
    }

    @Test
    fun movieSetup() = capture("movie-setup") {
        CreateMovieScreen(
            CreateMovieUiState(albumId = "a1", albumName = albums[0].name, onDeviceCount = 5, missingCount = 7, mood = MovieMood.Nostalgic, length = 60),
            {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
        )
    }

    @Test
    fun movieProgress() = capture("movie-progress") {
        CreateMovieScreen(
            CreateMovieUiState(albumId = "a1", albumName = albums[0].name, onDeviceCount = 12, stage = MovieStage.Rendering, progress = 0.64),
            {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
        )
    }

    @Test
    fun tripSheet() = capture("trip-sheet") {
        val media = List(9) { TripMedia(Uri.parse("content://media/external/$it"), video = it % 3 == 2) }
        val start = 1_794_700_800_000L
        TripSheet(
            TripSheetUiState(HolidayTrip("t1", start, start + 4 * 86_400_000L, 38.72, -9.14, "Lisbon"), media, media.take(7).map { it.uri }.toSet()),
            {}, {}, {}, {}, {}, {},
        )
    }

    private fun status(job: UploadJob) = when {
        job.phase == UploadPhase.Done -> "Done"
        job.error != null -> "Failed"
        job.phase == UploadPhase.Preparing -> "Preparing"
        else -> "Uploading"
    }

    private companion object {
        val user = SessionUser("u1", "Ana Ramadas", "ana@example.com", null, "f1", "owner")
        val family = FamilyDTO("f1", "Ana's Family", "premium", 0.0)
        val members = listOf(
            FamilyMemberDTO("u1", "Ana Ramadas", "ana@example.com", null, "owner", 0.0),
            FamilyMemberDTO("u2", "Igor Ramadas", "igor@example.com", null, "member", 0.0),
        )
        val albums = listOf(
            AlbumDTO("a1", "Lisbon October 2026", "Grandma's 80th and the trams.", null, "ready", 0, 12, 0.0, 0.0),
            AlbumDTO("a2", "Christmas 1994", null, null, "ready", 0, 7, 0.0, 0.0),
            AlbumDTO("a3", "First steps", null, null, "ready", 0, 3, 0.0, 0.0),
            AlbumDTO("a4", "Summer at the lake", null, null, "ready", 0, 21, 0.0, 0.0),
        )
        val videos = listOf(
            VideoDTO("v1", "a1", "Lisbon", "Lisbon · Oct 12, 2026", null, "/media/v1", null, "video/mp4", 1e7, 94.0, 1920, 1080, "ready", "video", "google_photos", null, null, "Ana Ramadas", 0.0),
            VideoDTO("v2", "a1", "Lisbon", "Birthday cake", null, "/media/v2", null, "video/mp4", 1e7, 31.0, 1920, 1080, "ready", "video", "google_photos", null, null, "Igor", 0.0),
            VideoDTO("v3", "a1", "Lisbon", "Tram 28", null, "/media/v3", null, "video/mp4", 1e7, 12.0, 1080, 1920, "processing", "video", "google_photos", null, null, "Ana Ramadas", 0.0),
        )
        val photos = listOf(
            VideoDTO("p1", "a1", "Lisbon", "Tram stop", null, "/media/p1", null, "image/jpeg", 2e6, null, 4032, 3024, "ready", "photo", "google_photos", null, null, "Ana Ramadas", 0.0),
            VideoDTO("p2", "a1", "Lisbon", "Sunset", null, "/media/p2", null, "image/jpeg", 2e6, null, 4032, 3024, "ready", "photo", "google_photos", null, null, "Igor", 0.0),
        )
        val trip = HolidayTrip("t1", 0, 0, 38.72, -9.14, "Lisbon")
        val jobs = listOf(
            UploadJob("j1", "b1", "u1", "s", title = "Lisbon · Oct 12, 2026", phase = UploadPhase.Parts, progress = 0.58),
            UploadJob("j2", "b1", "u1", "s", title = "Birthday cake", phase = UploadPhase.Parts, progress = 0.31, error = "Could not reach VHS Family. Check your connection and try again."),
            UploadJob("j3", "b1", "u1", "s", title = null, phase = UploadPhase.Preparing, progress = 0.06),
            UploadJob("j4", "b2", "u1", "s", title = "Christmas morning", phase = UploadPhase.Done, progress = 1.0, videoComplete = true),
        )
    }
}
