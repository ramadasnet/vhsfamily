package com.vhsfamily.app.movie

import android.text.format.DateFormat
import android.util.Log
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.annotation.StringRes
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.LibraryMusic
import androidx.compose.material.icons.outlined.Pause
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.PlayArrow
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LifecycleStartEffect
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.CloudFilm
import com.vhsfamily.app.data.ConsentText
import com.vhsfamily.app.data.MusicChoice
import com.vhsfamily.app.data.MusicItem
import com.vhsfamily.app.data.MusicLibrary
import com.vhsfamily.app.data.VideoDTO
import com.vhsfamily.app.ui.AuthenticatedImage
import com.vhsfamily.app.ui.Brand
import com.vhsfamily.app.ui.ErrorBanner
import com.vhsfamily.app.ui.GlassCard
import com.vhsfamily.app.ui.LocalPreviewMode
import com.vhsfamily.app.ui.Mono
import com.vhsfamily.app.ui.Secondary
import com.vhsfamily.app.ui.SerifTitle
import com.vhsfamily.app.ui.Tape
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale
import kotlin.math.roundToInt

/** What the cloud part of the highlights screen can ask for. */
class CloudActions(
    val onForm: (CloudForm) -> Unit = {},
    val onSubmit: () -> Unit = {},
    val onBack: () -> Unit = {},
    val onStop: (CloudFilm) -> Unit = {},
    val onSave: (CloudFilm) -> Unit = {},
    val onChange: (CloudFilm) -> Unit = {},
    val onRemove: (CloudFilm) -> Unit = {},
    val onPrivacy: () -> Unit = {},
    val onPeople: (Boolean) -> Unit = {},
    val onAi: (Boolean) -> Unit = {},
    val onReloadConsent: () -> Unit = {},
    val onSavePrivacy: () -> Unit = {},
    val onWithdraw: () -> Unit = {},
    val onReloadMusic: () -> Unit = {},
    val onRights: (Boolean) -> Unit = {},
    val onPickMusic: () -> Unit = {},
    val onRemoveMusic: (MusicItem) -> Unit = {},
)

/** Stateless cloud part of the highlights screen: the films and a new one, a change to a film, or the consent text. */
@Composable
fun CloudHighlightsContent(albumName: String, media: List<VideoDTO>, state: CloudHighlightsState, actions: CloudActions) {
    Column(verticalArrangement = Arrangement.spacedBy(22.dp)) {
        when (state.step) {
            CloudStep.Films -> FilmsStep(albumName, media, state, actions)
            CloudStep.Edit -> EditStep(media, state, actions)
            CloudStep.Consent -> ConsentStep(state, actions, R.string.cloud_consent_agree, actions.onSubmit)
            CloudStep.Privacy -> ConsentStep(state, actions, R.string.cloud_consent_save, actions.onSavePrivacy)
        }
    }
}

/** Films can't be made in the cloud now, but consent given before can still be taken back. */
@Composable
fun CloudConsentFooter(state: CloudHighlightsState, onWithdraw: () -> Unit) {
    Column {
        Messages(state)
        if (state.album?.cloud?.consent?.stored == true) {
            TextButton(onClick = onWithdraw, enabled = !state.pending) { Text(stringResource(R.string.cloud_consent_withdraw)) }
        }
    }
}

@Composable
private fun FilmsStep(albumName: String, media: List<VideoDTO>, state: CloudHighlightsState, actions: CloudActions) {
    val album = state.album ?: return
    val cloud = album.cloud
    val hasMedia = media.any { it.status == "ready" && it.source != "highlights" }
    Text(albumName, style = SerifTitle)
    Messages(state)
    if (state.stale && state.making) Text(stringResource(R.string.cloud_update_failed), color = Secondary)
    if (state.starting && !album.making) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            Text(stringResource(R.string.cloud_starting), color = Secondary)
        }
    }
    album.shown.forEach { film -> FilmCard(film, changeable = cloud.available && !state.making, pending = state.pending, actions = actions) }
    when {
        !cloud.available -> Text(stringResource(if (cloud.needsPremium) R.string.cloud_problem_premium else R.string.cloud_problem_off), color = Secondary)
        !hasMedia -> Text(stringResource(R.string.cloud_empty), color = Secondary)
        state.canStart -> {
            Text(stringResource(R.string.cloud_explainer), color = Secondary)
            Text(pluralStringResource(R.plurals.cloud_left, cloud.filmsLeft, cloud.filmsLeft), color = Tape)
            NewFilmForm(state, actions)
        }
        !state.making -> Text(pluralStringResource(R.plurals.cloud_none_left, cloud.limits.films, cloud.limits.films, nextMonth()), color = Secondary)
    }
    if (cloud.consent.stored) {
        if (cloud.available) {
            TextButton(onClick = actions.onPrivacy, enabled = !state.pending) { Text(stringResource(R.string.cloud_privacy_choices)) }
        } else {
            TextButton(onClick = actions.onWithdraw, enabled = !state.pending) { Text(stringResource(R.string.cloud_consent_withdraw)) }
        }
    }
}

@Composable
private fun Messages(state: CloudHighlightsState) {
    state.error?.let { ErrorBanner(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    state.notice?.let {
        Row(
            Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.CheckCircle, null, tint = Tape)
            Text(stringResource(it), color = Tape)
        }
    }
}

// --- films ---

@Composable
private fun FilmCard(film: CloudFilm, changeable: Boolean, pending: Boolean, actions: CloudActions) {
    var deleting by remember(film.id) { mutableStateOf(false) }
    GlassCard {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (film.state == "failed") {
                Text(stringResource(R.string.cloud_failed), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("${stringResource(filmError(film.error))} ${stringResource(R.string.cloud_failed_free)}", color = Secondary)
                OutlinedButton(onClick = { actions.onRemove(film) }, enabled = !pending) { Text(stringResource(R.string.cloud_dismiss)) }
            }
            if (film.making) MakingFilm(film, pending) { actions.onStop(film) }
            film.filmUrl?.let { url ->
                CloudFilmPlayer(url, film.posterUrl, film.portrait)
                if (!film.making) {
                    Text(stringResource(R.string.cloud_ready), color = Tape, fontWeight = FontWeight.SemiBold)
                    Text(film.title?.ifBlank { null } ?: stringResource(R.string.cloud_film), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                    film.error?.let { ErrorBanner("${stringResource(R.string.cloud_change_failed)} ${stringResource(filmError(it))}") }
                    film.expiresAt?.let { Text(stringResource(R.string.cloud_only_you, longDate(it)), color = Secondary) }
                    if (film.skipped > 0) Text(pluralStringResource(R.plurals.cloud_skipped, film.skipped, film.skipped), color = Secondary)
                    Button(onClick = { actions.onSave(film) }, enabled = !pending, modifier = Modifier.fillMaxWidth()) {
                        ButtonLabel(Icons.Outlined.PhotoLibrary, stringResource(R.string.cloud_save))
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (changeable && film.editsLeft > 0) {
                            FilledTonalButton(onClick = { actions.onChange(film) }, enabled = !pending) {
                                ButtonLabel(Icons.Outlined.Tune, stringResource(R.string.cloud_change))
                            }
                        }
                        OutlinedButton(onClick = { deleting = true }, enabled = !pending) {
                            ButtonLabel(Icons.Outlined.Delete, stringResource(R.string.cloud_delete))
                        }
                    }
                }
            }
        }
    }
    if (deleting) {
        ConfirmDelete(stringResource(R.string.cloud_delete_confirm), onDismiss = { deleting = false }) { actions.onRemove(film) }
    }
}

@Composable
private fun MakingFilm(film: CloudFilm, pending: Boolean, onStop: () -> Unit) {
    val label = when (film.state) {
        "looking" -> R.string.cloud_state_looking
        "choosing" -> R.string.cloud_state_choosing
        "rendering" -> R.string.cloud_state_rendering
        else -> R.string.cloud_state_queued
    }
    val progress = film.progress.coerceIn(0.0, 1.0)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            stringResource(label),
            Modifier.weight(1f).semantics { liveRegion = LiveRegionMode.Polite },
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
        )
        Text("${(progress * 100).roundToInt()}%", style = Mono, color = Tape)
    }
    LinearProgressIndicator(progress = { progress.toFloat() }, Modifier.fillMaxWidth(), color = Brand)
    Text(stringResource(R.string.cloud_leave), color = Secondary)
    if (film.filmUrl != null) Text(stringResource(R.string.cloud_changing), color = Secondary)
    OutlinedButton(onClick = onStop, enabled = !pending) { ButtonLabel(Icons.Outlined.Close, stringResource(R.string.cloud_stop)) }
}

@StringRes
private fun filmError(error: String?): Int = when (error) {
    "no_moments" -> R.string.cloud_error_no_moments
    "budget" -> R.string.cloud_error_budget
    "music" -> R.string.cloud_error_music
    else -> R.string.cloud_error_engine
}

/** Streams the film with the bearer token. Nothing plays until the viewer asks for it. */
@OptIn(UnstableApi::class)
@Composable
private fun CloudFilmPlayer(url: String, posterUrl: String?, portrait: Boolean) {
    val modifier = Modifier.fillMaxWidth().height(if (portrait) 440.dp else 190.dp).clip(RoundedCornerShape(16.dp)).background(Color.Black)
    if (LocalPreviewMode.current) {
        AuthenticatedImage(posterUrl, modifier)
        return
    }
    val context = LocalContext.current
    val player = remember(url) {
        val api = VhsApplication.instance.api
        ExoPlayer.Builder(context)
            .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(api.authorizedHttp)))
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .build().apply {
                setMediaItem(MediaItem.fromUri(api.resolve(url).toString()))
                prepare()
            }
    }
    DisposableEffect(player) { onDispose { player.release() } }
    LifecycleStartEffect(player) { onStopOrDispose { player.pause() } }
    AndroidView(
        factory = { PlayerView(it).apply { layoutParams = ViewGroup.LayoutParams(-1, -1) } },
        modifier = modifier,
        // A changed film has another address and so another player.
        update = { it.player = player },
    )
}

// --- form ---

@Composable
private fun NewFilmForm(state: CloudHighlightsState, actions: CloudActions) {
    val form = state.form
    SectionTitle(stringResource(R.string.movie_set_the_mood))
    MoodPicker(form.mood) { actions.onForm(form.copy(mood = it)) }
    LengthPicker(form.seconds) { actions.onForm(form.copy(seconds = it)) }
    Text(stringResource(R.string.cloud_length_hint), style = MaterialTheme.typography.bodySmall, color = Secondary)
    OutlinedTextField(
        form.title, { actions.onForm(form.copy(title = it.take(TITLE_LENGTH))) }, Modifier.fillMaxWidth(),
        label = { Text(stringResource(R.string.movie_title)) }, supportingText = { Text(stringResource(R.string.cloud_title_hint)) }, singleLine = true,
    )
    MusicPicker(state, actions)
    val given = state.album?.cloud?.consent?.given == true
    SubmitButton(state, if (given) R.string.cloud_start else R.string.cloud_continue, enabled = state.musicReady, onClick = actions.onSubmit)
}

@Composable
private fun EditStep(media: List<VideoDTO>, state: CloudHighlightsState, actions: CloudActions) {
    val film = state.editing ?: return
    val form = state.form
    Text(stringResource(R.string.cloud_change_title), Modifier.semantics { heading() }, style = SerifTitle)
    Text(pluralStringResource(R.plurals.cloud_changes_left, film.editsLeft, film.editsLeft), color = Tape)
    SectionTitle(stringResource(R.string.movie_set_the_mood))
    MoodPicker(form.mood) { actions.onForm(form.copy(mood = it)) }
    OutlinedTextField(
        form.title, { actions.onForm(form.copy(title = it.take(TITLE_LENGTH))) }, Modifier.fillMaxWidth(),
        label = { Text(stringResource(R.string.movie_title)) }, singleLine = true,
    )
    OutlinedTextField(
        form.subtitle, { actions.onForm(form.copy(subtitle = it.take(SUBTITLE_LENGTH))) }, Modifier.fillMaxWidth(),
        label = { Text(stringResource(R.string.cloud_subtitle)) }, singleLine = true,
    )
    MusicPicker(state, actions)
    SectionTitle(stringResource(R.string.cloud_moments))
    Text(stringResource(R.string.cloud_moments_hint), style = MaterialTheme.typography.bodySmall, color = Secondary)
    val thumbnails = remember(media) { media.associate { it.id to (it.thumbnailUrl ?: it.streamUrl.takeIf { _ -> it.isPhoto }) } }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        film.scenes.withIndex().chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { (index, scene) ->
                    SceneTile(index + 1, thumbnails[scene.mediaId], scene.id in form.scenes, Modifier.weight(1f)) { kept ->
                        actions.onForm(form.copy(scenes = if (kept) form.scenes + scene.id else form.scenes - scene.id))
                    }
                }
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
    Messages(state)
    val given = state.album?.cloud?.consent?.given == true
    SubmitButton(state, if (given) R.string.cloud_apply else R.string.cloud_continue, enabled = form.scenes.isNotEmpty() && state.changes.isNotEmpty(), onClick = actions.onSubmit)
    TextButton(onClick = actions.onBack, enabled = !state.pending, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.cancel)) }
}

@Composable
private fun SceneTile(number: Int, thumbnail: String?, kept: Boolean, modifier: Modifier, onKept: (Boolean) -> Unit) {
    val label = stringResource(R.string.cloud_moment, number)
    val shape = RoundedCornerShape(12.dp)
    Box(
        modifier
            .aspectRatio(1f)
            .clip(shape)
            .border(2.dp, if (kept) Brand else Color.Transparent, shape)
            .toggleable(kept, role = Role.Checkbox, onValueChange = onKept)
            .semantics { contentDescription = label },
    ) {
        AuthenticatedImage(thumbnail, Modifier.matchParentSize().alpha(if (kept) 1f else 0.35f))
        Checkbox(kept, null, Modifier.align(Alignment.TopStart).padding(6.dp).clip(RoundedCornerShape(4.dp)).background(Color.Black.copy(alpha = 0.5f)))
    }
}

@Composable
private fun SubmitButton(state: CloudHighlightsState, @StringRes label: Int, enabled: Boolean, onClick: () -> Unit) {
    Button(onClick = onClick, enabled = enabled && !state.pending && !state.uploading && !state.removing, modifier = Modifier.fillMaxWidth()) {
        Icon(Icons.Outlined.AutoFixHigh, null, Modifier.size(18.dp))
        Spacer(Modifier.size(8.dp))
        Text(stringResource(if (state.pending) R.string.cloud_starting else label), Modifier.padding(vertical = 8.dp))
    }
}

// --- music ---

@Composable
private fun MusicPicker(state: CloudHighlightsState, actions: CloudActions) {
    val form = state.form
    val library = state.library
    val listener = rememberTrackListener()
    var removing by remember { mutableStateOf<MusicItem?>(null) }
    var open by rememberSaveable { mutableStateOf(false) }
    val select = { choice: MusicChoice? -> actions.onForm(form.copy(music = choice)) }
    SectionTitle(stringResource(R.string.cloud_music))
    GlassCard(shape = RoundedCornerShape(20.dp), padding = 6.dp) {
        when {
            state.libraryFailed && library == null -> Column(Modifier.padding(12.dp)) {
                Text(stringResource(R.string.cloud_music_load_failed), color = Secondary)
                TextButton(onClick = actions.onReloadMusic) { Text(stringResource(R.string.try_again)) }
            }
            library == null -> Box(Modifier.fillMaxWidth().padding(16.dp), Alignment.Center) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) }
            !open -> {
                val current = library.all.find { it.choice == form.music }
                Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    MusicLabel(current, Modifier.weight(1f))
                    current?.let { ListenButton(it, listener) }
                }
                TextButton(onClick = { open = true }) { ButtonLabel(Icons.Outlined.LibraryMusic, stringResource(R.string.cloud_music_choose)) }
            }
            else -> {
                Column(Modifier.selectableGroup()) {
                    MusicRow(null, form.music == null, listener, { select(null) })
                    MusicGroup(R.string.cloud_music_tracks, library.tracks.sortedByDescending { it.mood == form.mood.id }, form.music, listener, select)
                    MusicGroup(R.string.cloud_music_uploads, library.uploads, form.music, listener, select, canRemove = !state.pending && !state.removing) { removing = it }
                }
                if (library.upload.available) MusicUpload(state, library, actions)
                TextButton(onClick = { open = false }) { Text(stringResource(R.string.cloud_music_hide)) }
            }
        }
    }
    (listener.error ?: state.musicError)?.let { ErrorBanner(it, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) }
    removing?.let { item ->
        ConfirmDelete(stringResource(R.string.cloud_music_remove_confirm, item.title), onDismiss = { removing = null }) {
            listener.stop()
            actions.onRemoveMusic(item)
        }
    }
}

@Composable
private fun MusicGroup(
    @StringRes title: Int,
    items: List<MusicItem>,
    selected: MusicChoice?,
    listener: TrackListener,
    onSelect: (MusicChoice?) -> Unit,
    canRemove: Boolean = false,
    onRemove: ((MusicItem) -> Unit)? = null,
) {
    if (items.isEmpty()) return
    HorizontalDivider(Modifier.padding(vertical = 6.dp), color = Color.White.copy(alpha = 0.08f))
    Text(stringResource(title), Modifier.padding(horizontal = 12.dp, vertical = 6.dp), style = MaterialTheme.typography.labelMedium, color = Tape)
    items.forEach { item -> MusicRow(item, selected == item.choice, listener, { onSelect(item.choice) }, canRemove, onRemove?.let { { it(item) } }) }
}

@Composable
private fun MusicRow(item: MusicItem?, selected: Boolean, listener: TrackListener, onSelect: () -> Unit, canRemove: Boolean = false, onRemove: (() -> Unit)? = null) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier.weight(1f).heightIn(min = 56.dp).clip(RoundedCornerShape(12.dp)).selectable(selected, role = Role.RadioButton, onClick = onSelect).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            RadioButton(selected, null)
            MusicLabel(item)
        }
        item?.let { ListenButton(it, listener) }
        if (item != null && onRemove != null) {
            IconButton(onClick = onRemove, enabled = canRemove) { Icon(Icons.Outlined.Delete, stringResource(R.string.cloud_music_remove, item.title), tint = Secondary) }
        }
    }
}

@Composable
private fun MusicLabel(item: MusicItem?, modifier: Modifier = Modifier) {
    val mood = MovieMood.entries.find { it.id == item?.mood }?.let { stringResource(it.label) }
    Column(modifier.padding(vertical = 6.dp)) {
        Text(item?.title ?: stringResource(R.string.cloud_music_none), fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(
            if (item == null) stringResource(R.string.cloud_music_none_hint) else listOfNotNull(item.artist, mood, trackLength(item.seconds)).joinToString(" · "),
            style = MaterialTheme.typography.bodySmall, color = Secondary, maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun ListenButton(item: MusicItem, listener: TrackListener) {
    val playing = listener.playing == item.choice
    IconButton(onClick = { listener.toggle(item) }) {
        Icon(
            if (playing) Icons.Outlined.Pause else Icons.Outlined.PlayArrow,
            stringResource(if (playing) R.string.cloud_music_pause else R.string.cloud_music_listen, item.title),
            tint = Tape,
        )
    }
}

@Composable
private fun MusicUpload(state: CloudHighlightsState, library: MusicLibrary, actions: CloudActions) {
    val limits = library.upload
    HorizontalDivider(Modifier.padding(vertical = 6.dp), color = Color.White.copy(alpha = 0.08f))
    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (library.uploads.size >= limits.maxFiles) {
            Text(pluralStringResource(R.plurals.cloud_music_full, limits.maxFiles, limits.maxFiles), color = Secondary)
            return@Column
        }
        CheckRow(stringResource(R.string.cloud_music_rights), state.rights, !state.uploading, actions.onRights)
        FilledTonalButton(onClick = actions.onPickMusic, enabled = state.rights && !state.uploading) {
            ButtonLabel(Icons.Outlined.Upload, stringResource(if (state.uploading) R.string.cloud_music_uploading else R.string.cloud_music_upload))
        }
        Text(
            stringResource(R.string.cloud_music_upload_hint, (limits.maxBytes / 1_048_576).toInt(), limits.minSeconds.toInt(), (limits.maxSeconds / 60).toInt()),
            style = MaterialTheme.typography.bodySmall, color = Secondary,
        )
    }
}

/** Plays one track at a time, to listen before choosing. */
private class TrackListener(private val unplayable: String, private val create: () -> ExoPlayer) {
    var playing by mutableStateOf<MusicChoice?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    private var player: ExoPlayer? = null

    fun toggle(item: MusicItem) {
        error = null
        if (playing == item.choice) return stop()
        val current = player ?: create().also { created ->
            player = created
            created.addListener(object : Player.Listener {
                override fun onPlaybackStateChanged(state: Int) {
                    if (state == Player.STATE_ENDED) playing = null
                }

                override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
                    // Another app took over the sound.
                    if (!playWhenReady) playing = null
                }

                override fun onPlayerError(failure: PlaybackException) {
                    Log.w("CloudHighlights", "Track can't be played: ${failure.errorCodeName}")
                    playing = null
                    error = unplayable
                }
            })
        }
        current.setMediaItem(MediaItem.fromUri(VhsApplication.instance.api.resolve(item.url).toString()))
        current.prepare()
        current.play()
        playing = item.choice
    }

    fun stop() {
        player?.pause()
        playing = null
    }

    fun release() {
        player?.release()
        player = null
    }
}

@OptIn(UnstableApi::class)
@Composable
private fun rememberTrackListener(): TrackListener {
    val context = LocalContext.current
    val unplayable = stringResource(R.string.cloud_music_listen_failed)
    val listener = remember {
        TrackListener(unplayable) {
            ExoPlayer.Builder(context)
                .setMediaSourceFactory(DefaultMediaSourceFactory(OkHttpDataSource.Factory(VhsApplication.instance.api.authorizedHttp)))
                .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .build()
        }
    }
    DisposableEffect(listener) { onDispose { listener.release() } }
    LifecycleStartEffect(listener) { onStopOrDispose { listener.stop() } }
    return listener
}

// --- consent ---

/** The server's own wording. Agreeing is impossible without it; withdrawing isn't. */
@Composable
private fun ConsentStep(state: CloudHighlightsState, actions: CloudActions, @StringRes action: Int, onAction: () -> Unit) {
    val text = state.consentText
    when {
        text != null -> ConsentWording(text, state, actions)
        state.consentFailed -> {
            ErrorBanner(stringResource(R.string.cloud_consent_load_failed))
            FilledTonalButton(onClick = actions.onReloadConsent) { Text(stringResource(R.string.try_again)) }
        }
        else -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            Text(stringResource(R.string.cloud_consent_loading), color = Secondary)
        }
    }
    Messages(state)
    Button(onClick = onAction, enabled = text != null && state.people && !state.pending, modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(if (state.pending && state.step == CloudStep.Consent) R.string.cloud_starting else action), Modifier.padding(vertical = 8.dp))
    }
    if (state.step == CloudStep.Privacy) {
        OutlinedButton(onClick = actions.onWithdraw, enabled = !state.pending, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.cloud_consent_withdraw)) }
    }
    TextButton(onClick = actions.onBack, enabled = !state.pending, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.cancel)) }
}

@Composable
private fun ConsentWording(text: ConsentText, state: CloudHighlightsState, actions: CloudActions) {
    val links = LocalUriHandler.current
    Text(text.title, Modifier.semantics { heading() }, style = SerifTitle)
    Text(text.intro)
    text.sections.forEach { section ->
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(section.title, fontWeight = FontWeight.SemiBold)
            Text(section.text, color = Secondary)
        }
    }
    TextButton(onClick = { try { links.openUri(VhsApplication.instance.api.resolve(text.policyUrl).toString()) } catch (_: Exception) {} }) { Text(text.policy) }
    GlassCard(shape = RoundedCornerShape(16.dp), padding = 12.dp) { CheckRow(text.people, state.people, !state.pending, actions.onPeople) }
    text.ai?.let { ai ->
        GlassCard(shape = RoundedCornerShape(16.dp), padding = 12.dp) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(ai.title, fontWeight = FontWeight.SemiBold, color = Tape)
                CheckRow(ai.label, state.ai, !state.pending, actions.onAi)
                Text(ai.intro, color = Secondary)
                ai.uses.forEach { Text("•  $it", Modifier.padding(start = 8.dp), color = Secondary) }
                ai.details.forEach { Text(it, color = Secondary) }
            }
        }
    }
}

// --- shared pieces ---

@Composable
private fun CheckRow(label: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled = enabled, role = Role.Checkbox, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Checkbox(checked, null, enabled = enabled)
        Text(label, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun ConfirmDelete(text: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        text = { Text(text) },
        confirmButton = {
            TextButton(onClick = {
                onDismiss()
                onConfirm()
            }) { Text(stringResource(R.string.cloud_delete), color = MaterialTheme.colorScheme.error) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
private fun SectionTitle(text: String) =
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)

@Composable
private fun ButtonLabel(icon: ImageVector, text: String) {
    Icon(icon, null, Modifier.size(18.dp))
    Spacer(Modifier.size(8.dp))
    Text(text)
}

private const val TITLE_LENGTH = 60
private const val SUBTITLE_LENGTH = 80

private fun trackLength(seconds: Double): String = seconds.roundToInt().let { String.format(Locale.ROOT, "%d:%02d", it / 60, it % 60) }

@Composable
private fun longDate(epochMs: Double): String =
    DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(LocalConfiguration.current.locales[0]).withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(epochMs.toLong()))

/** The allowance renews with each UTC month. */
@Composable
private fun nextMonth(): String {
    val locale = LocalConfiguration.current.locales[0]
    return LocalDate.now(ZoneOffset.UTC).plusMonths(1).withDayOfMonth(1).format(DateTimeFormatter.ofPattern(DateFormat.getBestDateTimePattern(locale, "dMMMM"), locale))
}
