package com.vhsfamily.app.upload

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.location.Geocoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import com.vhsfamily.app.R
import com.vhsfamily.app.data.ApiException
import java.io.File
import java.io.FileNotFoundException
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.coroutines.resume
import kotlin.math.max
import kotlin.math.min

/** Copies picked media (photos or videos) into the job folder and reads what /api/upload/init needs, plus the poster/thumbnail. */
object UploadPreparation {
    /** Copies a content URI (Photo Picker, MediaStore) to [folder]/original.<ext>. */
    fun copy(context: Context, uri: Uri, folder: File): File {
        val resolver = context.contentResolver
        val mime = normalizeMime(mimeType(context, uri) ?: "")
        if (mime.startsWith("image/svg")) {
            throw ApiException(context.getString(R.string.not_playable), 415)
        }
        val ext = extensionFor(mime, displayName(context, uri))
        val target = File(folder, "original.$ext")
        val isPhoto = mime.startsWith("image/")
        val hasLocation = isPhoto && context.checkSelfPermission(Manifest.permission.ACCESS_MEDIA_LOCATION) == PackageManager.PERMISSION_GRANTED
        val candidates = listOfNotNull(if (hasLocation) runCatching { MediaStore.setRequireOriginal(uri) }.getOrNull() else null, uri)
        var lastError: Exception? = null
        for (source in candidates) {
            try {
                resolver.openInputStream(source)?.use { input -> target.outputStream().use { input.copyTo(it) } }
                    ?: throw FileNotFoundException(source.toString())
                return target
            } catch (error: FileNotFoundException) {
                lastError = error
            } catch (error: SecurityException) {
                lastError = error
            } catch (error: UnsupportedOperationException) {
                if (source == uri) throw error
                lastError = error
            } catch (error: IllegalArgumentException) {
                if (source == uri) throw error
                lastError = error
            }
        }
        val status = if (lastError is SecurityException) 403 else 404
        throw ApiException(context.getString(R.string.video_unavailable), status)
    }

    /** Capture time from MediaStore (Photo Picker URIs expose date_taken), in epoch milliseconds. */
    fun dateTaken(context: Context, uri: Uri): Long? = runCatching {
        context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DATE_TAKEN), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0).takeIf { it > 0 } else null
        }
    }.getOrNull()

    suspend fun metadata(context: Context, file: File, date: Long?, folder: File): UploadMetadata {
        val mime = normalizeMime(mimeForFile(file))
        if (mime.startsWith("image/svg")) {
            throw ApiException(context.getString(R.string.not_playable), 415)
        }
        return if (mime.startsWith("image/")) {
            photoMetadata(context, file, mime, date, folder)
        } else {
            videoMetadata(context, file, mime, date, folder)
        }
    }

    private suspend fun photoMetadata(context: Context, file: File, mime: String, date: Long?, folder: File): UploadMetadata {
        var originalWidth = 0
        var originalHeight = 0
        val thumbnail = runCatching {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
                originalWidth = info.size.width
                originalHeight = info.size.height
                val scale = min(1.0, 1280.0 / max(1, max(info.size.width, info.size.height)))
                decoder.setTargetSize(max(1, (info.size.width * scale).toInt()), max(1, (info.size.height * scale).toInt()))
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        }.getOrNull() ?: throw ApiException(context.getString(R.string.not_playable), 415)

        try {
            File(folder, "poster.jpg").outputStream().use { thumbnail.compress(Bitmap.CompressFormat.JPEG, 82, it) }
        } finally {
            thumbnail.recycle()
        }

        val exif = runCatching { ExifInterface(file) }.getOrNull()
        val recorded = date ?: exif?.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL)?.let(::parseExifDate)
        val dateTitle = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(recorded ?: System.currentTimeMillis()))
        val coords = exif?.latLong?.takeUnless { it[0] == 0.0 && it[1] == 0.0 }
        val place = coords?.let { city(context, it[0], it[1]) }
        val title = place?.let { context.getString(R.string.location_city_date, it, dateTitle) } ?: dateTitle
        return UploadMetadata(
            filename = file.name,
            mimeType = mime,
            sizeBytes = file.length(),
            title = title.take(120),
            durationSec = null,
            width = originalWidth,
            height = originalHeight,
            recordedAt = recorded,
            mediaType = "photo",
            // The server doesn't read GPS from HEIC files.
            location = coords?.let { UploadLocation(it[0], it[1]) },
        )
    }

    private suspend fun videoMetadata(context: Context, file: File, mime: String, date: Long?, folder: File): UploadMetadata {
        val retriever = MediaMetadataRetriever()
        try {
            retriever.setDataSource(file.absolutePath)
            val duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()?.div(1000.0) ?: 0.0
            if (duration <= 0 || retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != "yes") {
                throw ApiException(context.getString(R.string.not_playable), 415)
            }
            val width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            val height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            val rotated = rotation % 180 != 0
            val recorded = date ?: retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE)?.let(::parseDate)
            val dateTitle = DateFormat.getDateInstance(DateFormat.MEDIUM).format(Date(recorded ?: System.currentTimeMillis()))
            val place = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION)?.let(::parseLocation)?.let { (lat, lon) -> city(context, lat, lon) }
            val title = place?.let { context.getString(R.string.location_city_date, it, dateTitle) } ?: dateTitle
            val frame = retriever.getScaledFrameAtTime((minOf(1.0, duration / 2) * 1_000_000).toLong(), MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 1280, 720)
                ?: throw ApiException(context.getString(R.string.not_playable), 415)
            File(folder, "poster.jpg").outputStream().use { frame.compress(Bitmap.CompressFormat.JPEG, 82, it) }
            frame.recycle()
            return UploadMetadata(
                filename = file.name,
                mimeType = mime.ifEmpty { "video/mp4" },
                sizeBytes = file.length(),
                title = title.take(120),
                durationSec = duration,
                width = if (rotated) height else width,
                height = if (rotated) width else height,
                recordedAt = recorded,
                mediaType = "video",
            )
        } finally {
            retriever.release()
        }
    }

    internal fun normalizeMime(mime: String): String = mime.substringBefore(';').trim().lowercase()

    internal fun mimeForFile(file: File): String {
        val ext = file.extension.lowercase()
        val mapped = when (ext) {
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            "heic" -> "image/heic"
            "heif" -> "image/heif"
            "avif" -> "image/avif"
            "svg" -> "image/svg+xml"
            "mp4" -> "video/mp4"
            "mov" -> "video/quicktime"
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            "m4v" -> "video/x-m4v"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext)
        }
        return mapped ?: "video/mp4"
    }

    internal fun extensionFor(mime: String, displayName: String?): String {
        val mapped = when (mime) {
            "image/jpeg" -> "jpg"
            "image/png" -> "png"
            "image/webp" -> "webp"
            "image/gif" -> "gif"
            "image/heic" -> "heic"
            "image/heif" -> "heif"
            "image/avif" -> "avif"
            "video/mp4" -> "mp4"
            "video/quicktime" -> "mov"
            "video/webm" -> "webm"
            "video/x-matroska" -> "mkv"
            "video/x-m4v" -> "m4v"
            else -> MimeTypeMap.getSingleton().getExtensionFromMimeType(mime)
        }
        if (!mapped.isNullOrBlank()) return mapped
        val fromName = displayName?.substringAfterLast('.', "")?.lowercase()?.takeIf { it.matches(Regex("[a-z0-9]{2,5}")) }
        return fromName ?: if (mime.startsWith("image/")) "jpg" else "mp4"
    }

    private fun mimeType(context: Context, uri: Uri): String? {
        runCatching { context.contentResolver.getType(uri) }.getOrNull()?.let { return it }
        return runCatching {
            context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.MIME_TYPE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
            }
        }.getOrNull()
    }

    private fun displayName(context: Context, uri: Uri): String? = runCatching {
        context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
        }
    }.getOrNull()

    /** ISO 6709 location as written by cameras, for example "+52.5200+013.4050/". */
    fun parseLocation(value: String): Pair<Double, Double>? {
        val match = Regex("""([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)""").find(value) ?: return null
        val lat = match.groupValues[1].toDoubleOrNull() ?: return null
        val lon = match.groupValues[2].toDoubleOrNull() ?: return null
        return if (lat == 0.0 && lon == 0.0) null else lat to lon
    }

    private fun parseDate(value: String): Long? = runCatching {
        SimpleDateFormat("yyyyMMdd'T'HHmmss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.parse(value)?.time
    }.getOrNull()?.takeIf { it > 0 }

    private fun parseExifDate(value: String): Long? = runCatching {
        SimpleDateFormat("yyyy:MM:dd HH:mm:ss", Locale.US).parse(value)?.time
    }.getOrNull()?.takeIf { it > 0 }

    /** City name for a coordinate in the user's language, or null when the geocoder has no answer. */
    suspend fun city(context: Context, latitude: Double, longitude: Double): String? {
        if (!Geocoder.isPresent()) return null
        return withTimeoutOrNull(10_000) {
            suspendCancellableCoroutine { continuation ->
                Geocoder(context, Locale.getDefault()).getFromLocation(latitude, longitude, 1, object : Geocoder.GeocodeListener {
                    override fun onGeocode(addresses: MutableList<android.location.Address>) {
                        val address = addresses.firstOrNull()
                        continuation.resume(address?.locality ?: address?.subAdminArea ?: address?.adminArea)
                    }

                    override fun onError(errorMessage: String?) = continuation.resume(null)
                })
            }
        }
    }
}
