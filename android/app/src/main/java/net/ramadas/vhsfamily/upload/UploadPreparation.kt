package net.ramadas.vhsfamily.upload

import android.content.Context
import android.graphics.Bitmap
import android.location.Geocoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.data.ApiException
import java.io.File
import java.io.FileNotFoundException
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.coroutines.resume

/** Copies picked media into the job folder and reads what /api/upload/init needs, plus the poster frame. */
object UploadPreparation {
    /** Copies a content URI (Photo Picker, MediaStore) to [folder]/original.<ext>. */
    fun copy(context: Context, uri: Uri, folder: File): File {
        val resolver = context.contentResolver
        val mime = resolver.getType(uri)
        val ext = mime?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) } ?: "mp4"
        val target = File(folder, "original.$ext")
        try {
            resolver.openInputStream(uri)?.use { input -> target.outputStream().use { input.copyTo(it) } }
                ?: throw FileNotFoundException(uri.toString())
        } catch (_: FileNotFoundException) {
            throw ApiException(context.getString(R.string.video_unavailable), 404)
        } catch (_: SecurityException) {
            throw ApiException(context.getString(R.string.video_unavailable), 403)
        }
        return target
    }

    /** Capture time from MediaStore (Photo Picker URIs expose date_taken), in epoch milliseconds. */
    fun dateTaken(context: Context, uri: Uri): Long? = runCatching {
        context.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DATE_TAKEN), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getLong(0).takeIf { it > 0 } else null
        }
    }.getOrNull()

    suspend fun metadata(context: Context, file: File, date: Long?, folder: File): UploadMetadata {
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
                mimeType = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "video/mp4",
                sizeBytes = file.length(),
                title = title.take(120),
                durationSec = duration,
                width = if (rotated) height else width,
                height = if (rotated) width else height,
                recordedAt = recorded,
            )
        } finally {
            retriever.release()
        }
    }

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
