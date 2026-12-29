package com.vhsfamily.app.data

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json
import com.vhsfamily.app.movie.MovieSource
import java.io.File
import kotlin.coroutines.coroutineContext
import kotlin.math.abs

/** Resolution result for an album's ready media items: which are already on-device and which are missing. */
data class AlbumMediaAvailability(
    val onDevice: List<Pair<VideoDTO, MovieSource>> = emptyList(),
    val missing: List<VideoDTO> = emptyList(),
) {
    val totalCount: Int get() = onDevice.size + missing.size
    val onDeviceCount: Int get() = onDevice.size
    val missingCount: Int get() = missing.size
    val sources: List<MovieSource> get() = onDevice.map { it.second }
}

/**
 * Tracks album media that is already available locally on this device (either downloaded into the app cache,
 * uploaded from this device, or matched in MediaStore when read access is already granted) and downloads missing items.
 */
class AlbumMediaStore(
    private val context: Context,
    private val api: ApiClient,
    private val downloadDir: File = File(context.cacheDir, "album-media"),
    private val indexFile: File = File(context.noBackupFilesDir, "album-media-index.json"),
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val mapSerializer = MapSerializer(String.serializer(), String.serializer())
    private val lock = Any()
    // Lazy so the file is read by the background callers, not by whoever creates the store.
    private val uploadedIndex: MutableMap<String, String> by lazy { loadIndex() }

    private fun loadIndex(): MutableMap<String, String> = runCatching {
        if (indexFile.exists()) json.decodeFromString(mapSerializer, indexFile.readText()).toMutableMap() else mutableMapOf()
    }.getOrDefault(mutableMapOf())

    /**
     * Remembers that [videoId] was uploaded from local [sourceUri] on this device. Only the newest [MAX_SOURCES] are kept:
     * the oldest are forgotten and their read access released, except for [inUse], which queued uploads still need.
     */
    fun recordUploaded(videoId: String, sourceUri: String, inUse: Set<String> = emptySet()) = synchronized(lock) {
        uploadedIndex.remove(videoId)
        uploadedIndex[videoId] = sourceUri
        val dropped = uploadedIndex.keys.take((uploadedIndex.size - MAX_SOURCES).coerceAtLeast(0)).mapNotNull(uploadedIndex::remove)
        persistIndex()
        release(dropped.toSet() - uploadedIndex.values.toSet() - inUse)
    }

    private fun release(sources: Set<String>) = sources.forEach { uri ->
        runCatching { context.contentResolver.releasePersistableUriPermission(uri.toUri(), Intent.FLAG_GRANT_READ_URI_PERMISSION) }
    }

    /**
     * Deletes the downloaded media and forgets the uploaded sources, so nothing of the family stays after sign-out.
     * Read access to the sources is released too, except for [inUse], which uploads still waiting in the queue need.
     */
    fun clear(inUse: Set<String> = emptySet()) = synchronized(lock) {
        downloadDir.deleteRecursively()
        release(uploadedIndex.values.toSet() - inUse)
        uploadedIndex.clear()
        indexFile.delete()
    }

    /**
     * Returns the downloaded file for [item] if it is whole. A file of another size is partial and gets downloaded again,
     * unless its name has the size: the server confirmed that one, and the size on record is wrong (possible for old uploads).
     */
    fun cachedFile(item: VideoDTO): File? {
        if (!downloadDir.isDirectory) return null
        val prefix = "${item.id}."
        val expected = item.sizeBytes.toLong()
        return downloadDir.listFiles()?.firstOrNull { file ->
            file.isFile && !file.name.endsWith(".tmp") && file.name.startsWith(prefix) &&
                file.length() > 0 && (expected <= 0 || file.length() == expected || file.name.startsWith("$prefix${file.length()}."))
        }
    }

    /** Target cache file path for downloading [item]. */
    internal fun targetFile(item: VideoDTO): File {
        val ext = extensionFor(item.mimeType, item.streamUrl)
        return File(downloadDir, "${item.id}.$ext")
    }

    /**
     * Checks which ready items in [items] are already on this device without prompting for permissions.
     * Order: 1) downloaded cache file, 2) recorded local upload URI (if still readable), 3) MediaStore match by capture date & size.
     */
    suspend fun resolve(items: List<VideoDTO>): AlbumMediaAvailability = withContext(Dispatchers.IO) {
        val ready = items.filter { it.status == "ready" }
        val found = linkedMapOf<String, Pair<VideoDTO, MovieSource>>()
        val remaining = mutableListOf<VideoDTO>()

        for (item in ready) {
            coroutineContext.ensureActive()
            val cached = cachedFile(item)
            if (cached != null) {
                found[item.id] = item to movieSource(item, Uri.fromFile(cached))
                continue
            }
            val recorded = synchronized(lock) { uploadedIndex[item.id] }?.toUri()
            if (recorded != null && isReadable(recorded)) {
                found[item.id] = item to movieSource(item, recorded)
                continue
            }
            remaining += item
        }

        if (remaining.isNotEmpty()) {
            val matched = matchMediaStore(remaining)
            for ((item, uri) in matched) {
                found[item.id] = item to movieSource(item, uri)
            }
        }

        val onDevice = ready.mapNotNull { found[it.id] }
        val missing = ready.filter { it.id !in found }
        AlbumMediaAvailability(onDevice = onDevice, missing = missing)
    }

    /** Downloads every item in [items] into the local album media cache, reporting progress per item. */
    suspend fun downloadMissing(
        items: List<VideoDTO>,
        onProgress: (completed: Int, total: Int, fraction: Double) -> Unit = { _, _, _ -> },
    ) {
        if (items.isEmpty()) return
        val total = items.size
        onProgress(0, total, 0.0)
        for ((index, item) in items.withIndex()) {
            coroutineContext.ensureActive()
            if (cachedFile(item) == null) {
                val destination = targetFile(item)
                val size = api.downloadToFile(item.streamUrl, destination, item.sizeBytes.toLong()) { copied, expected ->
                    val itemFraction = if (expected > 0) (copied.toDouble() / expected).coerceIn(0.0, 1.0) else 0.0
                    onProgress(index, total, (index + itemFraction) / total)
                }
                if (size != item.sizeBytes.toLong()) destination.renameTo(File(downloadDir, "${item.id}.$size.${destination.extension}"))
            }
            onProgress(index + 1, total, (index + 1.0) / total)
        }
    }

    private fun movieSource(item: VideoDTO, uri: Uri) = MovieSource(
        uri = uri,
        mimeType = item.mimeType,
        recordedAt = item.recordedAt?.toLong(),
        latitude = item.location?.latitude,
        longitude = item.location?.longitude,
    )

    private fun isReadable(uri: Uri): Boolean = runCatching {
        context.contentResolver.openAssetFileDescriptor(uri, "r")?.use { true } ?: false
    }.getOrDefault(false)

    private fun matchMediaStore(items: List<VideoDTO>): List<Pair<VideoDTO, Uri>> {
        val photos = items.filter { it.isPhoto && it.recordedAt != null && it.sizeBytes > 0 }
        val videos = items.filter { !it.isPhoto && it.recordedAt != null && it.sizeBytes > 0 }
        val result = mutableListOf<Pair<VideoDTO, Uri>>()
        if (photos.isNotEmpty() && hasPermission(Manifest.permission.READ_MEDIA_IMAGES)) {
            result += queryAndMatch(photos, video = false)
        }
        if (videos.isNotEmpty() && hasPermission(Manifest.permission.READ_MEDIA_VIDEO)) {
            result += queryAndMatch(videos, video = true)
        }
        return result
    }

    private fun queryAndMatch(items: List<VideoDTO>, video: Boolean): List<Pair<VideoDTO, Uri>> {
        val dates = items.mapNotNull { it.recordedAt?.toLong() }
        if (dates.isEmpty()) return emptyList()
        val minDate = dates.min() - DATE_TOLERANCE_MS
        val maxDate = dates.max() + DATE_TOLERANCE_MS
        val collection = if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DATE_TAKEN, MediaStore.MediaColumns.SIZE)
        val entries = mutableListOf<Triple<Uri, Long, Long>>()
        try {
            context.contentResolver.query(
                collection,
                projection,
                "${MediaStore.MediaColumns.DATE_TAKEN} >= ? AND ${MediaStore.MediaColumns.DATE_TAKEN} <= ?",
                arrayOf(minDate.toString(), maxDate.toString()),
                null,
            )?.use { cursor ->
                while (cursor.moveToNext()) {
                    if (cursor.isNull(1) || cursor.isNull(2)) continue
                    val uri = ContentUris.withAppendedId(collection, cursor.getLong(0))
                    entries += Triple(uri, cursor.getLong(1), cursor.getLong(2))
                }
            }
        } catch (_: Exception) {
        }
        if (entries.isEmpty()) return emptyList()
        val matches = mutableListOf<Pair<VideoDTO, Uri>>()
        for (item in items) {
            val recorded = item.recordedAt?.toLong() ?: continue
            val expectedSize = item.sizeBytes.toLong()
            // Closest capture time first, and each local file stands for one album item only.
            val hit = entries.filter { (_, taken, size) -> size == expectedSize && abs(taken - recorded) <= DATE_TOLERANCE_MS }
                .minByOrNull { (_, taken, _) -> abs(taken - recorded) } ?: continue
            entries -= hit
            matches += item to hit.first
        }
        return matches
    }

    /** Full read access, or the user's "selected photos and videos" grant, which limits what MediaStore returns. */
    private fun hasPermission(permission: String): Boolean = listOf(permission, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }

    private fun persistIndex() {
        try {
            indexFile.parentFile?.mkdirs()
            val temp = File(indexFile.parentFile, "${indexFile.name}.tmp")
            temp.writeText(json.encodeToString(mapSerializer, uploadedIndex))
            temp.renameTo(indexFile)
        } catch (_: Exception) {
        }
    }

    companion object {
        private const val DATE_TOLERANCE_MS = 2_000L

        /** Android keeps at most 512 persisted grants per app, so half of them stay free for queued uploads. */
        internal const val MAX_SOURCES = 256

        internal fun extensionFor(mimeType: String, streamUrl: String): String {
            val normalized = mimeType.substringBefore(';').trim().lowercase()
            val mapped = when (normalized) {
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
                else -> MimeTypeMap.getSingleton().getExtensionFromMimeType(normalized)
            }
            if (!mapped.isNullOrBlank()) return mapped
            val path = streamUrl.substringBefore('?')
            val fromPath = path.substringAfterLast('.', "").lowercase().takeIf { it.matches(Regex("[a-z0-9]{2,5}")) }
            return fromPath ?: if (normalized.startsWith("image/")) "jpg" else "mp4"
        }
    }
}
