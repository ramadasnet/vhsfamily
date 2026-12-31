package com.vhsfamily.app.movie

import android.app.Application
import android.graphics.BitmapFactory
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import com.github.takahirom.roborazzi.RobolectricDeviceQualifiers
import com.github.takahirom.roborazzi.captureRoboImage
import com.vhsfamily.app.data.AlbumHighlights
import com.vhsfamily.app.data.CloudFilm
import com.vhsfamily.app.data.ConsentText
import com.vhsfamily.app.data.MusicChoice
import com.vhsfamily.app.data.MusicItem
import com.vhsfamily.app.data.MusicLibrary
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.ui.CinemaBackground
import com.vhsfamily.app.ui.LocalPreviewImages
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.VhsTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The cloud part of the highlights screen with the store's sample photos; see [com.vhsfamily.app.ScreenshotTest]. */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = RobolectricDeviceQualifiers.Pixel7, application = Application::class)
class CloudScreenshotTest {
    @get:Rule
    val compose = createComposeRule()

    private fun capture(name: String, state: CloudHighlightsState, selected: Boolean = true, openMusic: String? = null) {
        val images = photos.associate { "/media/$it" to BitmapFactory.decodeStream(javaClass.getResourceAsStream("/store/$it.jpg")).asImageBitmap() }
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true, LocalPreviewImages provides images) {
                VhsTheme {
                    CinemaBackground {
                        CreateMovieScreen(
                            CreateMovieUiState(albumId = "a1", albumName = "Lisbon October 2026", onDeviceCount = 5, missingCount = 7),
                            {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
                            cloud = CloudPlace(selected, state.step, {}) { CloudHighlightsContent("Lisbon October 2026", media, state, CloudActions()) },
                        )
                    }
                }
            }
        }
        openMusic?.let { compose.onNodeWithText(it).performClick() }
        compose.onRoot().captureRoboImage("build/screenshots/$name.png")
    }

    @Test
    fun phoneWithCloudOffered() = capture("cloud-choice", state(), selected = false)

    @Test
    @Config(qualifiers = "+h1150dp")
    fun newFilm() = capture("cloud-new", state())

    @Test
    @Config(qualifiers = "+pt-rBR-h1150dp")
    fun newFilmPortuguese() = capture("cloud-new-pt-BR", state())

    @Test
    @Config(qualifiers = "+h2000dp")
    fun music() = capture("cloud-music", state().copy(rights = true), openMusic = "Choose music")

    @Test
    @Config(qualifiers = "+h1500dp")
    fun consent() = capture("cloud-consent", state().copy(step = CloudStep.Consent, consentText = wording, people = true))

    @Test
    fun making() = capture("cloud-making", state(CloudFilm("f", "looking", progress = 0.42)))

    @Test
    fun ready() = capture("cloud-ready", state(film, left = 0))

    @Test
    @Config(qualifiers = "+h1300dp")
    fun edit() = capture("cloud-edit", state(film, left = 0).copy(step = CloudStep.Edit, editing = film, form = film.toForm().let { it.copy(scenes = it.scenes - "s2") }))

    @Test
    @Config(qualifiers = "+h1300dp")
    fun failed() = capture("cloud-failed", state(CloudFilm("f", "failed", error = "no_moments")))

    @Test
    @Config(qualifiers = "+w320dp-h1300dp")
    fun smallPhone() = capture("cloud-ready-small", state(film.copy(skipped = 2, error = "engine"), left = 0))

    private companion object {
        val photos = listOf("tram", "belem", "sunset", "nata", "miradouro", "rossio")
        val media = photos.map { VideoDTO(it, "a1", "Lisbon", it, null, "/media/$it", "/media/$it", "image/jpeg", 2e6, null, 4032, 3024, "ready", "photo", "google_photos", null, null, "Ana Ramadas", 0.0) }
        val film = CloudFilm(
            "f", "ready", 1.0, "warm", music = MusicChoice("track", "1"), title = "Lisbon, in golden light", subtitle = "October 2026",
            scenes = photos.mapIndexed { index, id -> CloudFilm.Scene("s$index", id) }, filmUrl = "/film", posterUrl = "/media/miradouro", editsLeft = 1, expiresAt = 1_800_000_000_000.0,
        )
        val library = MusicLibrary(
            listOf("Before Everything" to "warm", "Ice Cream with You" to "upbeat", "Remember the Time We Used to Play" to "nostalgic", "Ocean Breeze" to "calm")
                .mapIndexed { index, (title, mood) -> MusicItem("track", "${index + 1}", title, 121.0 + index * 17, "/m", "Free artist", mood) },
            listOf(MusicItem("upload", "u", "Our wedding song", 201.0, "/m")),
            MusicLibrary.UploadLimits(true, 30.0 * 1_048_576, 15.0, 600.0, 10),
        )

        fun state(vararg films: CloudFilm, left: Int = 1) = CloudHighlightsState(
            album = AlbumHighlights(AlbumHighlights.Cloud(true, false, left, AlbumHighlights.Limits(1, 1), AlbumHighlights.Consent(given = left == 0, stored = left == 0)), films.toList()),
            library = library, form = CloudForm(music = MusicChoice("track", "1")),
        )

        // As the server sends it, from `highlights.consent` in web/shared/i18n/en.
        val wording = ConsentText(
            "test", "Before we make your film",
            "To make a film in the cloud, our servers have to look at the photos and videos in the album. Here is what happens with them:",
            listOf(
                ConsentText.Section("What we look at", "Programs on servers hosted by Cloudflare go through the pictures and sound of the album you make a film of. They measure sharpness, light, movement and loudness, whether someone is speaking, and where faces are. They don't recognise who anyone is, and they don't write down what is said."),
                ConsentText.Section("What we keep", "The measurements stay with each photo or video until it's deleted. Temporary files are removed when the film is done. Only you can see the film until you save it, and we delete it after 30 days if you don't."),
                ConsentText.Section("You can change your mind", "Open “Privacy choices” on any album to withdraw. That stops films being made. Finished films stay until you delete them or they expire."),
            ),
            "I may use this footage for a film, including of the children and other people in it.",
            ConsentText.Ai(
                "Optional: let AI help", "Yes, an AI model may see still pictures from my albums", "It's used to:", listOf("write a title and the line below it"),
                listOf("The model runs at Cloudflare and gets small still pictures, which can show children. It never gets sound or whole videos. It also gets the album's name, the recording dates and the names of cities.", "Cloudflare says it doesn't use them to train AI models. Without AI, you still get a film."),
            ),
            "Read the Privacy Policy", "/privacy",
        )
    }
}
