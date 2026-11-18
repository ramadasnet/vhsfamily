package net.ramadas.vhsfamily.holiday

import android.content.ContentUris
import android.content.Context
import android.location.Address
import android.location.Geocoder
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import androidx.exifinterface.media.ExifInterface
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import net.ramadas.vhsfamily.upload.UploadPreparation
import java.util.Locale
import kotlin.coroutines.resume

/** One photo or video of a trip, as a MediaStore content URI. */
data class TripMedia(val uri: Uri, val video: Boolean)

/** MediaStore and Geocoder access for the detector and the trip sheet. Blocking queries; run them off the main thread. */
internal object HolidayMedia {
    /** Newest videos whose location is read per scan; opening every clip with MediaMetadataRetriever is too slow. */
    private const val LOCATED_VIDEOS = 200

    /** Photos and videos taken since [since], plus any modified after [modifiedSince], with their capture locations. */
    fun assets(context: Context, since: Long, modifiedSince: Long? = null): List<HolidayAsset> {
        val selection = if (modifiedSince == null) "$TAKEN >= ?" else "$TAKEN >= ? OR ${MediaStore.MediaColumns.DATE_MODIFIED} > ?"
        val args = listOfNotNull(since.toString(), modifiedSince?.let { (it / 1000).toString() }).toTypedArray()
        val photos = query(context, false, selection, args).map { (uri, date) -> HolidayAsset(uri.toString(), date, photoLocation(context, uri), false) }
        val videos = query(context, true, selection, args)
        val located = videos.size - LOCATED_VIDEOS
        val clips = videos.mapIndexed { i, (uri, date) -> HolidayAsset(uri.toString(), date, if (i >= located) videoLocation(context, uri) else null, true) }
        return (photos + clips).sortedBy { it.date }
    }

    /** The trip sheet's photos and videos taken between [start] and [end], oldest first. */
    fun items(context: Context, start: Long, end: Long): List<TripMedia> {
        val selection = "$TAKEN >= ? AND $TAKEN <= ?"
        val args = arrayOf(start.toString(), end.toString())
        val photos = query(context, false, selection, args).map { Triple(it.first, it.second, false) }
        val videos = query(context, true, selection, args).map { Triple(it.first, it.second, true) }
        return (photos + videos).sortedBy { it.second }.map { TripMedia(it.first, it.third) }
    }

    private fun query(context: Context, video: Boolean, selection: String, args: Array<String>): List<Pair<Uri, Long>> {
        val collection = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val result = mutableListOf<Pair<Uri, Long>>()
        try {
            context.contentResolver.query(collection, arrayOf(MediaStore.MediaColumns._ID, TAKEN), selection, args, "$TAKEN ASC")?.use { cursor ->
                while (cursor.moveToNext()) {
                    if (!cursor.isNull(1)) result += ContentUris.withAppendedId(collection, cursor.getLong(0)) to cursor.getLong(1)
                }
            }
        } catch (_: SecurityException) {
        }
        return result
    }

    /** EXIF GPS from the unredacted original, which needs ACCESS_MEDIA_LOCATION. */
    private fun photoLocation(context: Context, uri: Uri): HolidayCoordinate? = runCatching {
        context.contentResolver.openInputStream(MediaStore.setRequireOriginal(uri))?.use { stream ->
            ExifInterface(stream).latLong?.takeUnless { it[0] == 0.0 && it[1] == 0.0 }?.let { HolidayCoordinate(it[0], it[1]) }
        }
    }.getOrNull()

    private fun videoLocation(context: Context, uri: Uri): HolidayCoordinate? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, MediaStore.setRequireOriginal(uri))
            retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_LOCATION)?.let(UploadPreparation::parseLocation)?.let { (lat, lon) -> HolidayCoordinate(lat, lon) }
        } catch (_: Exception) {
            null
        } finally {
            retriever.release()
        }
    }

    /** City in the user's language, or "City, Region" for the home city; null when the geocoder has no answer. */
    suspend fun place(context: Context, coordinate: HolidayCoordinate, country: Boolean): String? {
        if (!Geocoder.isPresent()) return null
        val address = withTimeoutOrNull(10_000) {
            suspendCancellableCoroutine<Address?> { continuation ->
                Geocoder(context, Locale.getDefault()).getFromLocation(coordinate.latitude, coordinate.longitude, 1, object : Geocoder.GeocodeListener {
                    override fun onGeocode(addresses: MutableList<Address>) = continuation.resume(addresses.firstOrNull())

                    override fun onError(errorMessage: String?) = continuation.resume(null)
                })
            }
        } ?: return null
        val city = address.locality ?: address.subAdminArea
        if (!country) return city ?: address.adminArea ?: address.countryName
        return listOfNotNull(city, address.adminArea).distinct().joinToString(", ").ifEmpty { null }
    }

    private const val TAKEN = MediaStore.MediaColumns.DATE_TAKEN
}
