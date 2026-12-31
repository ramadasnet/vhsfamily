package com.vhsfamily.app.data

import kotlinx.serialization.Serializable

/** The member's cloud films of an album, and whether they can make another one: GET /api/albums/:id/highlights. */
@Serializable
data class AlbumHighlights(val cloud: Cloud, val films: List<CloudFilm> = emptyList()) {
    /** [available] is false while the server or the plan doesn't offer it; earlier films are still listed. */
    @Serializable
    data class Cloud(val available: Boolean, val needsPremium: Boolean = false, val filmsLeft: Int = 0, val limits: Limits = Limits(), val consent: Consent = Consent())

    @Serializable
    data class Limits(val films: Int = 0, val edits: Int = 0)

    /** [given] covers only the wording with this [version]; [stored] is true while any consent is kept and can be withdrawn. */
    @Serializable
    data class Consent(val version: String = "", val given: Boolean = false, val stored: Boolean = false, val ai: Boolean = false)

    /** Films there is something to do with. A failed one only matters until the next. */
    val shown: List<CloudFilm> get() = films.filterIndexed { index, film -> film.making || film.state == "ready" || (film.state == "failed" && index == 0) }
    val making: Boolean get() = films.any { it.making }
}

@Serializable
data class CloudFilm(
    val id: String,
    val state: String,
    val progress: Double = 0.0,
    val mood: String = "",
    val portrait: Boolean = false,
    val music: MusicChoice? = null,
    val title: String? = null,
    val subtitle: String? = null,
    val scenes: List<Scene> = emptyList(),
    /** Set as soon as there is a film; during a re-edit it is still the previous one. */
    val filmUrl: String? = null,
    val posterUrl: String? = null,
    val skipped: Int = 0,
    val error: String? = null,
    val editsLeft: Int = 0,
    val expiresAt: Double? = null,
) {
    val making: Boolean get() = state in setOf("queued", "looking", "choosing", "rendering")

    @Serializable
    data class Scene(val id: String, val mediaId: String)
}

/** One of the app's own tracks (`track`) or the member's music (`upload`). */
@Serializable
data class MusicChoice(val kind: String, val id: String)

@Serializable
data class MusicItem(
    val kind: String,
    val id: String,
    val title: String,
    val seconds: Double,
    val url: String,
    val artist: String? = null,
    val mood: String? = null,
) {
    val choice: MusicChoice get() = MusicChoice(kind, id)
}

/** Sizes and lengths are settings, which don't have to be whole numbers. */
@Serializable
data class MusicLibrary(val tracks: List<MusicItem> = emptyList(), val uploads: List<MusicItem> = emptyList(), val upload: UploadLimits = UploadLimits()) {
    @Serializable
    data class UploadLimits(val available: Boolean = false, val maxBytes: Double = 0.0, val minSeconds: Double = 0.0, val maxSeconds: Double = 0.0, val maxFiles: Int = 0)

    val all: List<MusicItem> get() = tracks + uploads
}

/** The wording the member agrees to. [version] goes back with the answer, so it always names the text that was shown. */
@Serializable
data class ConsentText(
    val version: String,
    val title: String,
    val intro: String,
    val sections: List<Section>,
    val people: String,
    val ai: Ai? = null,
    val policy: String,
    val policyUrl: String,
) {
    @Serializable
    data class Section(val title: String, val text: String)

    @Serializable
    data class Ai(val title: String, val label: String, val intro: String, val uses: List<String>, val details: List<String>)
}

@Serializable
data class ConsentBody(val version: String, val ai: Boolean)

@Serializable
data class CloudFilmBody(val requestKey: String, val mood: String, val seconds: Int, val title: String? = null, val music: MusicChoice? = null)
