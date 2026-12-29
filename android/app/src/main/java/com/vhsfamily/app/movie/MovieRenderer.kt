package com.vhsfamily.app.movie

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Typeface
import android.net.Uri
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.graphics.createBitmap
import androidx.core.graphics.withClip
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.audio.DefaultGainProvider
import androidx.media3.common.audio.GainProcessor
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.BitmapOverlay
import androidx.media3.effect.FrameDropEffect
import androidx.media3.effect.MatrixTransformation
import androidx.media3.effect.OverlayEffect
import androidx.media3.common.OverlaySettings
import androidx.media3.effect.Presentation
import androidx.media3.effect.RgbMatrix
import androidx.media3.effect.StaticOverlaySettings
import androidx.media3.common.Effect
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.EncoderUtil
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.vhsfamily.app.R
import com.vhsfamily.app.data.ApiException
import java.io.File
import kotlin.math.max
import kotlin.math.min

/**
 * Scene lengths in seconds, one per moment, following MovieRenderer.swift: photos share what is left after videos take
 * up to 70% of the budget, and a video-only selection may make a shorter film than [target]. [overlap] is the time
 * each transition steals from the timeline (the fade on iOS, where scenes cross-dissolve; 0 for fade-through-black).
 */
internal fun sceneDurations(moments: List<MovieMoment>, mood: MovieMood, target: Double, overlap: Double): List<Double> {
    val photos = moments.count { it.video == null }
    val transitions = overlap * (moments.size + 1)
    val maximum = 4 + moments.sumOf { it.duration } - transitions
    val total = if (photos > 0) target else min(target, maximum)
    val budget = total - 4 + transitions
    val videoDurations = moments.map { if (it.video == null) 0.0 else min(it.duration, max(3.0, 5 / mood.photoWeight)) }
    val videoSum = videoDurations.sum()
    val videoScale = min(1.0, (if (photos > 0) budget * 0.7 else budget) / max(0.1, videoSum))
    val photoDuration = if (photos > 0) (budget - videoSum * videoScale) / photos else 0.0
    return moments.mapIndexed { index, moment -> if (moment.video == null) photoDuration else videoDurations[index] * videoScale }
}

/** Fade length: the mood's transition, capped at a third of the shortest video moment. */
internal fun fadeDuration(moments: List<MovieMoment>, mood: MovieMood): Double =
    min(mood.transition, (moments.filter { it.video != null }.minOfOrNull { it.duration } ?: 3.0) / 3)

/**
 * Renders the film with Media3 Transformer: title card, each moment (photos with a Ken Burns drift toward the face,
 * video segments with their original audio), end card. Scenes fade through black; captions show between the fades.
 */
@OptIn(UnstableApi::class)
object MovieRenderer {
    private const val FPS = 30
    private const val CARD_SECONDS = 2.0

    suspend fun render(context: Context, story: MovieStory, mood: MovieMood, target: Double, folder: File, progress: (Double) -> Unit): File {
        if (story.moments.isEmpty()) throw ApiException(context.getString(R.string.movie_error_choose_first))
        // Drawing and encoding the card bitmaps stays off the main thread; Transformer itself runs on the main looper.
        val composition = withContext(Dispatchers.Default) {
            val portrait = story.moments.count { it.portrait } > story.moments.size / 2
            val width = if (portrait) 1080 else 1920
            val height = if (portrait) 1920 else 1080
            val fade = fadeDuration(story.moments, mood)
            val durations = sceneDurations(story.moments, mood, target, overlap = 0.0)
            val items = mutableListOf<EditedMediaItem>()
            items += card(File(folder, "title.png"), story.title, context.getString(R.string.movie_card_family_original), width, height, fade)
            for ((index, moment) in story.moments.withIndex()) {
                val caption = story.captions.getOrNull(index).orEmpty()
                items += scene(moment, durations[index], caption, mood, width, height, fade)
            }
            items += card(File(folder, "end.png"), context.getString(R.string.movie_card_brand), context.getString(R.string.movie_card_moments), width, height, fade)
            val sequence = if (story.moments.any { it.video != null }) EditedMediaItemSequence.withAudioAndVideoFrom(items) else EditedMediaItemSequence.withVideoFrom(items)
            // Phones often record HLG; the grade and captions assume SDR, and HDR cannot mix with the SDR stills.
            Composition.Builder(sequence).setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL).build()
        }
        val output = File(folder, "family-film.mp4").apply { delete() }
        withContext(Dispatchers.Main) { export(context, composition, output, progress) }
        progress(1.0)
        return output
    }

    /** Runs the export on the main looper, polling progress; cancelling the coroutine cancels the Transformer. */
    private suspend fun export(context: Context, composition: Composition, output: File, progress: (Double) -> Unit) = coroutineScope {
        val result = CompletableDeferred<Unit>()
        val transformer = Transformer.Builder(context)
            .setVideoMimeType(if (EncoderUtil.getSupportedEncoders(MimeTypes.VIDEO_H265).isNotEmpty()) MimeTypes.VIDEO_H265 else MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    result.complete(Unit)
                }

                override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                    val encoder = exportException.errorCode == ExportException.ERROR_CODE_ENCODER_INIT_FAILED ||
                        exportException.errorCode == ExportException.ERROR_CODE_ENCODING_FORMAT_UNSUPPORTED
                    Log.e("MovieRenderer", "Export failed: ${exportException.errorCodeName}", exportException)
                    result.completeExceptionally(ApiException(context.getString(if (encoder) R.string.movie_error_encoder else R.string.movie_error_create)))
                }
            })
            .build()
        transformer.start(composition, output.path)
        val holder = ProgressHolder()
        val polling = launch {
            while (true) {
                if (transformer.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) progress(holder.progress / 100.0 * 0.98)
                delay(250)
            }
        }
        try {
            result.await()
        } catch (error: CancellationException) {
            transformer.cancel()
            throw error
        } finally {
            polling.cancel()
        }
    }

    private fun card(file: File, title: String, subtitle: String, width: Int, height: Int, fade: Double): EditedMediaItem {
        val bitmap = cardBitmap(title, subtitle, width, height)
        file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        bitmap.recycle()
        val clock = SceneClock(CARD_SECONDS)
        val item = MediaItem.Builder().setUri(Uri.fromFile(file)).setImageDurationMs((CARD_SECONDS * 1000).toLong()).build()
        return EditedMediaItem.Builder(item)
            .setFrameRate(FPS)
            .setEffects(Effects(emptyList(), listOf(Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP), FadeEffect(clock, fade))))
            .build()
    }

    private fun scene(moment: MovieMoment, duration: Double, caption: String, mood: MovieMood, width: Int, height: Int, fade: Double): EditedMediaItem {
        val clock = SceneClock(duration)
        val effects = mutableListOf<Effect>()
        val video = moment.video
        if (video != null) effects += FrameDropEffect.createDefaultFrameDropEffect(FPS.toFloat())
        effects += Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_SCALE_TO_FIT_WITH_CROP)
        if (video == null) effects += KenBurns(clock, focusInFrame(moment, width, height))
        effects += GradeEffect(gradeMatrix(mood))
        if (caption.isNotEmpty()) effects += OverlayEffect(listOf(CaptionOverlay(captionBitmap(caption, width, height), clock, fade, 320f / height - 1f)))
        effects += FadeEffect(clock, fade)
        if (video == null) {
            val item = MediaItem.Builder().setUri(Uri.fromFile(moment.image)).setImageDurationMs((duration * 1000).toLong()).build()
            return EditedMediaItem.Builder(item).setFrameRate(FPS).setEffects(Effects(emptyList(), effects)).build()
        }
        val clipping = MediaItem.ClippingConfiguration.Builder()
            .setStartPositionMs((moment.start * 1000).toLong())
            .setEndPositionMs(((moment.start + duration) * 1000).toLong())
            .build()
        val item = MediaItem.Builder().setUri(Uri.fromFile(video)).setClippingConfiguration(clipping).build()
        val rampUs = (min(fade, duration / 3) * 1_000_000).toLong()
        val clipUs = (duration * 1_000_000).toLong()
        val gain = DefaultGainProvider.Builder(1f)
            .addFadeAt(0, rampUs, DefaultGainProvider.FADE_IN_LINEAR)
            .addFadeAt(max(0, clipUs - rampUs), rampUs, DefaultGainProvider.FADE_OUT_LINEAR)
            .build()
        return EditedMediaItem.Builder(item).setEffects(Effects(listOf(GainProcessor(gain)), effects)).build()
    }

    /** Maps the face focus from the source image into the cropped output frame. */
    private fun focusInFrame(moment: MovieMoment, width: Int, height: Int): Pair<Float, Float> {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(moment.image.path, bounds)
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return moment.focusX to moment.focusY
        val image = bounds.outWidth.toFloat() / bounds.outHeight
        val frame = width.toFloat() / height
        return if (image > frame) {
            ((moment.focusX - 0.5f) * image / frame + 0.5f).coerceIn(0f, 1f) to moment.focusY
        } else {
            moment.focusX to ((moment.focusY - 0.5f) * frame / image + 0.5f).coerceIn(0f, 1f)
        }
    }

    /**
     * Scene-local time. Effects receive composition timestamps, so the first (earliest) frame a scene sees marks its
     * start; this holds whether Media3 passes global or per-item timestamps.
     */
    private class SceneClock(val duration: Double) {
        private var origin = Long.MAX_VALUE

        fun seconds(presentationTimeUs: Long): Double {
            if (presentationTimeUs < origin) origin = presentationTimeUs
            return (presentationTimeUs - origin) / 1_000_000.0
        }

        fun fraction(presentationTimeUs: Long): Double = if (duration <= 0) 0.0 else (seconds(presentationTimeUs) / duration).coerceIn(0.0, 1.0)
    }

    /** Zoom 1 → 1.12 drifting from the centre toward the face, never showing past the frame edges. */
    private class KenBurns(private val clock: SceneClock, private val focus: Pair<Float, Float>) : MatrixTransformation {
        override fun getMatrix(presentationTimeUs: Long): Matrix {
            val fraction = clock.fraction(presentationTimeUs).toFloat()
            val zoom = 1 + 0.12f * fraction
            val limit = 1 - 1 / zoom
            val x = (2 * (0.5f + (focus.first - 0.5f) * fraction) - 1).coerceIn(-limit, limit)
            val y = (1 - 2 * (0.5f + (focus.second - 0.5f) * fraction)).coerceIn(-limit, limit)
            return Matrix().apply {
                setScale(zoom, zoom)
                postTranslate(-x * zoom, -y * zoom)
            }
        }
    }

    /** Fades in from and out to black over [fade] seconds. */
    private class FadeEffect(private val clock: SceneClock, private val fade: Double) : RgbMatrix {
        override fun getMatrix(presentationTimeUs: Long, useHdr: Boolean): FloatArray {
            val local = clock.seconds(presentationTimeUs)
            val alpha = if (fade <= 0) 1f else min(1.0, min(local, clock.duration - local - 1.0 / FPS) / fade).coerceIn(0.0, 1.0).toFloat()
            return floatArrayOf(alpha, 0f, 0f, 0f, 0f, alpha, 0f, 0f, 0f, 0f, alpha, 0f, 0f, 0f, 0f, 1f)
        }
    }

    private class GradeEffect(private val matrix: FloatArray) : RgbMatrix {
        override fun getMatrix(presentationTimeUs: Long, useHdr: Boolean): FloatArray = matrix
    }

    /** Caption shown only between the fades. */
    private class CaptionOverlay(private val bitmap: Bitmap, private val clock: SceneClock, private val fade: Double, anchorY: Float) : BitmapOverlay() {
        private val visible = StaticOverlaySettings.Builder().setBackgroundFrameAnchor(0f, anchorY).build()
        private val hidden = StaticOverlaySettings.Builder().setBackgroundFrameAnchor(0f, anchorY).setAlphaScale(0f).build()

        override fun getBitmap(presentationTimeUs: Long): Bitmap = bitmap

        override fun getOverlaySettings(presentationTimeUs: Long): OverlaySettings {
            val local = clock.seconds(presentationTimeUs)
            return if (local > fade && local < clock.duration - fade) visible else hidden
        }
    }

    private const val BAND_TOP = 260f
    private const val BAND_HEIGHT = 200

    private val ink = Color.rgb(232, 224, 204)
    private val red = Color.rgb(230, 9, 20)

    private fun cardBitmap(title: String, subtitle: String, width: Int, height: Int): Bitmap {
        val bitmap = createBitmap(width, height)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.rgb(11, 9, 10))
        val line = Paint().apply { color = Color.argb(9, 255, 255, 255) }
        for (y in 0 until height step 6) canvas.drawRect(0f, y.toFloat(), width.toFloat(), y + 1f, line)
        val top = height * 0.36f - 8
        canvas.drawRect(65f, top, 165f, top + 8, Paint().apply { color = red })
        draw(canvas, title, Typeface.create(Typeface.SERIF, Typeface.BOLD), 78f, 65f, height * 0.4f, width - 165, height * 0.3f)
        draw(canvas, subtitle, Typeface.MONOSPACE, 24f, 65f, height * 0.77f - 90, width - 130, 90f)
        return bitmap
    }

    /**
     * Only the caption band is rasterized: every caption is held in memory for the whole export, and a full frame
     * would cost about 8 MB each. The band sits [BAND_TOP] px above the bottom edge and is anchored there.
     */
    private fun captionBitmap(caption: String, width: Int, height: Int): Bitmap {
        val bitmap = createBitmap(width, BAND_HEIGHT)
        val canvas = Canvas(bitmap)
        canvas.translate(0f, -(height - BAND_TOP))
        canvas.drawRect(55f, height - 250f, width - 55f, height - 80f, Paint().apply { color = Color.argb(122, 0, 0, 0) })
        canvas.drawRect(65f, height - 225f, 70f, height - 100f, Paint().apply { color = red })
        draw(canvas, caption, Typeface.create("sans-serif-medium", Typeface.NORMAL), 38f, 100f, height - 230f, width - 165, 135f)
        return bitmap
    }

    private fun draw(canvas: Canvas, text: String, typeface: Typeface, size: Float, x: Float, y: Float, width: Int, maxHeight: Float) {
        val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
            color = ink
            textSize = size
            this.typeface = typeface
        }
        val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, width).setAlignment(Layout.Alignment.ALIGN_NORMAL).build()
        canvas.withClip(x, y, x + width, y + maxHeight) {
            translate(x, y)
            layout.draw(this)
        }
    }
}

/** Column-major 4×4 colour matrix (applied to rgb1) for the mood's grade. */
internal fun gradeMatrix(mood: MovieMood): FloatArray = when (mood) {
    MovieMood.Warm -> colorMatrix(floatArrayOf(1.06f, 0f, 0f, 0f, 1.01f, 0f, 0f, 0f, 0.92f))
    MovieMood.Upbeat -> colorMatrix(contrast(1.06f, saturation(1.15f)), offset = 0.5f * (1 - 1.06f))
    MovieMood.Nostalgic -> {
        val sepia = floatArrayOf(0.393f, 0.769f, 0.189f, 0.349f, 0.686f, 0.168f, 0.272f, 0.534f, 0.131f)
        val identity = floatArrayOf(1f, 0f, 0f, 0f, 1f, 0f, 0f, 0f, 1f)
        colorMatrix(FloatArray(9) { identity[it] * 0.76f + sepia[it] * 0.24f })
    }
    MovieMood.Calm -> colorMatrix(contrast(0.96f, saturation(0.9f)), offset = 0.5f * (1 - 0.96f))
}

/** Row-major 3×3 saturation matrix around Rec. 709 luma. */
private fun saturation(amount: Float): FloatArray {
    val luma = floatArrayOf(0.2126f, 0.7152f, 0.0722f)
    return FloatArray(9) { (1 - amount) * luma[it % 3] + if (it / 3 == it % 3) amount else 0f }
}

private fun contrast(amount: Float, matrix: FloatArray): FloatArray = FloatArray(9) { matrix[it] * amount }

private fun colorMatrix(rows: FloatArray, offset: Float = 0f): FloatArray = floatArrayOf(
    rows[0], rows[3], rows[6], 0f,
    rows[1], rows[4], rows[7], 0f,
    rows[2], rows[5], rows[8], 0f,
    offset, offset, offset, 1f,
)
