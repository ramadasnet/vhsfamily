package com.vhsfamily.app.store

import android.app.Application
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import com.github.takahirom.roborazzi.RobolectricDeviceQualifiers
import com.github.takahirom.roborazzi.captureRoboImage
import com.vhsfamily.app.data.AlbumDTO
import com.vhsfamily.app.data.AlbumDetail
import com.vhsfamily.app.data.SessionState
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.holiday.HolidayTrip
import com.vhsfamily.app.holiday.HolidayUiState
import com.vhsfamily.app.holiday.TripMedia
import com.vhsfamily.app.holiday.TripSheet
import com.vhsfamily.app.holiday.TripSheetUiState
import com.vhsfamily.app.movie.CreateMovieScreen
import com.vhsfamily.app.movie.CreateMovieUiState
import com.vhsfamily.app.movie.MovieMood
import com.vhsfamily.app.ui.AlbumDetailScreen
import com.vhsfamily.app.ui.AlbumDetailState
import com.vhsfamily.app.ui.AlbumsScreen
import com.vhsfamily.app.ui.AlbumsState
import com.vhsfamily.app.ui.CinemaBackground
import com.vhsfamily.app.ui.LocalPreviewImages
import com.vhsfamily.app.ui.LocalPreviewMode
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

/**
 * Google Play listing captures with sample photos (`src/test/resources/store`).
 * `./gradlew recordRoborazziDebug` writes them to app/build/store/<device>/<locale>; `android/store/render.py` frames them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
abstract class StoreScreenshotTest(private val device: String, private val locale: String) {
    @get:Rule
    val compose = createComposeRule()

    private val pt = locale == "pt-BR"
    private fun t(en: String, ptBr: String) = if (pt) ptBr else en

    private fun capture(name: String, content: @Composable () -> Unit) {
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true, LocalPreviewImages provides images) {
                VhsTheme { CinemaBackground { content() } }
            }
        }
        compose.onRoot().captureRoboImage("build/store/$device/$locale/$name.png")
    }

    @Test
    fun albums() = capture("albums") {
        AlbumsScreen(AlbumsState(albums, loading = false), HolidayUiState(homeName = "Berlin, Berlin", pendingTrip = trip), emptyList(), null, {}, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun albumDetail() = capture("album-detail") {
        AlbumDetailScreen(albums[0], AlbumDetailState(AlbumDetail(albums[0], videos), loading = false), emptyList(), null, {}, {}, {}, {}, {}, {}, {})
    }

    @Test
    fun movie() = capture("movie") {
        CreateMovieScreen(
            CreateMovieUiState(albumId = "a1", albumName = albums[0].name, onDeviceCount = 6, missingCount = 3, mood = MovieMood.Nostalgic, length = 60),
            {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
        )
    }

    @Test
    fun trip() = capture("trip") {
        TripSheet(TripSheetUiState(trip, tripMedia, tripMedia.take(8).map { it.uri }.toSet()), {}, {}, {}, {}, {}, {})
    }

    @Test
    fun uploads() = capture("uploads") {
        UploadsSheetContent(jobs, { job -> if (job.phase == UploadPhase.Done) t("Done", "Concluído") else t("Uploading", "Enviando") }, null, {}, {}, {}, {})
    }

    @Test
    fun signIn() = capture("sign-in") { SignInScreen(SessionState(restoring = false), {}, {}, {}, nativeGoogle = true) }

    private val albums = listOf(
        album("a1", t("Lisbon, October 2026", "Lisboa, outubro de 2026"), "tram", 14, t("Grandma's 80th and the trams.", "Os 80 anos da vovó e os bondes.")),
        album("a2", t("Christmas 1994", "Natal de 1994"), "christmas", 7),
        album("a3", t("First steps", "Primeiros passos"), "steps", 3),
        album("a4", t("Summer at the lake", "Verão no lago"), "lake", 21),
        album("a5", t("Our wedding, 1987", "Nosso casamento, 1987"), "wedding", 9),
        album("a6", t("Grandma's 80th", "Os 80 anos da vovó"), "birthday", 12),
    )

    private val videos = listOf(
        video("v1", t("The view from Graça", "A vista da Graça"), "miradouro", 94.0, "Ana"),
        video("v2", t("Grandma's birthday cake", "O bolo da vovó"), "birthday", 31.0, "Igor"),
        video("v3", t("Tram 28 up the hill", "Bonde 28 ladeira acima"), "tram", 48.0, "Ana"),
        video("v4", t("Sunset by the river", "Pôr do sol no Tejo"), "sunset", 63.0, "Igor"),
    )

    private val tripStart = 1_791_763_200_000L
    private val trip = HolidayTrip("t1", tripStart, tripStart + 5 * 86_400_000L, 38.72, -9.14, t("Lisbon", "Lisboa"))
    private val tripMedia = listOf("tram", "belem", "nata", "rossio", "azulejo", "sunset", "miradouro", "cascais", "birthday")
        .mapIndexed { index, name -> TripMedia(Uri.parse("content://store/$name"), video = index % 4 == 1) }

    private val jobs = listOf(
        UploadJob("j1", "a1", "u1", "s", title = t("Tram 28 up the hill", "Bonde 28 ladeira acima"), phase = UploadPhase.Parts, progress = 0.72),
        UploadJob("j2", "a1", "u1", "s", title = t("Sunset by the river", "Pôr do sol no Tejo"), phase = UploadPhase.Parts, progress = 0.34),
        UploadJob("j3", "a2", "u1", "s", title = t("Christmas morning, 1994", "Manhã de Natal, 1994"), phase = UploadPhase.Done, progress = 1.0, videoComplete = true),
        UploadJob("j4", "a5", "u1", "s", title = t("The first dance", "A primeira dança"), phase = UploadPhase.Done, progress = 1.0, videoComplete = true),
    )

    private fun album(id: String, name: String, cover: String, count: Int, description: String? = null) =
        AlbumDTO(id, name, description, "/store/$cover", "ready", 0, count, 0.0, 0.0)

    private fun video(id: String, title: String, thumb: String, duration: Double, by: String) =
        VideoDTO(id, "a1", albums[0].name, title, null, "/media/$id", "/store/$thumb", "video/mp4", 1e7, duration, 1920, 1080, "ready", "video", "google_photos", null, null, by, 0.0)

    private companion object {
        val images: Map<String, ImageBitmap> by lazy {
            listOf("tram", "belem", "nata", "rossio", "azulejo", "sunset", "miradouro", "cascais", "birthday", "christmas", "steps", "lake", "wedding")
                .flatMap { name ->
                    val bitmap = StoreScreenshotTest::class.java.getResourceAsStream("/store/$name.jpg")!!.use { BitmapFactory.decodeStream(it) }.asImageBitmap()
                    listOf("/store/$name" to bitmap, "content://store/$name" to bitmap)
                }
                .toMap()
        }
    }
}

private const val TABLET_7 = "w600dp-h960dp-port-xhdpi"
private const val TABLET_10 = "w800dp-h1280dp-port-xhdpi"

@Config(sdk = [36], qualifiers = RobolectricDeviceQualifiers.Pixel7, application = Application::class)
class StorePhoneEnglish : StoreScreenshotTest("phone", "en-US")

@Config(sdk = [36], qualifiers = "pt-rBR-" + RobolectricDeviceQualifiers.Pixel7, application = Application::class)
class StorePhonePortuguese : StoreScreenshotTest("phone", "pt-BR")

@Config(sdk = [36], qualifiers = TABLET_7, application = Application::class)
class StoreTablet7English : StoreScreenshotTest("tablet-7", "en-US")

@Config(sdk = [36], qualifiers = "pt-rBR-$TABLET_7", application = Application::class)
class StoreTablet7Portuguese : StoreScreenshotTest("tablet-7", "pt-BR")

@Config(sdk = [36], qualifiers = TABLET_10, application = Application::class)
class StoreTablet10English : StoreScreenshotTest("tablet-10", "en-US")

@Config(sdk = [36], qualifiers = "pt-rBR-$TABLET_10", application = Application::class)
class StoreTablet10Portuguese : StoreScreenshotTest("tablet-10", "pt-BR")
