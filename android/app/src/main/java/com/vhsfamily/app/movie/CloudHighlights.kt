package com.vhsfamily.app.movie

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import androidx.annotation.StringRes
import com.vhsfamily.app.R
import com.vhsfamily.app.data.AlbumHighlights
import com.vhsfamily.app.data.ApiClient
import com.vhsfamily.app.data.ApiException
import com.vhsfamily.app.data.CloudFilm
import com.vhsfamily.app.data.CloudFilmBody
import com.vhsfamily.app.data.ConsentBody
import com.vhsfamily.app.data.ConsentText
import com.vhsfamily.app.data.MusicChoice
import com.vhsfamily.app.data.MusicItem
import com.vhsfamily.app.data.MusicLibrary
import com.vhsfamily.app.data.SignedInAs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.plus
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.io.File
import java.io.IOException
import java.util.Locale
import java.util.UUID

enum class CloudStep { Films, Edit, Consent, Privacy }

/** Choices for a new film, or for a change to a finished one. */
data class CloudForm(
    val mood: MovieMood = MovieMood.Warm,
    val seconds: Int = 60,
    val title: String = "",
    val subtitle: String = "",
    val music: MusicChoice? = null,
    /** Ids of the scenes that stay in the film. */
    val scenes: Set<String> = emptySet(),
)

data class CloudHighlightsState(
    /** Null until the server answered, which also covers servers without cloud films. */
    val album: AlbumHighlights? = null,
    /** The last look at the films failed; [album] is what was known before. */
    val stale: Boolean = false,
    /** A film was started, and [album] doesn't show it yet. */
    val starting: Boolean = false,
    val step: CloudStep = CloudStep.Films,
    val form: CloudForm = CloudForm(),
    /** The film being changed; null for a new one. */
    val editing: CloudFilm? = null,
    val pending: Boolean = false,
    val error: String? = null,
    @param:StringRes val notice: Int? = null,
    val library: MusicLibrary? = null,
    val libraryFailed: Boolean = false,
    val uploading: Boolean = false,
    val removing: Boolean = false,
    val musicError: String? = null,
    /** The member confirmed that they may use the music they upload. */
    val rights: Boolean = false,
    val consentText: ConsentText? = null,
    val consentFailed: Boolean = false,
    val people: Boolean = false,
    val ai: Boolean = false,
) {
    val available: Boolean get() = album?.cloud?.available == true

    /** Whether there is anything to show in the cloud part of the screen. */
    val offered: Boolean get() = available || !album?.shown.isNullOrEmpty()
    val making: Boolean get() = starting || album?.making == true
    val canStart: Boolean get() = available && !making && album!!.cloud.filmsLeft > 0

    /** A new film waits for the tracks, or it would be made without music before the member could choose. */
    val musicReady: Boolean get() = editing != null || library != null

    /** Only what the member changed; empty when nothing did, because a change that changes nothing would still use one up. */
    val changes: JsonObject get() = buildJsonObject {
        val film = editing ?: return@buildJsonObject
        val before = film.toForm()
        if (form.mood != before.mood) put("mood", form.mood.id)
        if (form.title.isNotBlank() && form.title.trim() != before.title) put("title", form.title.trim())
        if (form.subtitle.trim() != before.subtitle) put("subtitle", form.subtitle.trim())
        // Null is a choice too: no music.
        if (form.music != before.music) put("music", form.music?.let { Json.encodeToJsonElement(it) } ?: JsonNull)
        if (form.scenes != before.scenes) putJsonArray("scenes") {
            film.scenes.filter { it.id in form.scenes }.forEach { addJsonObject { put("id", it.id) } }
        }
    }
}

/** The mood's name in the API. */
internal val MovieMood.id: String get() = name.lowercase(Locale.ROOT)

internal fun CloudFilm.toForm() = CloudForm(
    mood = MovieMood.entries.find { it.id == mood } ?: MovieMood.Warm,
    title = title.orEmpty(),
    subtitle = subtitle.orEmpty(),
    music = music,
    scenes = scenes.map { it.id }.toSet(),
)

/** Explains in the user's language why a request about films or music failed. The server's own text is never shown. */
internal fun Context.cloudError(error: Exception): String {
    val api = error as? ApiException
    val known = when (api?.code) {
        "highlights_off" -> R.string.cloud_problem_off
        "premium_required" -> R.string.cloud_problem_premium
        "consent_outdated" -> R.string.cloud_problem_consent_outdated
        "consent_required" -> R.string.cloud_problem_consent_required
        "highlight_limit" -> R.string.cloud_problem_limit
        "highlight_budget" -> R.string.cloud_problem_budget
        "highlight_busy" -> R.string.cloud_problem_busy
        "highlight_running" -> R.string.cloud_problem_running
        "highlight_not_ready" -> R.string.cloud_problem_not_ready
        "highlight_not_running" -> R.string.cloud_problem_not_running
        "unknown_scene" -> R.string.cloud_problem_unknown_scene
        "album_empty" -> R.string.cloud_empty
        "music_unavailable" -> R.string.cloud_problem_music_unavailable
        "music_too_large" -> R.string.cloud_problem_music_too_large
        "music_limit" -> R.string.cloud_problem_music_limit
        "music_length" -> R.string.cloud_problem_music_length
        "music_unreadable" -> R.string.cloud_problem_music_unreadable
        else -> null
    }
    if (known != null) return getString(known)
    if (api?.status == 401) return getString(R.string.session_expired)
    if (error is IOException && api?.status == null) return getString(R.string.network_error)
    Log.w("CloudHighlights", "Request failed: ${api?.status ?: error.javaClass.simpleName}")
    return getString(R.string.cloud_problem_unknown)
}

/**
 * Cloud films of one album. The server makes and keeps them, so this only asks how far they are: leaving the screen or
 * closing the app changes nothing. Requests run in a scope that outlives the screen, so they aren't cut off halfway, but
 * only for the account that opened it.
 */
class CloudHighlights(
    private val context: Context,
    private val api: ApiClient,
    scope: CoroutineScope,
    private val albumId: String,
    private val onSaved: () -> Unit = {},
    private val pollMs: Long = 5000,
) {
    private val scope = scope + SignedInAs(api.token)
    private val mutable = MutableStateFlow(CloudHighlightsState())
    val state: StateFlow<CloudHighlightsState> = mutable.asStateFlow()
    private val refreshing = Mutex()

    /** Sent again when a request is repeated, so a lost answer doesn't lead to a second film. */
    private var requestKey = UUID.randomUUID().toString()

    /** A new film starts with a track that suits its mood, until the member chooses something. */
    private var musicChosen = false

    /** The last look failed in a way that may pass, or films are known; a server that has no cloud films isn't asked again. */
    private var retry = false

    // One request each, so an older answer never replaces a newer one.
    private var consentJob: Job? = null
    private var musicJob: Job? = null

    /** Looks at the films now, and every few seconds while one is being made. Runs until cancelled. */
    suspend fun watch() {
        refresh()
        while (true) {
            delay(pollMs)
            if (state.value.making || retry) refresh()
        }
    }

    // One at a time, so an older answer never replaces a newer one.
    suspend fun refresh() = refreshing.withLock {
        try {
            val album: AlbumHighlights = api.request("/api/albums/$albumId/highlights")
            retry = false
            if (album.making) requestKey = UUID.randomUUID().toString()
            mutable.update {
                val next = it.copy(album = album, stale = false, starting = false)
                // A film is being made after all, for example because only the answer got lost.
                if (album.making && it.step in setOf(CloudStep.Edit, CloudStep.Consent)) next.copy(step = CloudStep.Films, editing = null, form = CloudForm(), error = null) else next
            }
            if (state.value.step == CloudStep.Films && album.making) musicChosen = false
            if (state.value.available && state.value.library == null && musicJob?.isActive != true) loadMusic() else suggestMusic()
        } catch (error: Exception) {
            if (error is CancellationException) throw error
            retry = state.value.album != null || (error as? ApiException)?.transient == true
            mutable.update { it.copy(stale = true) }
        }
    }

    private fun act(work: suspend () -> Unit) {
        if (state.value.pending) return
        mutable.update { it.copy(pending = true, error = null, notice = null) }
        scope.launch {
            try {
                work()
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                mutable.update { it.copy(error = context.cloudError(error)) }
            }
            refresh()
            mutable.update { it.copy(pending = false) }
        }
    }

    // --- films ---

    fun stop(film: CloudFilm) = act { api.requestNoContent("/api/highlights/${film.id}/cancel", "POST") }

    fun remove(film: CloudFilm) = act { api.requestNoContent("/api/highlights/${film.id}") }

    fun save(film: CloudFilm) = act {
        api.requestNoContent("/api/highlights/${film.id}/save", "POST")
        mutable.update { it.copy(notice = R.string.cloud_saved) }
        onSaved()
    }

    fun edit(film: CloudFilm) {
        musicChosen = true
        mutable.update { it.copy(step = CloudStep.Edit, editing = film, form = film.toForm(), error = null, notice = null, musicError = null) }
    }

    fun change(form: CloudForm) {
        if (form.music != state.value.form.music) musicChosen = true
        mutable.update { it.copy(form = form) }
        suggestMusic()
    }

    /** One step back. False when there is none, so the screen itself should close. */
    fun back(): Boolean {
        val current = state.value
        if (current.step == CloudStep.Films) return false
        if (current.pending) return true
        if (current.step == CloudStep.Consent && current.editing != null) {
            mutable.update { it.copy(step = CloudStep.Edit, error = null) }
        } else {
            // The choices for a new film stay; those of an abandoned change don't.
            if (current.editing != null) musicChosen = false
            mutable.update { it.copy(step = CloudStep.Films, editing = null, form = if (it.editing != null) CloudForm() else it.form, error = null) }
            suggestMusic()
        }
        return true
    }

    /** Makes or changes the film. Without the member's consent it asks for that first; called there, it agrees and goes on. */
    fun submit() {
        val current = state.value
        val album = current.album ?: return
        if (current.pending || current.uploading || current.removing || !current.musicReady) return
        val asking = current.step == CloudStep.Consent
        if (!asking && !album.cloud.consent.given) return askConsent()
        act {
            var agreed = !asking
            try {
                if (asking) {
                    agree()
                    agreed = true
                }
                val film = current.editing
                if (film != null) {
                    api.requestNoContent("/api/highlights/${film.id}/edit", "POST", current.changes.toString())
                } else {
                    val form = current.form
                    val body = CloudFilmBody(requestKey, form.mood.id, form.seconds, form.title.trim().ifEmpty { null }, form.music)
                    api.requestNoContent("/api/albums/$albumId/highlights", "POST", api.json.encodeToString(CloudFilmBody.serializer(), body))
                }
                requestKey = UUID.randomUUID().toString()
                musicChosen = false
                mutable.update { it.copy(starting = true, step = CloudStep.Films, editing = null, form = CloudForm()) }
                suggestMusic()
            } catch (error: ApiException) {
                when {
                    // The wording changed, or consent was withdrawn elsewhere.
                    error.code == "consent_required" || error.code == "consent_outdated" -> askConsent()
                    asking && agreed -> mutable.update { it.copy(step = if (it.editing != null) CloudStep.Edit else CloudStep.Films) }
                }
                throw error
            }
        }
    }

    // --- consent ---

    /** Nothing is ticked for the member. */
    private fun askConsent() {
        mutable.update { it.copy(step = CloudStep.Consent, people = false, ai = false, error = null) }
        loadConsentText()
    }

    fun openPrivacy() {
        mutable.update { it.copy(step = CloudStep.Privacy, people = false, ai = false, error = null, notice = null) }
        loadConsentText()
    }

    /** Always asked again: agreeing is only possible to the wording the server has now. */
    fun loadConsentText() {
        consentJob?.cancel()
        mutable.update { it.copy(consentText = null, consentFailed = false) }
        consentJob = scope.launch {
            try {
                val text: ConsentText = api.request("/api/highlights/consent")
                mutable.update {
                    // Earlier choices are only shown for the wording they were made for; anything else has to be read and ticked again.
                    val earlier = it.album?.cloud?.consent?.takeIf { consent -> it.step == CloudStep.Privacy && consent.given && consent.version == text.version }
                    it.copy(consentText = text, people = earlier != null, ai = earlier?.ai == true)
                }
            } catch (error: Exception) {
                coroutineContext.ensureActive()
                if (error is CancellationException) throw error
                mutable.update { it.copy(consentFailed = true) }
            }
        }
    }

    fun setPeople(value: Boolean) = mutable.update { it.copy(people = value) }

    fun setAi(value: Boolean) = mutable.update { it.copy(ai = value) }

    private suspend fun agree() {
        val current = state.value
        val text = current.consentText
        check(text != null && current.people) { "Nothing was agreed to" }
        val body = ConsentBody(text.version, current.ai && text.ai != null)
        api.requestNoContent("/api/highlights/consent", "PUT", api.json.encodeToString(ConsentBody.serializer(), body))
    }

    fun savePrivacy() = act {
        try {
            agree()
        } catch (error: ApiException) {
            if (error.code == "consent_outdated") loadConsentText()
            throw error
        }
        mutable.update { it.copy(step = CloudStep.Films, notice = R.string.cloud_consent_updated) }
    }

    fun withdraw() = act {
        api.requestNoContent("/api/highlights/consent")
        mutable.update { it.copy(step = CloudStep.Films, notice = R.string.cloud_consent_withdrawn) }
    }

    // --- music ---

    fun loadMusic() {
        musicJob?.cancel()
        mutable.update { it.copy(libraryFailed = false) }
        musicJob = scope.launch {
            try {
                val library: MusicLibrary = api.request("/api/music")
                mutable.update { it.copy(library = library) }
                suggestMusic()
            } catch (error: Exception) {
                coroutineContext.ensureActive()
                if (error is CancellationException) throw error
                mutable.update { it.copy(libraryFailed = true) }
            }
        }
    }

    private fun suggestMusic() {
        if (musicChosen) return
        mutable.update { current ->
            val track = current.library?.tracks?.find { it.mood == current.form.mood.id } ?: return@update current
            current.copy(form = current.form.copy(music = track.choice))
        }
    }

    fun setRights(value: Boolean) = mutable.update { it.copy(rights = value) }

    fun uploadMusic(uri: Uri) {
        val current = state.value
        val limits = current.library?.upload ?: return
        if (current.uploading || !current.rights) return
        mutable.update { it.copy(uploading = true, musicError = null) }
        scope.launch {
            val copy = File(context.cacheDir, "music-${UUID.randomUUID()}")
            try {
                val (name, type) = withContext(Dispatchers.IO) { copyMusic(uri, copy, limits.maxBytes.toLong()) }
                val url = api.resolve("/api/music").newBuilder().addQueryParameter("title", name).addQueryParameter("rights", "true").build()
                val added = api.upload(url.toString(), MusicItem.serializer(), copy, type)
                musicChosen = true
                mutable.update {
                    it.copy(library = it.library?.copy(uploads = it.library.uploads + added), form = it.form.copy(music = added.choice), rights = false)
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                mutable.update { it.copy(musicError = context.cloudError(error)) }
            } finally {
                copy.delete()
                mutable.update { it.copy(uploading = false) }
            }
        }
    }

    /** Copies the picked file, because the server needs its exact size first. Returns its name and type. */
    private fun copyMusic(uri: Uri, target: File, maxBytes: Long): Pair<String, String> {
        val resolver = context.contentResolver
        val unreadable = { ApiException("Unreadable music file", 422, "music_unreadable") }
        try {
            val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null }
            val input = resolver.openInputStream(uri) ?: throw unreadable()
            input.use {
                target.outputStream().use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var copied = 0L
                    while (true) {
                        val read = it.read(buffer)
                        if (read < 0) break
                        copied += read
                        if (copied > maxBytes) throw ApiException("Music file too large", 413, "music_too_large")
                        output.write(buffer, 0, read)
                    }
                }
            }
            return (name?.takeIf { it.isNotBlank() } ?: context.getString(R.string.cloud_music)) to (resolver.getType(uri) ?: "application/octet-stream")
        } catch (error: Exception) {
            // Reading the file failed, which has nothing to do with the connection.
            if (error is ApiException || error is CancellationException) throw error
            throw unreadable()
        }
    }

    fun removeMusic(item: MusicItem) {
        if (state.value.pending || state.value.removing) return
        mutable.update { it.copy(removing = true, musicError = null) }
        scope.launch {
            try {
                api.requestNoContent("/api/music/upload/${item.id}")
                mutable.update {
                    it.copy(
                        library = it.library?.copy(uploads = it.library.uploads - item),
                        form = if (it.form.music == item.choice) it.form.copy(music = null) else it.form,
                    )
                }
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                mutable.update { it.copy(musicError = context.cloudError(error)) }
            } finally {
                mutable.update { it.copy(removing = false) }
            }
        }
    }
}
