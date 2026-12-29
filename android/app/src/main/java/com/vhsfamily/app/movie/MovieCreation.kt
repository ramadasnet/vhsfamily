package com.vhsfamily.app.movie

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import androidx.annotation.StringRes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.ApiException
import java.io.File
import java.io.IOException
import java.util.UUID

enum class MovieStage(@param:StringRes val label: Int) {
    Picking(R.string.movie_stage_picking),
    Writing(R.string.movie_stage_writing),
    Rendering(R.string.movie_stage_rendering),
}

/** Text to show for [error]: ours when it was written for people, else [fallback], with the technical detail only in the log. */
internal fun Context.movieError(error: Exception, @StringRes fallback: Int): String {
    if (error is ApiException) error.message?.let { return it }
    Log.e("MovieCreation", "Highlights video failed", error)
    return getString(fallback)
}

/** Everything the album highlights screen shows: the setup choices, a running creation, or the finished [movie]. */
data class CreateMovieUiState(
    val albumId: String? = null,
    val albumName: String = "",
    val onDeviceCount: Int = 0,
    val missingCount: Int = 0,
    val checkingMedia: Boolean = false,
    val downloading: Boolean = false,
    val downloadedCount: Int = 0,
    val downloadTotal: Int = 0,
    val downloadProgress: Double = 0.0,
    val mood: MovieMood = MovieMood.Warm,
    val length: Int = 30,
    val stage: MovieStage? = null,
    val progress: Double = 0.0,
    val movie: File? = null,
    val title: String = "",
    val error: String? = null,
    /** Set while another album's film renders, which blocks starting this one. */
    val busyAlbum: String? = null,
    val saving: Boolean = false,
    val uploading: Boolean = false,
    val saved: Boolean = false,
    val queued: Boolean = false,
) {
    val totalCount: Int get() = onDeviceCount + missingCount

    /** The state as seen from [id]: a film, its progress and its errors only show in the album that started them. */
    fun forAlbum(id: String, name: String): CreateMovieUiState = if (albumId == id) copy(albumName = name) else CreateMovieUiState(
        albumId = id,
        albumName = name,
        mood = mood,
        length = length,
        busyAlbum = albumName.takeIf { stage != null || saving || uploading },
    )
}

/**
 * App-wide movie creation scoped to an album, so a film keeps rendering even if the sheet is closed. Working files live
 * in the cache; only the finished movie is kept, until "Make another movie" or a new creation.
 */
class MovieCreation(private val app: VhsApplication) {
    // Anything left here belongs to a process that died mid-creation.
    private val root = File(app.cacheDir, "movies").apply { deleteRecursively() }
    private val mutableState = MutableStateFlow(CreateMovieUiState())
    val state: StateFlow<CreateMovieUiState> = mutableState.asStateFlow()
    private var work: Job? = null
    private var folder: File? = null

    fun setMood(mood: MovieMood) = mutableState.update { it.copy(mood = mood) }

    fun setLength(seconds: Int) = mutableState.update { it.copy(length = seconds) }

    fun setTitle(title: String) = mutableState.update { it.copy(title = title) }

    fun create(albumId: String, albumName: String, sources: List<MovieSource>) {
        val request = state.value
        if (work != null || request.saving || request.uploading) return
        folder?.deleteRecursively()
        val target = request.length.toDouble()
        val directory = File(root, UUID.randomUUID().toString())
        folder = directory
        mutableState.update {
            it.copy(
                albumId = albumId, albumName = albumName, error = null, progress = 0.0, stage = MovieStage.Picking,
                movie = null, title = "", saved = false, queued = false,
            )
        }
        work = app.scope.launch {
            var movie: File? = null
            try {
                directory.mkdirs()
                val moments = MovieAnalysis.run(app, sources, directory, target, request.mood) { fraction ->
                    mutableState.update { it.copy(progress = fraction * 0.3) }
                }
                ensureActive()
                mutableState.update { it.copy(stage = MovieStage.Writing, progress = 0.32) }
                val story = MovieStoryPlanner.make(app, moments, request.mood, albumName)
                ensureActive()
                mutableState.update { it.copy(stage = MovieStage.Rendering, progress = 0.4) }
                val result = MovieRenderer.render(app, story, request.mood, target, directory) { fraction ->
                    mutableState.update { it.copy(progress = 0.4 + fraction * 0.6) }
                }
                ensureActive()
                withContext(Dispatchers.IO) { directory.listFiles()?.filter { it != result }?.forEach { it.deleteRecursively() } }
                movie = result
                mutableState.update { it.copy(title = story.title, movie = result) }
            } catch (error: Exception) {
                if (error !is CancellationException) mutableState.update { it.copy(error = app.movieError(error, R.string.movie_error_create)) }
            } finally {
                if (movie == null) {
                    directory.deleteRecursively()
                    folder = null
                }
                mutableState.update { it.copy(stage = null) }
                work = null
            }
        }
    }

    fun cancel() {
        work?.cancel()
    }

    /** Clears the finished film and its files, keeping the selection and choices for another take. */
    fun reset() {
        folder?.deleteRecursively()
        folder = null
        mutableState.update { it.copy(movie = null, title = "", saved = false, queued = false, error = null) }
    }

    /** Queues the film for the album it was made from; the upload queue copies it before this finishes. */
    fun upload() {
        val current = state.value
        val movie = current.movie ?: return
        if (current.uploading || current.queued) return
        mutableState.update { it.copy(uploading = true, error = null) }
        app.scope.launch {
            try {
                withContext(Dispatchers.IO) { app.uploads.enqueue(localFiles = listOf(movie), albumId = current.albumId, title = current.title.trim()) }
                mutableState.update { it.copy(queued = true) }
            } catch (error: Exception) {
                mutableState.update { it.copy(error = app.movieError(error, R.string.upload_error_queue)) }
            } finally {
                mutableState.update { it.copy(uploading = false) }
            }
        }
    }

    /** Copies the film into Movies/VHS Family through MediaStore; no permission is needed for the app's own files. */
    fun save() {
        val movie = state.value.movie ?: return
        mutableState.update { it.copy(saving = true) }
        app.scope.launch {
            try {
                withContext(Dispatchers.IO) {
                    val resolver = app.contentResolver
                    val name = state.value.title.trim().replace(Regex("""[\\/:*?"<>|]"""), "").ifEmpty { app.getString(R.string.movie_card_brand) }
                    val values = ContentValues().apply {
                        put(MediaStore.Video.Media.DISPLAY_NAME, "$name.mp4")
                        put(MediaStore.Video.Media.MIME_TYPE, "video/mp4")
                        put(MediaStore.Video.Media.RELATIVE_PATH, "${Environment.DIRECTORY_MOVIES}/VHS Family")
                        put(MediaStore.Video.Media.IS_PENDING, 1)
                    }
                    val uri = resolver.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values)
                        ?: throw IOException(app.getString(R.string.movie_error_save))
                    try {
                        resolver.openOutputStream(uri)?.use { output -> movie.inputStream().use { it.copyTo(output) } } ?: throw IOException(app.getString(R.string.movie_error_save))
                        resolver.update(uri, ContentValues().apply { put(MediaStore.Video.Media.IS_PENDING, 0) }, null, null)
                    } catch (error: Exception) {
                        resolver.delete(uri, null, null)
                        throw error
                    }
                }
                mutableState.update { it.copy(saved = true) }
            } catch (error: Exception) {
                mutableState.update { it.copy(error = app.movieError(error, R.string.movie_error_save)) }
            } finally {
                mutableState.update { it.copy(saving = false) }
            }
        }
    }
}
