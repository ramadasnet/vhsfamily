package net.ramadas.vhsfamily.movie

import android.net.Uri
import androidx.compose.runtime.Composable

/** Create tab and trip "Create a movie" flow. Placeholder; implemented in the movie package. */
@Composable
fun CreateMovieRoute(
    preselected: List<Uri> = emptyList(),
    suggestedAlbumName: String? = null,
    suggestedAlbumId: String? = null,
    onSettings: () -> Unit = {},
    onClose: (() -> Unit)? = null,
) {}
