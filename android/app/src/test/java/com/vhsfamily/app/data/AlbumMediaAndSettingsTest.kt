package com.vhsfamily.app.data

import android.app.Application
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.exifinterface.media.ExifInterface
import androidx.test.core.app.ApplicationProvider
import com.vhsfamily.app.R
import com.vhsfamily.app.movie.CreateMovieScreen
import com.vhsfamily.app.movie.CreateMovieUiState
import com.vhsfamily.app.movie.MovieStage
import com.vhsfamily.app.movie.movieError
import com.vhsfamily.app.ui.AlbumDetailScreen
import com.vhsfamily.app.ui.AlbumDetailState
import com.vhsfamily.app.ui.FamilySettingsContent
import com.vhsfamily.app.ui.FamilySettingsUiState
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.VhsTheme
import com.vhsfamily.app.upload.UploadMetadata
import com.vhsfamily.app.upload.UploadPreparation
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.net.ServerSocket
import java.util.UUID
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36], qualifiers = "w412dp-h915dp", application = Application::class)
@OptIn(ExperimentalCoroutinesApi::class)
class AlbumMediaAndSettingsTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Application get() = ApplicationProvider.getApplicationContext()

    private fun sampleItem(id: String, photo: Boolean = false, status: String = "ready") = VideoDTO(
        id = id,
        albumId = "a1",
        albumName = "Lisbon",
        title = "Item $id",
        streamUrl = "/media/families/f1/${if (photo) "photos" else "videos"}/$id/source.${if (photo) "jpg" else "mp4"}",
        thumbnailUrl = null,
        mimeType = if (photo) "image/jpeg" else "video/mp4",
        sizeBytes = 1024.0,
        durationSec = if (photo) null else 12.0,
        width = 1920,
        height = 1080,
        status = status,
        mediaType = if (photo) "photo" else "video",
        source = "google_photos",
        recordedAt = 1_780_000_000_000.0,
        location = MediaLocation(38.72, -9.14, "Lisbon"),
        uploadedByName = "Ana",
        createdAt = 1_780_000_000_000.0,
    )

    @Test
    fun albumMediaStoreResolvesCachedVsMissingAndIgnoresTempFiles() = runBlocking {
        val dir = File(context.cacheDir, "test-album-${UUID.randomUUID()}").apply { mkdirs() }
        val index = File(dir, "index.json")
        try {
            val api = ApiClient(context, AppSettings(context))
            val store = AlbumMediaStore(context, api, File(dir, "downloads"), index)
            val localPhoto = sampleItem("p1", photo = true)
            val missingVideo = sampleItem("v1", photo = false)
            val tempOnly = sampleItem("v2", photo = false)
            val uploading = sampleItem("v3", photo = false, status = "uploading")

            val cached = store.targetFile(localPhoto).apply {
                parentFile?.mkdirs()
                writeBytes(ByteArray(1024))
            }
            // A partial .tmp file must never count as on-device.
            File(store.targetFile(tempOnly).parentFile, "${tempOnly.id}.mp4.tmp").writeBytes(byteArrayOf(9, 9))

            val availability = store.resolve(listOf(localPhoto, missingVideo, tempOnly, uploading))
            assertEquals(1, availability.onDeviceCount)
            assertEquals(2, availability.missingCount)
            assertEquals(cached.absolutePath, availability.sources.single().uri.path)
            assertEquals("image/jpeg", availability.sources.single().mimeType)
            assertEquals(38.72, availability.sources.single().latitude!!, 1e-6)
            assertEquals(setOf("v1", "v2"), availability.missing.map { it.id }.toSet())

            // Signing out leaves neither the downloads nor the index of uploaded sources.
            store.recordUploaded("v1", "content://media/picker/1")
            assertTrue(index.exists())
            store.clear()
            assertFalse(index.exists())
            assertFalse(cached.exists())
            assertEquals(0, store.resolve(listOf(localPhoto)).onDeviceCount)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun albumMediaStoreDownloadsMissingMediaAndUpdatesAvailability() = runBlocking {
        val dir = File(context.cacheDir, "test-dl-${UUID.randomUUID()}").apply { mkdirs() }
        val payload = ByteArray(1024) { (it % 251).toByte() }
        ServerSocket(0).use { server ->
            val thread = thread {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    var auth: String? = null
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                        if (line.startsWith("Authorization:", ignoreCase = true)) auth = line.substringAfter(':').trim()
                    }
                    val status = if (auth == "Bearer tok") "200 OK" else "401 Unauthorized"
                    val out = socket.getOutputStream()
                    out.write("HTTP/1.1 $status\r\nContent-Length: ${payload.size}\r\nConnection: close\r\n\r\n".toByteArray())
                    out.write(payload)
                    out.flush()
                }
            }
            try {
                val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
                val api = ApiClient(context, settings).apply { token = "tok" }
                val store = AlbumMediaStore(context, api, File(dir, "downloads"), File(dir, "index.json"))
                val item = sampleItem("p-dl", photo = true)

                assertEquals(1, store.resolve(listOf(item)).missingCount)
                var lastCompleted = -1
                store.downloadMissing(listOf(item)) { completed, total, _ ->
                    assertEquals(1, total)
                    lastCompleted = completed
                }
                assertEquals(1, lastCompleted)

                val after = store.resolve(listOf(item))
                assertEquals(1, after.onDeviceCount)
                assertEquals(0, after.missingCount)
                assertTrue(File(after.sources.single().uri.path!!).readBytes().contentEquals(payload))
            } finally {
                thread.join(2000)
                dir.deleteRecursively()
            }
        }
    }

    @Test
    fun albumMediaStoreCleansUpCancelledDownload() = runBlocking {
        val dir = File(context.cacheDir, "test-cancel-${UUID.randomUUID()}").apply { mkdirs() }
        ServerSocket(0).use { server ->
            val thread = thread {
                runCatching {
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        while (!reader.readLine().isNullOrEmpty()) Unit
                        val out = socket.getOutputStream()
                        out.write("HTTP/1.1 200 OK\r\nContent-Length: 1000000\r\nConnection: close\r\n\r\n".toByteArray())
                        out.write(ByteArray(1024))
                        out.flush()
                        Thread.sleep(5000)
                    }
                }
            }
            try {
                val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
                val api = ApiClient(context, settings).apply { token = "tok" }
                val store = AlbumMediaStore(context, api, File(dir, "downloads"), File(dir, "index.json"))
                val item = sampleItem("v-cancel", photo = false)

                val job = launch {
                    store.downloadMissing(listOf(item)) { _, _, fraction ->
                        if (fraction > 0) throw CancellationException("User cancelled")
                    }
                }
                job.join()
                assertNull(store.cachedFile(item))
                assertEquals(1, store.resolve(listOf(item)).missingCount)
            } finally {
                server.close()
                thread.interrupt()
                dir.deleteRecursively()
            }
        }
    }

    @Test
    fun uploadPreparationExtractsPhotoMetadataAndRejectsSvg() = runBlocking {
        val dir = File(context.cacheDir, "test-photo-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val jpeg = File(dir, "original.jpg")
            val bitmap = Bitmap.createBitmap(640, 480, Bitmap.Config.ARGB_8888)
            jpeg.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 90, it) }
            bitmap.recycle()

            val meta = UploadPreparation.metadata(context, jpeg, date = 1_780_000_000_000L, folder = dir)
            assertEquals("photo", meta.mediaType)
            assertEquals("image/jpeg", meta.mimeType)
            assertNull(meta.durationSec)
            assertEquals(640, meta.width)
            assertEquals(480, meta.height)
            assertTrue(File(dir, "poster.jpg").length() > 0)

            val svg = File(dir, "vector.svg").apply { writeText("<svg xmlns='http://www.w3.org/2000/svg'/>") }
            val error = runCatching { UploadPreparation.metadata(context, svg, date = null, folder = dir) }.exceptionOrNull()
            assertTrue(error is ApiException && error.status == 415)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun legacyUploadMetadataJsonStillDecodes() {
        val json = Json { ignoreUnknownKeys = true }
        val legacy = """{"filename":"original.mp4","mimeType":"video/mp4","sizeBytes":1000,"title":"Trip","durationSec":12.5,"width":1920,"height":1080}"""
        val decoded = json.decodeFromString(UploadMetadata.serializer(), legacy)
        assertEquals("video", decoded.mediaType)
        assertEquals(12.5, decoded.durationSec!!, 1e-6)
    }

    @Test
    fun familySettingsEndpointsWorkIncludingNoContentDeletes() = runBlocking {
        val requests = mutableListOf<Pair<String, String>>()
        ServerSocket(0).use { server ->
            val thread = thread {
                repeat(3) {
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        val requestLine = reader.readLine() ?: return@use
                        val parts = requestLine.split(' ')
                        var contentLength = 0
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) break
                            if (line.startsWith("Content-Length:", ignoreCase = true)) {
                                contentLength = line.substringAfter(':').trim().toIntOrNull() ?: 0
                            }
                        }
                        val body = if (contentLength > 0) {
                            CharArray(contentLength).also { reader.read(it, 0, contentLength) }.concatToString()
                        } else {
                            ""
                        }
                        synchronized(requests) { requests += parts[0] to parts[1] }
                        val response = when {
                            parts[0] == "PATCH" && parts[1] == "/api/family" -> {
                                val out = """{"id":"f1","name":"Ramadas Home","plan":"premium","createdAt":1780000000000}"""
                                "HTTP/1.1 200 OK\r\nContent-Length: ${out.length}\r\nConnection: close\r\n\r\n$out"
                            }
                            parts[0] == "DELETE" -> "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                            else -> "HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                        }
                        socket.getOutputStream().write(response.toByteArray())
                        socket.getOutputStream().flush()
                        assertNotNull(body)
                    }
                }
            }
            Dispatchers.setMain(Dispatchers.Unconfined)
            try {
                val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
                val api = ApiClient(context, settings).apply { token = "tok" }
                val updated: FamilyDTO = api.request("/api/family", "PATCH", UpdateFamilyBody("Ramadas Home"))
                assertEquals("Ramadas Home", updated.name)
                api.requestNoContent("/api/family/invites/i1", "DELETE")
                api.requestNoContent("/api/family/members/u2", "DELETE")
            } finally {
                Dispatchers.resetMain()
                thread.join(2000)
            }
        }
        assertEquals(
            listOf("PATCH" to "/api/family", "DELETE" to "/api/family/invites/i1", "DELETE" to "/api/family/members/u2"),
            requests,
        )
    }

    @Test
    fun albumDetailShowsAddMediaAndCreateHighlights() {
        val album = AlbumDTO("a1", "Lisbon", null, null, "ready", 0, 1, 0.0, 0.0)
        val detail = AlbumDetail(album, listOf(sampleItem("v1")), listOf(sampleItem("p1", photo = true)))
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true) {
                VhsTheme {
                    AlbumDetailScreen(album, AlbumDetailState(detail, loading = false), emptyList(), null, {}, {}, {}, {}, {}, {}, {})
                }
            }
        }
        compose.onNodeWithText(context.getString(R.string.add_media)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.create_highlights)).assertIsDisplayed().assertIsEnabled()
        compose.onNodeWithText(context.getString(R.string.album_photos_section)).assertExists()
    }

    @Test
    fun createHighlightsUsesOnDeviceByDefaultAndRequiresDownloadWhenZero() {
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true) {
                VhsTheme {
                    CreateMovieScreen(
                        CreateMovieUiState(albumId = "a1", albumName = "Lisbon", onDeviceCount = 3, missingCount = 4),
                        {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
                    )
                }
            }
        }
        compose.onNodeWithText("3 of 7 items on this device").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText("Download 4 missing items").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.movie_make)).performScrollTo().assertIsEnabled()
    }

    @Test
    fun createHighlightsDisablesMakeWhenZeroOnDevice() {
        compose.setContent {
            CompositionLocalProvider(LocalPreviewMode provides true) {
                VhsTheme {
                    CreateMovieScreen(
                        CreateMovieUiState(albumId = "a1", albumName = "Lisbon", onDeviceCount = 0, missingCount = 5),
                        {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {},
                    )
                }
            }
        }
        compose.onNodeWithText("0 of 5 items on this device").performScrollTo().assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.movie_make)).performScrollTo().assertIsNotEnabled()
    }

    @Test
    fun familySettingsRestrictsRenameToOwner() {
        val family = FamilyDTO("f1", "Ramadas", "premium", 0.0)
        compose.setContent {
            VhsTheme {
                FamilySettingsContent(
                    FamilySettingsUiState(
                        loading = false,
                        details = FamilyDetailsResponse(family, listOf(FamilyMemberDTO("u2", "Igor", null, null, "member"))),
                        currentUserId = "u2",
                        isOwner = false,
                    ),
                    {}, {}, {}, {}, {}, {}, {}, {},
                )
            }
        }
        compose.onNodeWithText(context.getString(R.string.family_owner_only_rename)).assertIsDisplayed()
        compose.onNodeWithText(context.getString(R.string.family_save)).assertDoesNotExist()
    }

    @Test
    fun finishedFilmStaysWithTheAlbumThatMadeIt() {
        val film = CreateMovieUiState(albumId = "a1", albumName = "Lisbon", movie = File("film.mp4"), title = "Lisbon")
        assertEquals(film, film.forAlbum("a1", "Lisbon"))
        val other = film.forAlbum("a2", "Berlin")
        assertNull(other.movie)
        assertNull(other.busyAlbum)
        val rendering = film.copy(movie = null, stage = MovieStage.Rendering).forAlbum("a2", "Berlin")
        assertNull(rendering.stage)
        assertEquals("Lisbon", rendering.busyAlbum)
    }

    @Test
    fun partialAndFailedDownloadsNeverCountAsOnDevice() = runBlocking {
        val body = "a".repeat(1000)
        // The item says 1024 bytes: a short body with no Content-Length, one cut off before its Content-Length, an empty file and an error page.
        val responses = listOf(
            "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n$body",
            "HTTP/1.1 200 OK\r\nContent-Length: 1024\r\nConnection: close\r\n\r\n$body",
            "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n$body",
        )
        for (response in responses) {
            val dir = File(context.cacheDir, "test-partial-${UUID.randomUUID()}")
            ServerSocket(0).use { server ->
                val answering = thread {
                    server.accept().use { socket ->
                        val reader = socket.getInputStream().bufferedReader()
                        while (!reader.readLine().isNullOrEmpty()) Unit
                        socket.getOutputStream().apply { write(response.toByteArray()); flush() }
                    }
                }
                try {
                    val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
                    val store = AlbumMediaStore(context, ApiClient(context, settings), File(dir, "downloads"), File(dir, "index.json"))
                    val item = sampleItem("v1")
                    // Left by an earlier version that didn't check sizes.
                    store.targetFile(item).apply { parentFile?.mkdirs(); writeBytes(ByteArray(1000)) }
                    assertEquals(1, store.resolve(listOf(item)).missingCount)
                    val error = runCatching { store.downloadMissing(listOf(item)) }.exceptionOrNull()
                    assertTrue("$error", error is ApiException)
                    assertEquals(context.getString(R.string.movie_error_download), error!!.message)
                    assertEquals(1, store.resolve(listOf(item)).missingCount)
                    assertTrue(File(dir, "downloads").listFiles().orEmpty().none { it.name.endsWith(".tmp") })
                } finally {
                    answering.join(2_000)
                    dir.deleteRecursively()
                }
            }
        }
    }

    @Test
    fun aWholeFileCountsWhenTheSizeOnRecordIsWrong() = runBlocking {
        val dir = File(context.cacheDir, "test-old-size-${UUID.randomUUID()}")
        ServerSocket(0).use { server ->
            // Answers once: a second download would fail.
            val answering = thread {
                server.accept().use { socket ->
                    val reader = socket.getInputStream().bufferedReader()
                    while (!reader.readLine().isNullOrEmpty()) Unit
                    socket.getOutputStream().apply { write("HTTP/1.1 200 OK\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n${"a".repeat(1000)}".toByteArray()); flush() }
                }
                server.close()
            }
            try {
                val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
                val store = AlbumMediaStore(context, ApiClient(context, settings), File(dir, "downloads"), File(dir, "index.json"))
                val item = sampleItem("v1")
                store.downloadMissing(listOf(item))
                answering.join(2_000)
                assertEquals(1, store.resolve(listOf(item)).onDeviceCount)
                store.downloadMissing(listOf(item))
                assertEquals(1000L, store.cachedFile(item)!!.length())
            } finally {
                dir.deleteRecursively()
            }
        }
    }

    @Test
    fun movieErrorsHideTechnicalDetails() {
        val fallback = context.getString(R.string.movie_error_create)
        assertEquals(fallback, context.movieError(NullPointerException("Attempt to read from field 'java.util.HashMap pj2.a'"), R.string.movie_error_create))
        assertEquals("Ready to show", context.movieError(ApiException("Ready to show"), R.string.movie_error_create))
    }

    @Test
    fun cancellingAStalledDownloadStopsPromptly() = runBlocking {
        val dir = File(context.cacheDir, "test-stall-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            ServerSocket(0).use { server ->
                val settings = AppSettings(context)
                settings.setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl())
                val api = ApiClient(context, settings)
                val target = File(dir, "v1.mp4")
                val job = launch(Dispatchers.IO) { api.downloadToFile("/media/v1.mp4", target) }
                // Accepts the connection and never answers.
                withContext(Dispatchers.IO) { server.accept() }.use {
                    withTimeout(5_000) { job.cancelAndJoin() }
                }
                assertTrue(job.isCancelled)
                assertFalse(target.exists())
            }
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun oldUploadSourcesAreReleasedUnlessAnUploadNeedsThem() {
        val dir = File(context.cacheDir, "test-grants-${UUID.randomUUID()}").apply { mkdirs() }
        val resolver = context.contentResolver
        fun uri(n: Int) = "content://media/picker/$n"
        fun granted() = resolver.persistedUriPermissions.map { it.uri.toString() }.toSet()
        try {
            val index = File(dir, "index.json")
            val api = ApiClient(context, AppSettings(context))
            val last = AlbumMediaStore.MAX_SOURCES + 2
            for (n in 0..last) resolver.takePersistableUriPermission(Uri.parse(uri(n)), Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val store = AlbumMediaStore(context, api, File(dir, "downloads"), index)
            // Source 0 is queued again, and video 1 is recorded again, which makes it the newest.
            for (n in 0 until AlbumMediaStore.MAX_SOURCES) store.recordUploaded("v$n", uri(n))
            store.recordUploaded("v1", uri(1))
            assertEquals(last + 1, granted().size)
            // A new store reads the index back, so the order has to survive a restart.
            val reopened = AlbumMediaStore(context, api, File(dir, "downloads"), index)
            for (n in AlbumMediaStore.MAX_SOURCES..last) reopened.recordUploaded("v$n", uri(n), inUse = setOf(uri(0)))

            assertEquals((0..last).map(::uri).toSet() - uri(2) - uri(3), granted())
            assertFalse(index.readText().contains("\"v0\""))
            assertTrue(index.readText().contains("\"v1\""))
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun photoLocationIsKeptForTheServer() = runBlocking {
        val dir = File(context.cacheDir, "test-gps-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val file = File(dir, "original.jpg")
            file.outputStream().use { Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }
            assertNull(UploadPreparation.metadata(context, file, null, dir).location)
            ExifInterface(file).apply { setLatLong(-33.9, 18.5); saveAttributes() }
            val location = UploadPreparation.metadata(context, file, null, dir).location!!
            assertEquals(-33.9, location.latitude, 1e-4)
            assertEquals(18.5, location.longitude, 1e-4)
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun rotatedPhotoReportsDisplayedSize() = runBlocking {
        val dir = File(context.cacheDir, "test-exif-${UUID.randomUUID()}").apply { mkdirs() }
        try {
            val file = File(dir, "original.jpg")
            file.outputStream().use { Bitmap.createBitmap(40, 20, Bitmap.Config.ARGB_8888).compress(Bitmap.CompressFormat.JPEG, 90, it) }
            ExifInterface(file).apply { setAttribute(ExifInterface.TAG_ORIENTATION, "6"); saveAttributes() }
            val metadata = UploadPreparation.metadata(context, file, null, dir)
            assertEquals(20 to 40, metadata.width to metadata.height)
        } finally {
            dir.deleteRecursively()
        }
    }
}
