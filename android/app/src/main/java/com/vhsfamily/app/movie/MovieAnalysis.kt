package com.vhsfamily.app.movie

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.core.graphics.scale
import androidx.exifinterface.media.ExifInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.google.mlkit.vision.face.FaceDetector
import com.google.mlkit.vision.face.FaceDetectorOptions
import com.google.mlkit.vision.label.ImageLabeler
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import com.vhsfamily.app.R
import com.vhsfamily.app.data.ApiException
import java.io.File
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import kotlin.coroutines.coroutineContext
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Input media item for highlights analysis: a local file or content URI with optional server metadata fallbacks. */
data class MovieSource(
    val uri: Uri,
    val mimeType: String? = null,
    val recordedAt: Long? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
)

/** One scene candidate: a photo, or a 5 s window of a video with a representative [image] frame. */
data class MovieMoment(
    val image: File,
    val video: File?,
    val start: Double,
    val duration: Double,
    val date: Long?,
    val latitude: Double?,
    val longitude: Double?,
    val portrait: Boolean,
    val focusX: Float,
    val focusY: Float,
    val score: Float,
    val labels: List<String>,
)

/** A scored video sample: seconds into the clip and its quality score. */
internal data class Sample(val time: Double, val score: Float)

private const val WINDOW_SECONDS = 5.0
private const val DUPLICATE_DISTANCE = 10

/**
 * Picks up to max(1, min(12, ceil(target / 4))) non-overlapping windows with the best average sample score.
 * Returns each window's start and the index of the sample that anchored it.
 */
internal fun selectWindows(samples: List<Sample>, duration: Double, target: Double): List<Pair<Double, Int>> {
    val window = min(WINDOW_SECONDS, duration)
    val averages = samples.map { sample ->
        val start = min(sample.time, duration - window)
        val inside = samples.filter { it.time >= start && it.time < start + window }
        inside.sumOf { it.score.toDouble() } / max(1, inside.size)
    }
    val limit = max(1, min(12, ceil(target / 4).toInt()))
    val windows = mutableListOf<Pair<Double, Int>>()
    for (index in samples.indices.sortedByDescending { averages[it] }) {
        if (windows.size >= limit) break
        val start = max(0.0, min(samples[index].time, duration - window))
        if (windows.none { abs(it.first - start) < window }) windows += start to index
    }
    return windows
}

internal fun hammingDistance(a: Long, b: Long): Int = java.lang.Long.bitCount(a xor b)

/**
 * Drops near-duplicate photos (keeping the higher score), keeps as many of the best moments as the mood's pace fits in
 * [target] seconds, guarantees one video segment when any exists, and orders them chronologically.
 */
internal fun selectMoments(candidates: List<Pair<MovieMoment, Long?>>, mood: MovieMood, target: Double): List<MovieMoment> {
    val chosen = mutableListOf<Pair<MovieMoment, Long?>>()
    for (candidate in candidates.sortedByDescending { it.first.score }) {
        val hash = candidate.second
        if (hash != null && chosen.any { other -> other.second?.let { hammingDistance(it, hash) <= DUPLICATE_DISTANCE } == true }) continue
        chosen += candidate
    }
    val maximum = max(1, (target / mood.pace).toInt())
    val selected = chosen.take(maximum).map { it.first }.toMutableList()
    if (selected.none { it.video != null }) {
        chosen.firstOrNull { it.first.video != null }?.let { video ->
            if (selected.size == maximum) selected.removeAt(selected.lastIndex)
            selected += video.first
        }
    }
    return selected.sortedWith(compareBy<MovieMoment> { it.date ?: Long.MIN_VALUE }.thenBy { it.start })
}

/** On-device analysis: copies originals, scores photos and video frames, and picks the moments for the film. */
object MovieAnalysis {
    private const val MAX_SAMPLES_PER_VIDEO = 60
    private val utilityLabels = setOf("Receipt", "Paper", "Menu", "Poster", "Text", "Document", "Screenshot", "Font", "Handwriting", "Whiteboard")

    private class Assessment(val score: Float, val utility: Boolean, val focusX: Float, val focusY: Float, val labels: List<String>)

    private class Source(
        val mime: String,
        val date: Long?,
        val path: String,
        val name: String,
        val latitude: Double?,
        val longitude: Double?,
    )

    suspend fun run(context: Context, sources: List<MovieSource>, folder: File, target: Double, mood: MovieMood, progress: suspend (Double) -> Unit): List<MovieMoment> =
        withContext(Dispatchers.Default) {
            if (sources.isEmpty()) throw ApiException(context.getString(R.string.movie_error_choose_first))
            val labeler = ImageLabeling.getClient(ImageLabelerOptions.DEFAULT_OPTIONS)
            val faces = FaceDetection.getClient(FaceDetectorOptions.Builder().setPerformanceMode(FaceDetectorOptions.PERFORMANCE_MODE_FAST).build())
            try {
                val candidates = mutableListOf<Pair<MovieMoment, Long?>>()
                for ((index, input) in sources.withIndex()) {
                    coroutineContext.ensureActive()
                    val unavailable = ApiException(context.getString(R.string.movie_error_unavailable))
                    val source = describe(context, input) ?: throw unavailable
                    val directory = File(folder, index.toString()).apply { mkdirs() }
                    val screenshotFolder = "screenshot" in source.path.lowercase() || source.name.lowercase().startsWith("screenshot")
                    if (!screenshotFolder) {
                        val original = File(directory, "original")
                        if (!copy(context, input.uri, original, video = source.mime.startsWith("video/"))) throw unavailable
                        if (source.mime.startsWith("video/")) {
                            candidates += analyzeVideo(original, directory, source, target, labeler, faces) { fraction -> progress((index + fraction) / sources.size) }
                        } else {
                            analyzePhoto(original, directory, source, labeler, faces)?.let { candidates += it }
                        }
                    }
                    progress((index + 1.0) / sources.size)
                }
                selectMoments(candidates, mood, target).ifEmpty { throw ApiException(context.getString(R.string.movie_error_utility)) }
            } finally {
                labeler.close()
                faces.close()
            }
        }

    private fun describe(context: Context, input: MovieSource): Source? {
        val uri = input.uri
        if (uri.scheme == "file") {
            val file = uri.path?.let(::File)?.takeIf { it.isFile && it.length() > 0 } ?: return null
            val mime = input.mimeType?.substringBefore(';')?.trim()?.lowercase()
                ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
            return mime?.takeIf { it.startsWith("image/") || it.startsWith("video/") }?.let {
                Source(it, input.recordedAt, "", file.name, input.latitude, input.longitude)
            }
        }
        val resolver = context.contentResolver
        var mime = runCatching { resolver.getType(uri) }.getOrNull() ?: input.mimeType
        var date: Long? = input.recordedAt
        var path = ""
        var name = ""
        runCatching {
            resolver.query(uri, null, null, null, null)?.use { cursor ->
                if (!cursor.moveToFirst()) return@use
                fun text(column: String) = cursor.getColumnIndex(column).takeIf { it >= 0 && !cursor.isNull(it) }?.let(cursor::getString)
                mime = text(MediaStore.MediaColumns.MIME_TYPE) ?: mime
                date = text(MediaStore.MediaColumns.DATE_TAKEN)?.toLongOrNull()?.takeIf { it > 0 } ?: date
                path = listOfNotNull(text(MediaStore.MediaColumns.RELATIVE_PATH), text(MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)).joinToString("/")
                name = text(MediaStore.MediaColumns.DISPLAY_NAME).orEmpty()
            }
        }
        return mime?.substringBefore(';')?.trim()?.lowercase()?.takeIf { it.startsWith("image/") || it.startsWith("video/") }?.let {
            Source(it, date, path, name, input.latitude, input.longitude)
        }
    }

    /** Copies the original; local files copy directly, content URIs ask for unredacted photo location when granted. */
    private fun copy(context: Context, uri: Uri, destination: File, video: Boolean): Boolean {
        if (uri.scheme == "file") {
            val file = uri.path?.let(::File)?.takeIf { it.isFile } ?: return false
            return runCatching { file.inputStream().use { input -> destination.outputStream().use { input.copyTo(it) } } }.isSuccess
        }
        val resolver = context.contentResolver
        val location = !video && context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION) == PackageManager.PERMISSION_GRANTED
        val candidates = listOfNotNull(if (location) runCatching { MediaStore.setRequireOriginal(uri) }.getOrNull() else null, uri)
        return candidates.any { source ->
            runCatching {
                resolver.openInputStream(source)!!.use { input -> destination.outputStream().use { input.copyTo(it) } }
            }.isSuccess
        }
    }

    private suspend fun analyzePhoto(original: File, directory: File, source: Source, labeler: ImageLabeler, faces: FaceDetector): Pair<MovieMoment, Long?>? {
        val exif = runCatching { ExifInterface(original) }.getOrNull()
        val bitmap = runCatching {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(original)) { decoder, info, _ ->
                val scale = min(1.0, 2200.0 / max(info.size.width, info.size.height))
                decoder.setTargetSize(max(1, (info.size.width * scale).toInt()), max(1, (info.size.height * scale).toInt()))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull() ?: return null
        try {
            if (exif?.getAttribute(ExifInterface.TAG_MAKE).isNullOrBlank() && looksLikeScreen(source.mime, bitmap.width, bitmap.height)) return null
            val assessment = assess(bitmap, labeler, faces)
            if (assessment.utility) return null
            val image = File(directory, "photo.jpg")
            image.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 88, it) }
            val location = exif?.latLong?.takeUnless { it[0] == 0.0 && it[1] == 0.0 }
            val date = source.date ?: exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)?.let { parse(it, "yyyy:MM:dd HH:mm:ss", utc = false) }
            val moment = MovieMoment(
                image, null, 0.0, 0.0, date,
                location?.get(0) ?: source.latitude,
                location?.get(1) ?: source.longitude,
                bitmap.height > bitmap.width,
                assessment.focusX, assessment.focusY, assessment.score, assessment.labels,
            )
            return moment to dHash(bitmap)
        } finally {
            bitmap.recycle()
        }
    }

    private suspend fun analyzeVideo(
        original: File,
        directory: File,
        source: Source,
        target: Double,
        labeler: ImageLabeler,
        faces: FaceDetector,
        progress: suspend (Double) -> Unit,
    ): List<Pair<MovieMoment, Long?>> {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(original.path)
            val duration = (retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toDoubleOrNull() ?: 0.0) / 1000
            if (duration <= 0) return emptyList()
            val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val portrait = if (rotation % 180 == 0) height > width else width > height
            val location = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION)?.let { iso6709.find(it) }
            val date = source.date ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)?.let { parse(it.substringBefore('.').removeSuffix("Z"), "yyyyMMdd'T'HHmmss", utc = true) }
            // Cap the ML work so a long clip costs the same as a short one.
            val step = max(1.0, duration / MAX_SAMPLES_PER_VIDEO)
            val times = generateSequence(0.0) { it + step }.takeWhile { it < duration }.toList()
            val samples = mutableListOf<Sample>()
            val assessments = mutableListOf<Assessment>()
            for ((position, second) in times.withIndex()) {
                coroutineContext.ensureActive()
                val frame = retriever.getScaledFrameAtTime((second * 1_000_000).toLong(), MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 640, 640) ?: continue
                val assessment = assess(frame, labeler, faces)
                frame.recycle()
                samples += Sample(second, assessment.score)
                assessments += assessment
                progress(min(0.95, (position + 1.0) / times.size))
            }
            return selectWindows(samples, duration, target).mapIndexedNotNull { number, (start, anchor) ->
                val frame = retriever.getScaledFrameAtTime((start * 1_000_000).toLong(), MediaMetadataRetriever.OPTION_CLOSEST, 1280, 1280) ?: return@mapIndexedNotNull null
                val image = File(directory, "frame-$number.jpg")
                image.outputStream().use { frame.compress(Bitmap.CompressFormat.JPEG, 88, it) }
                frame.recycle()
                val assessment = assessments[anchor]
                val moment = MovieMoment(
                    image, original, start, min(WINDOW_SECONDS, duration), date,
                    location?.groupValues?.get(1)?.toDoubleOrNull() ?: source.latitude,
                    location?.groupValues?.get(2)?.toDoubleOrNull() ?: source.longitude,
                    portrait,
                    assessment.focusX, assessment.focusY, assessment.score, assessment.labels,
                )
                moment to null
            }
        } finally {
            retriever.release()
        }
    }

    private val iso6709 = Regex("""([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)""")

    private fun parse(value: String, pattern: String, utc: Boolean): Long? = runCatching {
        SimpleDateFormat(pattern, Locale.US).apply { if (utc) timeZone = TimeZone.getTimeZone("UTC") }.parse(value)?.time
    }.getOrNull()

    /** Camera photos carry a camera make; a PNG or an exact phone-screen shape without one is almost always a screenshot. */
    private fun looksLikeScreen(mime: String, width: Int, height: Int): Boolean {
        val short = min(width, height)
        val long = max(width, height)
        return mime == "image/png" || (short in setOf(720, 1080, 1170, 1179, 1284, 1290, 1440) && long.toDouble() / short >= 2.0)
    }

    private fun assess(bitmap: Bitmap, labeler: ImageLabeler, faces: FaceDetector): Assessment {
        val scale = min(1.0, 640.0 / max(bitmap.width, bitmap.height))
        val small = if (scale < 1) bitmap.scale(max(1, (bitmap.width * scale).toInt()), max(1, (bitmap.height * scale).toInt())) else bitmap
        try {
            val input = InputImage.fromBitmap(small, 0)
            val labels = runCatching { Tasks.await(labeler.process(input)) }.getOrDefault(emptyList())
            val detected = runCatching { Tasks.await(faces.process(input)) }.getOrDefault(emptyList())
            val face = detected.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() }?.boundingBox
            val top = labels.maxByOrNull { it.confidence }
            val quality = quality(small)
            val score = quality + 0.15f * (top?.confidence ?: 0f) + if (face != null) 0.1f else 0f
            return Assessment(
                score,
                utility = face == null && top != null && top.confidence > 0.6f && top.text in utilityLabels,
                focusX = face?.let { it.exactCenterX() / small.width }?.coerceIn(0f, 1f) ?: 0.5f,
                focusY = face?.let { it.exactCenterY() / small.height }?.coerceIn(0f, 1f) ?: 0.5f,
                labels = labels.filter { it.confidence > 0.15f }.sortedByDescending { it.confidence }.take(4).map { it.text },
            )
        } finally {
            if (small !== bitmap) small.recycle()
        }
    }

    /** Sharpness (Laplacian variance), exposure and contrast of the luma, weighted into roughly 0..0.85. */
    private fun quality(bitmap: Bitmap): Float {
        val width = bitmap.width
        val height = bitmap.height
        val pixels = IntArray(width * height)
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
        val luma = FloatArray(pixels.size) { i ->
            val p = pixels[i]
            0.299f * (p shr 16 and 0xFF) + 0.587f * (p shr 8 and 0xFF) + 0.114f * (p and 0xFF)
        }
        val mean = luma.average()
        val deviation = sqrt(luma.sumOf { (it - mean) * (it - mean) } / luma.size)
        var sum = 0.0
        var squares = 0.0
        var count = 0
        for (y in 1 until height - 1) for (x in 1 until width - 1) {
            val i = y * width + x
            val laplacian = (luma[i - 1] + luma[i + 1] + luma[i - width] + luma[i + width] - 4 * luma[i]).toDouble()
            sum += laplacian
            squares += laplacian * laplacian
            count++
        }
        val variance = if (count > 0) squares / count - (sum / count) * (sum / count) else 0.0
        val sharpness = min(1.0, variance / 500)
        val exposure = 1 - abs(mean / 255 - 0.5) * 2
        val contrast = min(1.0, deviation / 64)
        return (0.4 * sharpness + 0.25 * exposure + 0.2 * contrast).toFloat()
    }

    /** 64-bit difference hash: one bit per horizontally adjacent pixel pair of a 9×8 greyscale thumbnail. */
    private fun dHash(bitmap: Bitmap): Long {
        val thumbnail = bitmap.scale(9, 8)
        val pixels = IntArray(72)
        thumbnail.getPixels(pixels, 0, 9, 0, 0, 9, 8)
        if (thumbnail !== bitmap) thumbnail.recycle()
        fun luma(p: Int) = (p shr 16 and 0xFF) * 299 + (p shr 8 and 0xFF) * 587 + (p and 0xFF) * 114
        var hash = 0L
        for (y in 0 until 8) for (x in 0 until 8) {
            if (luma(pixels[y * 9 + x]) > luma(pixels[y * 9 + x + 1])) hash = hash or (1L shl (y * 8 + x))
        }
        return hash
    }
}
