package com.vhsfamily.app.ui

import androidx.compose.runtime.staticCompositionLocalOf

/** True in screenshot tests and previews, where network images are replaced with artwork. */
val LocalPreviewMode = staticCompositionLocalOf { false }
