package com.vhsfamily.app.ui

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.ImageBitmap

/** True in screenshot tests and previews, where network images are replaced with artwork. */
val LocalPreviewMode = staticCompositionLocalOf { false }

/** Sample artwork for preview mode, keyed by server path or content URI; missing keys use each consumer's existing placeholder. */
val LocalPreviewImages = staticCompositionLocalOf { emptyMap<String, ImageBitmap>() }
