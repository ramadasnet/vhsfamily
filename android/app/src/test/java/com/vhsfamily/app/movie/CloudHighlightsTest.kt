package com.vhsfamily.app.movie

import android.app.Application
import android.net.Uri
import androidx.test.core.app.ApplicationProvider
import com.sun.net.httpserver.HttpServer
import com.vhsfamily.app.R
import com.vhsfamily.app.data.AlbumHighlights
import com.vhsfamily.app.data.ApiClient
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.AppSettings
import com.vhsfamily.app.data.CloudFilm
import com.vhsfamily.app.data.MusicChoice
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** The cloud part of the highlights screen against a small server that answers like the real one. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], application = Application::class)
class CloudHighlightsTest {
    private val context: Application get() = ApplicationProvider.getApplicationContext()
    private val requests = CopyOnWriteArrayList<Pair<String, String>>()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val threads = Executors.newCachedThreadPool()
    private lateinit var server: HttpServer
    private lateinit var cloud: CloudHighlights
    private lateinit var api: ApiClient

    private var given = false
    private var films = "[]"
    private var available = true
    private var wording = "draft-1+title"

    /** What a request is refused with, by "METHOD /path". */
    private val refused = mutableMapOf<String, Pair<Int, String>>()
    private var onRequest: ((String) -> Unit)? = null

    @Before
    fun startServer() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            executor = threads
            createContext("/") { exchange ->
                val key = "${exchange.requestMethod} ${exchange.requestURI}"
                requests += key to exchange.requestBody.readBytes().decodeToString()
                val refusal = refused[key]
                onRequest?.invoke(key)
                val (status, body) = when {
                    refusal != null -> refusal.first to """{"statusCode":${refusal.first},"statusMessage":"SECRET server text","data":{"code":"${refusal.second}"}}"""
                    key == "GET /api/albums/a1/highlights" -> 200 to """{"cloud":{"available":$available,"needsPremium":false,"filmsLeft":1,"limits":{"films":1,"edits":1,"draftDays":0.5},"consent":{"version":"draft-1+title","given":$given,"stored":$given,"ai":$given,"steps":["title"]}},"films":$films}"""
                    key == "GET /api/highlights/consent" -> 200 to """{"version":"$wording","title":"T","intro":"I","sections":[{"title":"a","text":"b"}],"people":"P","ai":{"title":"t","label":"l","intro":"i","uses":["u"],"details":["d"]},"policy":"Privacy","policyUrl":"/privacy"}"""
                    key == "GET /api/music" -> 200 to """{"tracks":[{"kind":"track","id":"calm-1","title":"Calm","seconds":90,"url":"/api/music/track/calm-1/file","artist":"A","mood":"calm"},{"kind":"track","id":"warm-1","title":"Warm","seconds":90,"url":"/api/music/track/warm-1/file","artist":"A","mood":"warm"}],"uploads":[],"upload":{"available":true,"types":["audio/mpeg"],"maxBytes":10.5,"minSeconds":15,"maxSeconds":600,"maxFiles":10}}"""
                    exchange.requestMethod == "POST" && exchange.requestURI.path == "/api/music" -> 201 to """{"kind":"upload","id":"m1","title":"Song","seconds":60,"url":"/api/music/upload/m1/file","sizeBytes":4,"createdAt":0}"""
                    exchange.requestMethod == "GET" -> 404 to "{}"
                    else -> 200 to "{}"
                }
                val bytes = body.toByteArray()
                exchange.sendResponseHeaders(status, bytes.size.toLong())
                exchange.responseBody.use { it.write(bytes) }
            }
            start()
        }
        val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.address.port}".toHttpUrl()) }
        api = ApiClient(context, settings).apply { token = "tok" }
        cloud = CloudHighlights(context, api, scope, "a1", pollMs = 50)
    }

    @After
    fun stopServer() {
        scope.cancel()
        server.stop(0)
        threads.shutdownNow()
    }

    private suspend fun until(condition: (CloudHighlightsState) -> Boolean) = withTimeout(10_000) { cloud.state.first(condition) }
    private suspend fun idle() = until { !it.pending }
    private fun sent(key: String) = requests.filter { it.first == key }.map { it.second }

    private suspend fun open() {
        cloud.refresh()
        until { it.library != null && (!it.available || it.form.music != null) }
    }

    @Test
    fun asksForConsentAndSendsTheVersionThatWasShown() = runBlocking {
        open()
        assertEquals(MusicChoice("track", "warm-1"), cloud.state.value.form.music)
        cloud.submit()
        val asked = until { it.consentText != null }
        assertEquals(CloudStep.Consent, asked.step)
        assertFalse(asked.people || asked.ai)

        // Nothing is sent until the member confirms, and going back keeps the choices.
        cloud.submit()
        idle()
        assertTrue(sent("PUT /api/highlights/consent").isEmpty())
        cloud.setPeople(true)
        cloud.submit()
        idle()
        assertEquals(listOf("""{"version":"draft-1+title","ai":false}"""), sent("PUT /api/highlights/consent"))
        val film = sent("POST /api/albums/a1/highlights").single()
        assertTrue(film, film.contains(""""mood":"warm","seconds":60,"music":{"kind":"track","id":"warm-1"}"""))
        assertEquals(CloudStep.Films, cloud.state.value.step)
    }

    @Test
    fun changedWordingIsReadAndTickedAgain() = runBlocking {
        open()
        cloud.submit()
        until { it.consentText != null }
        cloud.setPeople(true)
        cloud.setAi(true)
        refused["PUT /api/highlights/consent"] = 409 to "consent_outdated"
        wording = "2"
        cloud.submit()
        idle()
        val again = until { it.consentText?.version == "2" }
        assertFalse(again.people || again.ai)
        assertEquals(context.getString(R.string.cloud_problem_consent_outdated), again.error)
        assertTrue(sent("POST /api/albums/a1/highlights").isEmpty())
    }

    @Test
    fun privacyChoicesAreOnlyTickedForTheWordingTheyWereMadeFor() = runBlocking {
        given = true
        open()
        cloud.openPrivacy()
        val same = until { it.consentText != null }
        assertTrue(same.people && same.ai)
        cloud.back()
        // The wording changed after the screen was opened.
        wording = "2"
        cloud.openPrivacy()
        val changed = until { it.consentText?.version == "2" }
        assertFalse(changed.people || changed.ai)
        cloud.savePrivacy()
        idle()
        assertTrue(sent("PUT /api/highlights/consent").isEmpty())
    }

    @Test
    fun withoutTheWordingAgreeingIsImpossibleButWithdrawingWorks() = runBlocking {
        given = true
        refused["GET /api/highlights/consent"] = 500 to "x"
        open()
        cloud.openPrivacy()
        until { it.consentFailed }
        cloud.savePrivacy()
        idle()
        assertTrue(sent("PUT /api/highlights/consent").isEmpty())
        cloud.withdraw()
        idle()
        assertEquals(1, sent("DELETE /api/highlights/consent").size)
        assertEquals(R.string.cloud_consent_withdrawn, cloud.state.value.notice)
    }

    @Test
    fun aNewFilmWaitsForTheTracks() = runBlocking {
        given = true
        refused["GET /api/music"] = 503 to "x"
        cloud.refresh()
        until { it.libraryFailed }
        cloud.submit()
        idle()
        assertTrue(sent("POST /api/albums/a1/highlights").isEmpty())
        refused.clear()
        cloud.loadMusic()
        until { it.form.music != null }
        cloud.submit()
        idle()
        assertTrue(sent("POST /api/albums/a1/highlights").single().contains(""""id":"warm-1""""))
    }

    @Test
    fun aRepeatedRequestKeepsItsKeyUntilTheFilmExists() = runBlocking {
        given = true
        open()
        val start = "POST /api/albums/a1/highlights"
        val key = { body: String -> Regex(""""requestKey":"([^"]+)"""").find(body)!!.groupValues[1] }
        refused[start] = 500 to "x"
        cloud.submit()
        idle()
        assertEquals(context.getString(R.string.cloud_problem_unknown), cloud.state.value.error)
        refused.clear()
        cloud.submit()
        idle()
        cloud.submit()
        idle()
        val keys = sent(start).map(key)
        assertEquals(keys[0], keys[1])
        assertNotEquals(keys[1], keys[2])
    }

    @Test
    fun aChangeSendsOnlyWhatChangedAndCanRemoveTheMusic() = runBlocking {
        given = true
        films = """[{"id":"f1","albumId":"a1","state":"ready","progress":1,"mood":"dreamy","music":{"kind":"track","id":"calm-1"},"title":"Old","subtitle":"Sub","scenes":[{"id":"s1","mediaId":"v1"},{"id":"s2","mediaId":"v2"}],"filmUrl":"/f","editsLeft":1}]"""
        cloud.refresh()
        cloud.edit(cloud.state.value.album!!.films.single())
        assertTrue(cloud.state.value.changes.isEmpty())
        cloud.change(cloud.state.value.form.copy(title = " ", music = null, scenes = setOf("s2")))
        cloud.submit()
        idle()
        assertEquals(listOf("""{"music":null,"scenes":[{"id":"s2"}]}"""), sent("POST /api/highlights/f1/edit"))
    }

    @Test
    fun staysHiddenWhileTheServerHasNoCloudFilms() = runBlocking {
        available = false
        cloud.refresh()
        assertFalse(cloud.state.value.offered)
        assertTrue(sent("GET /api/music").isEmpty())
        refused["GET /api/albums/a1/highlights"] = 404 to "x"
        cloud.refresh()
        assertFalse(cloud.state.value.offered)
        assertNull(cloud.state.value.error)
        // Films made before the switch-off stay reachable.
        refused.clear()
        films = """[{"id":"f1","state":"ready","filmUrl":"/f"}]"""
        cloud.refresh()
        assertTrue(cloud.state.value.offered)
        assertFalse(cloud.state.value.canStart)
    }

    @Test
    fun ownMusicIsCheckedUploadedAndChosen() = runBlocking {
        open()
        val file = File(context.cacheDir, "My song & more.mp3").apply { writeBytes(ByteArray(11)) }
        cloud.uploadMusic(Uri.fromFile(file))
        assertFalse("needs the rights first", cloud.state.value.uploading)
        cloud.setRights(true)
        cloud.uploadMusic(Uri.fromFile(file))
        assertEquals(context.getString(R.string.cloud_problem_music_too_large), until { it.musicError != null && !it.uploading }.musicError)
        file.writeBytes(ByteArray(4))
        cloud.uploadMusic(Uri.fromFile(file))
        val done = until { it.form.music?.kind == "upload" && !it.uploading }
        assertEquals("m1", done.library!!.uploads.single().id)
        assertFalse(done.rights)
        assertTrue(requests.any { it.first.startsWith("POST /api/music?title=") && it.first.endsWith("&rights=true") && it.second.length == 4 })
        cloud.removeMusic(done.library.uploads.single())
        assertNull(until { it.library!!.uploads.isEmpty() }.form.music)
        assertFalse("no copies stay behind", context.cacheDir.list()!!.any { it.startsWith("music-") })
    }

    @Test
    fun nothingIsSentForAnotherAccount() = runBlocking {
        given = true
        open()
        val file = File(context.cacheDir, "song.mp3").apply { writeBytes(ByteArray(4)) }
        api.token = "someone else"
        cloud.setRights(true)
        cloud.uploadMusic(Uri.fromFile(file))
        until { it.musicError != null && !it.uploading }
        cloud.submit()
        idle()
        assertFalse(requests.any { it.first.startsWith("POST") })
        assertFalse("no copies stay behind", context.cacheDir.list()!!.any { it.startsWith("music-") })
    }

    @Test
    fun stale401FromAnotherAccountDoesNotSignOutTheCurrentOne() = runBlocking {
        val arrived = CountDownLatch(1)
        val release = CountDownLatch(1)
        refused["GET /api/highlights/consent"] = 401 to "expired"
        onRequest = { key ->
            if (key == "GET /api/highlights/consent") {
                arrived.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
        }
        var signedOut = false
        api.onUnauthorized = { signedOut = true }
        cloud.loadConsentText()
        assertTrue(arrived.await(5, TimeUnit.SECONDS))
        api.token = "next-account"
        release.countDown()
        until { it.consentFailed }
        assertFalse(signedOut)
    }

    @Test
    fun cancelledLoadFailureDoesNotOverwriteNewerLoad() = runBlocking {
        val arrived = CountDownLatch(1)
        val release = CountDownLatch(1)
        var calls = 0
        refused["GET /api/highlights/consent"] = 500 to "x"
        onRequest = { key ->
            if (key == "GET /api/highlights/consent" && ++calls == 1) {
                arrived.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
        }
        cloud.loadConsentText()
        assertTrue(arrived.await(5, TimeUnit.SECONDS))
        refused.clear()
        cloud.loadConsentText()
        until { it.consentText != null }
        release.countDown()
        delay(200)
        assertFalse(cloud.state.value.consentFailed)
        assertEquals("draft-1+title", cloud.state.value.consentText?.version)
    }

    @Test
    fun aFailedFirstLookIsRepeatedButAMissingFeatureIsNot() = runBlocking {
        val look = "GET /api/albums/a1/highlights"
        refused[look] = 503 to "x"
        val watching = scope.launch { cloud.watch() }
        until { it.stale }
        refused.clear()
        until { it.offered }
        watching.cancel()

        requests.clear()
        refused[look] = 404 to "x"
        val other = CloudHighlights(context, api, scope, "a1", pollMs = 50)
        val watchingOther = scope.launch { other.watch() }
        delay(500)
        watchingOther.cancel()
        assertEquals(1, sent(look).size)
    }

    @Test
    fun errorsNeverShowTheServersText() {
        val codes = listOf(
            "highlights_off", "premium_required", "consent_outdated", "consent_required", "highlight_limit", "highlight_budget", "highlight_busy", "highlight_running",
            "highlight_not_ready", "highlight_not_running", "unknown_scene", "album_empty", "music_unavailable", "music_too_large", "music_limit", "music_length", "music_unreadable",
        )
        val unknown = context.getString(R.string.cloud_problem_unknown)
        for (code in codes) assertNotEquals(code, unknown, context.cloudError(ApiException("SECRET", 409, code)))
        for (error in listOf(ApiException("SECRET", 500, "brand_new"), ApiException("SECRET", 404), IllegalArgumentException("SECRET"))) assertEquals(unknown, context.cloudError(error))
        assertEquals(context.getString(R.string.network_error), context.cloudError(ApiException("x")))
    }

    @Test
    fun onlyFilmsThereIsSomethingToDoWithAreShown() {
        val album = AlbumHighlights(
            AlbumHighlights.Cloud(true),
            listOf("saved", "failed", "ready", "expired", "cancelled", "looking", "something-new").map { CloudFilm(it, it) },
        )
        assertEquals(listOf("ready", "looking"), album.shown.map { it.id })
    }
}
