package com.vhsfamily.app.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.SubcomposeAsyncImage
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication

val Brand = Color(0xFFE50914)
val Tape = Color(0xFFE3DBC4)
val Cinema = Color(0xFF09090B)
val Secondary = Color(0xFFA1A1AA)

private val colors = darkColorScheme(
    primary = Brand,
    onPrimary = Color.White,
    secondary = Tape,
    onSecondary = Color.Black,
    secondaryContainer = Color(0xFF2C2A26),
    onSecondaryContainer = Tape,
    tertiary = Tape,
    background = Cinema,
    onBackground = Color.White,
    surface = Color(0xFF141416),
    onSurface = Color.White,
    surfaceVariant = Color(0xFF1F1F23),
    onSurfaceVariant = Secondary,
    surfaceContainer = Color(0xFF17171A),
    surfaceContainerHigh = Color(0xFF1E1E22),
    surfaceContainerHighest = Color(0xFF26262B),
    error = Color(0xFFFF6B6B),
)

/** Dark cinema theme matching the iOS app, which always renders dark. */
@Composable
fun VhsTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = colors) {
        CompositionLocalProvider(LocalContentColor provides colors.onBackground, content = content)
    }
}

/** Monospaced, tracked caption used for the section eyebrows ("THE HOME COLLECTION"). */
val Eyebrow = TextStyle(fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, fontSize = 11.sp, letterSpacing = 2.sp)
val Mono = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 12.sp)
val SerifTitle = TextStyle(fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 32.sp, lineHeight = 38.sp)

@Composable
fun CinemaBackground(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit) {
    Box(
        modifier
            .fillMaxSize()
            .background(Cinema)
            .background(Brush.radialGradient(listOf(Brand.copy(alpha = 0.19f), Color.Transparent), center = Offset.Zero, radius = 1400f)),
        content = content,
    )
}

/** Logo tile and wordmark, colored for the surface behind it. */
@Composable
fun BrandLogo(modifier: Modifier = Modifier) {
    val scheme = MaterialTheme.colorScheme
    val accent = if (scheme.background.luminance() < 0.5f) Color(0xFFE58F75) else Color(0xFFA04732)
    val name = stringResource(R.string.app_name)
    Row(
        modifier.clearAndSetSemantics { contentDescription = name },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Image(painterResource(R.drawable.ic_brand_mark), null, Modifier.size(52.dp))
        Text(
            buildAnnotatedString {
                append(stringResource(R.string.brand_vhs))
                withStyle(SpanStyle(color = accent, fontStyle = FontStyle.Italic)) { append(stringResource(R.string.brand_family)) }
            },
            color = scheme.onBackground,
            fontFamily = FontFamily.Serif,
            fontSize = 38.sp,
            letterSpacing = (-0.5).sp,
        )
    }
}

/** Cassette illustration used as artwork placeholder and hero image. */
@Composable
fun TapeArtwork(modifier: Modifier = Modifier, large: Boolean = false) {
    Box(modifier.background(Brush.linearGradient(listOf(Color(0xFF2B2B2B), Color(0xFF111111))))) {
        Canvas(Modifier.matchParentSize()) {
            var y = 0f
            while (y < size.height) {
                drawRect(Color.White.copy(alpha = 0.035f), Offset(0f, y), Size(size.width, 1.dp.toPx()))
                y += 4.dp.toPx()
            }
        }
        Column(
            Modifier.align(Alignment.Center).padding(if (large) 30.dp else 16.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("VHS", style = Eyebrow.copy(letterSpacing = 3.sp), color = Color.White)
                Spacer(Modifier.weight(1f))
                Box(Modifier.size(6.dp).clip(CircleShape).background(Brand))
            }
            Row(horizontalArrangement = Arrangement.spacedBy(if (large) 40.dp else 22.dp)) {
                repeat(2) { Reel(if (large) 82.dp else 47.dp) }
            }
            Box(Modifier.fillMaxWidth().height(if (large) 26.dp else 12.dp).background(Tape.copy(alpha = 0.8f))) {
                Box(Modifier.size(5.dp, if (large) 26.dp else 12.dp).background(Brand))
            }
        }
    }
}

@Composable
private fun Reel(diameter: Dp) {
    Canvas(Modifier.size(diameter)) {
        val radius = size.minDimension / 2
        drawCircle(Color.White.copy(alpha = 0.13f), radius - 4.dp.toPx(), style = Stroke(8.dp.toPx()))
        drawCircle(Color.White.copy(alpha = 0.3f), radius - 11.dp.toPx(), style = Stroke(4.dp.toPx()))
        drawCircle(Color.Black, radius - 20.dp.toPx())
    }
}

@Composable
fun CollectionEmpty(title: String, subtitle: String, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box {
            TapeArtwork(Modifier.size(270.dp, 200.dp).rotate(-5f).clip(RoundedCornerShape(22.dp)), large = true)
            Icon(Icons.Outlined.AutoAwesome, null, Modifier.align(Alignment.BottomEnd).size(30.dp), tint = Tape)
        }
        Spacer(Modifier.height(32.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
        Spacer(Modifier.height(12.dp))
        Text(subtitle, Modifier.widthIn(max = 280.dp), style = MaterialTheme.typography.bodyMedium, color = Secondary, textAlign = TextAlign.Center)
    }
}

@Composable
fun ErrorBanner(message: String, modifier: Modifier = Modifier) {
    Row(
        modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(Color.Red.copy(alpha = 0.08f)).padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.ErrorOutline, null, tint = MaterialTheme.colorScheme.error)
        Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}

/** Translucent card standing in for iOS Liquid Glass. */
@Composable
fun GlassCard(modifier: Modifier = Modifier, shape: Shape = RoundedCornerShape(24.dp), padding: Dp = 22.dp, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(Color.White.copy(alpha = 0.06f))
            .border(1.dp, Color.White.copy(alpha = 0.08f), shape)
            .padding(padding),
        content = content,
    )
}

@Composable
fun Eyebrow(text: String, icon: ImageVector, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, null, Modifier.size(14.dp), tint = Tape)
        Text(text, style = Eyebrow, color = Tape)
    }
}

/** Server image (album cover, thumbnail) loaded with the bearer token; the cassette shows while loading or missing. */
@Composable
fun AuthenticatedImage(path: String?, modifier: Modifier = Modifier) {
    Box(modifier) {
        val sample = path?.let { LocalPreviewImages.current[it] }
        if (sample != null && LocalPreviewMode.current) {
            Image(sample, null, Modifier.matchParentSize(), contentScale = ContentScale.Crop)
        } else if (path == null || LocalPreviewMode.current) {
            TapeArtwork(Modifier.matchParentSize())
        } else {
            val api = VhsApplication.instance.api
            val url = runCatching { api.resolve(path).toString() }.getOrNull()
            SubcomposeAsyncImage(
                model = url,
                contentDescription = null,
                modifier = Modifier.matchParentSize(),
                contentScale = ContentScale.Crop,
                loading = { TapeArtwork(Modifier.matchParentSize()) },
                error = { TapeArtwork(Modifier.matchParentSize()) },
            )
        }
    }
}
