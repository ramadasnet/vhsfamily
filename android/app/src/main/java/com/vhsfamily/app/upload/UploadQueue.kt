package com.vhsfamily.app.upload

import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.util.Log
import androidx.core.net.toUri
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.ApiException
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit

@Serializable
data class UploadedPart(val partNumber: Int, val etag: String)

@Serializable
data class UploadLocation(val latitude: Double, val longitude: Double)

@Serializable
data class UploadMetadata(
    val filename: String,
    val mimeType: String,
    val sizeBytes: Long,
    val title: String,
    val durationSec: Double? = null,
    val width: Int,
    val height: Int,
    val recordedAt: Long? = null,
    val mediaType: String = "video",
    val location: UploadLocation? = null,
)

@Serializable
enum class UploadPhase { Preparing, Parts, Complete, Poster, Abort, Done, Cancelled }

/** One video upload, persisted after every step so WorkManager can resume it after the app or device restarts. */
@Serializable
data class UploadJob(
    val id: String,
    val batch: String,
    val userId: String,
    val server: String,
    val sourceUri: String? = null,
    val localFile: String? = null,
    val requestedTitle: String? = null,
    val albumId: String? = null,
    val newAlbumName: String? = null,
    val title: String? = null,
    val metadata: UploadMetadata? = null,
    val videoId: String? = null,
    val phase: UploadPhase = UploadPhase.Preparing,
    val partSize: Long? = null,
    val partCount: Int = 0,
    val parts: List<UploadedPart> = emptyList(),
    val error: String? = null,
    val attempts: Int = 0,
    val cancelRequested: Boolean = false,
    val videoComplete: Boolean = false,
    val progress: Double = 0.0,
) {
    val terminal: Boolean get() = phase == UploadPhase.Done || phase == UploadPhase.Cancelled
}

/**
 * Durable upload queue. Jobs live in no-backup storage; each runs as unique WorkManager work whose network
 * constraint follows the Wi-Fi only / cellular setting, so uploads continue after the app is closed.
 */
class UploadQueue(private val app: VhsApplication) {
    private val root = File(app.noBackupFilesDir, "uploads").apply { mkdirs() }
    private val file = File(root, "queue.json")
    private val serializer = ListSerializer(UploadJob.serializer())
    private val lock = Any()
    private val mutableJobs = MutableStateFlow(load())
    private val mutableStorageError = MutableStateFlow<String?>(null)
    private val mutableRevision = MutableStateFlow(0)
    private val mutableWifi = MutableStateFlow(true)
    val jobs: StateFlow<List<UploadJob>> = mutableJobs.asStateFlow()
    val storageError: StateFlow<String?> = mutableStorageError.asStateFlow()

    /** Bumps when a job finishes so album screens reload. */
    val revision: StateFlow<Int> = mutableRevision.asStateFlow()
    val wifiAvailable: StateFlow<Boolean> = mutableWifi.asStateFlow()
    private val work get() = WorkManager.getInstance(app)

    init {
        val connectivity = app.getSystemService(ConnectivityManager::class.java)
        val request = NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED).build()
        mutableWifi.value = connectivity.getNetworkCapabilities(connectivity.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) == true
        connectivity.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
            private val available = mutableSetOf<Network>()
            override fun onAvailable(network: Network) {
                synchronized(available) { available.add(network); mutableWifi.value = true }
            }
            override fun onLost(network: Network) {
                synchronized(available) { available.remove(network); mutableWifi.value = available.isNotEmpty() }
            }
        })
        app.scope.launch(Dispatchers.IO) {
            // New and resumed work picks up the network policy; an upload in flight finishes its current part first.
            app.settings.uploadOverCellular.drop(1).collect { for (job in jobs.value) if (!job.terminal && owns(job)) schedule(job.id, ExistingWorkPolicy.KEEP, update = true) }
        }
    }

    private fun load(): List<UploadJob> = runCatching { app.api.json.decodeFromString(serializer, file.readText()) }.getOrDefault(emptyList())

    fun folder(id: String) = File(root, id)

    fun job(id: String): UploadJob? = jobs.value.firstOrNull { it.id == id }

    fun owns(job: UploadJob): Boolean = app.session.user?.id == job.userId && app.api.baseUrl.toString() == job.server

    /** Picked media that unfinished uploads of any account still have to read. */
    fun sourcesInUse(): Set<String> = jobs.value.filterNot { it.terminal }.mapNotNull { it.sourceUri }.toSet()

    /** Applies [transform] to a job and persists the queue atomically. */
    fun update(id: String, transform: (UploadJob) -> UploadJob): UploadJob? = synchronized(lock) {
        val list = mutableJobs.value.map { if (it.id == id) transform(it) else it }
        persist(list)
        list.firstOrNull { it.id == id }
    }

    /** Applies [transform] to every job of a batch (shared album id). */
    fun updateBatch(batch: String, transform: (UploadJob) -> UploadJob) = synchronized(lock) {
        persist(mutableJobs.value.map { if (it.batch == batch) transform(it) else it })
    }

    private fun persist(list: List<UploadJob>) {
        try {
            val temp = File(root, "queue.json.tmp")
            temp.writeText(app.api.json.encodeToString(serializer, list))
            if (!temp.renameTo(file)) throw java.io.IOException("Could not save the upload queue")
            mutableJobs.value = list
            mutableStorageError.value = null
        } catch (error: Exception) {
            Log.w("UploadQueue", "Could not save the upload queue", error)
            mutableStorageError.value = app.getString(R.string.upload_error_queue)
            throw error
        }
    }

    fun finished() {
        mutableRevision.value += 1
    }

    /**
     * Queues picked media ([uris], read permission persisted until copied) and app-made files ([localFiles], copied
     * before returning) into one batch that shares an existing album or creates [newAlbumName].
     */
    fun enqueue(uris: List<Uri> = emptyList(), localFiles: List<File> = emptyList(), albumId: String? = null, newAlbumName: String? = null, title: String? = null) {
        val user = app.session.user ?: throw ApiException(app.getString(R.string.session_expired), 401)
        val name = newAlbumName?.trim()
        if (albumId == null && (name.isNullOrEmpty() || name.length > 80)) throw ApiException(app.getString(R.string.choose_album_for_films))
        val batch = UUID.randomUUID().toString()
        val server = app.api.baseUrl.toString()
        val added = mutableListOf<UploadJob>()
        try {
            for (uri in uris) {
                runCatching { app.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) }
                val job = UploadJob(UUID.randomUUID().toString(), batch, user.id, server, sourceUri = uri.toString(), albumId = albumId, newAlbumName = name)
                folder(job.id).mkdirs()
                added += job
            }
            for (source in localFiles) {
                val job = UploadJob(
                    UUID.randomUUID().toString(), batch, user.id, server,
                    localFile = "original.${source.extension.ifEmpty { "mp4" }}",
                    requestedTitle = title?.take(120), albumId = albumId, newAlbumName = name,
                )
                folder(job.id).mkdirs()
                added += job
                source.copyTo(File(folder(job.id), job.localFile!!), overwrite = true)
            }
            synchronized(lock) { persist(mutableJobs.value + added) }
        } catch (error: Exception) {
            added.forEach { cleanup(it) }
            if (error is ApiException) throw error
            Log.w("UploadQueue", "Could not queue uploads", error)
            throw ApiException(app.getString(R.string.upload_error_queue))
        }
        added.forEach { schedule(it.id) }
    }

    fun retry(id: String) {
        val job = job(id) ?: return
        if (!owns(job)) return
        update(id) { it.copy(error = null, attempts = 0) }
        schedule(id, ExistingWorkPolicy.REPLACE)
    }

    fun cancel(id: String) {
        val job = job(id) ?: return
        if (job.terminal) return
        update(id) { it.copy(cancelRequested = true, error = null) }
        // Replacing stops a transfer in flight; the new run aborts the server upload or marks it cancelled.
        schedule(id, ExistingWorkPolicy.REPLACE)
    }

    /** Removes completed and cancelled jobs of the current account from the queue list. */
    fun clearFinished() = synchronized(lock) {
        val (finished, rest) = mutableJobs.value.partition { it.terminal && owns(it) }
        // Usually gone already, unless the process died right after the job finished.
        finished.forEach { folder(it.id).deleteRecursively() }
        persist(rest)
    }

    /** Re-drives owned jobs after sign-in; jobs of another account or server wait without being discarded. */
    fun credentialsChanged() {
        for (job in jobs.value) {
            if (job.terminal) continue
            if (owns(job)) schedule(job.id) else work.cancelUniqueWork(workName(job.id))
        }
    }

    /** Resumes owned jobs once the session is known (WorkManager also restarts persisted work on its own). */
    fun recover() = credentialsChanged()

    fun cleanup(job: UploadJob, releasePermission: Boolean = true) {
        folder(job.id).deleteRecursively()
        if (releasePermission) {
            job.sourceUri?.let { uri -> runCatching { app.contentResolver.releasePersistableUriPermission(uri.toUri(), Intent.FLAG_GRANT_READ_URI_PERMISSION) } }
        }
    }

    fun status(job: UploadJob): String = app.getString(
        when {
            job.phase == UploadPhase.Done -> R.string.status_done
            job.phase == UploadPhase.Cancelled -> R.string.status_cancelled
            job.error != null -> R.string.status_failed
            job.cancelRequested -> R.string.status_cancelling
            !app.settings.uploadOverCellular.value && !wifiAvailable.value -> R.string.status_waiting_wifi
            job.phase == UploadPhase.Preparing -> R.string.status_preparing
            else -> R.string.status_uploading
        },
    )

    /** Enqueues (or, with [update], re-constrains) the job's unique work. */
    fun schedule(id: String, policy: ExistingWorkPolicy = ExistingWorkPolicy.KEEP, update: Boolean = false) {
        val job = job(id) ?: return
        val cellular = app.settings.uploadOverCellular.value
        // Cancellation only needs a short request, so it may use any network.
        val network = if (cellular || job.cancelRequested) NetworkType.CONNECTED else NetworkType.UNMETERED
        val builder = OneTimeWorkRequestBuilder<UploadWorker>()
            .setInputData(workDataOf(UploadWorker.JOB_ID to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(network).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            .addTag(UploadWorker.TAG)
        val existing = if (update) work.getWorkInfosForUniqueWork(workName(id)).get().firstOrNull { !it.state.isFinished } else null
        if (existing != null) work.updateWork(builder.setId(existing.id).build())
        else work.enqueueUniqueWork(workName(id), policy, builder.build())
    }

    companion object {
        fun workName(id: String) = "upload-$id"
    }
}
