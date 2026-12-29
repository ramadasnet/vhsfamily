package com.vhsfamily.app.upload

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.pm.ServiceInfo
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.data.ApiException
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

/** Drives one [UploadJob] through preparation, multipart parts, completion and poster, persisting every step. */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val app = context.applicationContext as VhsApplication
    private val queue get() = app.uploads
    private val api get() = app.api
    private var lastProgressWrite = 0L

    override suspend fun doWork(): Result {
        val id = inputData.getString(JOB_ID) ?: return Result.failure()
        // A cached profile is enough; otherwise wait for the launch-time session restore.
        app.session.state.first { it.user != null || !it.restoring }
        try {
            setForeground(foregroundInfo(id))
        } catch (_: Exception) {
            // Background start restrictions can refuse a foreground service; the work still runs and resumes if stopped.
        }
        while (true) {
            val job = queue.job(id) ?: return Result.success()
            if (job.terminal || job.error != null || !queue.owns(job)) return Result.success()
            try {
                step(job)
            } catch (error: CancellationException) {
                // A stopped worker still has to abort an upload it already registered, or the row lives on.
                withContext(NonCancellable) { abortIfNeeded(id) }
                throw error
            } catch (error: Exception) {
                val failure = error as? ApiException ?: ApiException(error.message ?: error.toString())
                if (failure.status == 401) withContext(Dispatchers.Main) { app.session.signOut() }
                if (failure.transient && job.attempts < 3) {
                    queue.update(id) { it.copy(attempts = it.attempts + 1) }
                    return Result.retry()
                }
                queue.update(id) { it.copy(error = failure.message) }
                return Result.success()
            }
        }
    }

    private suspend fun step(job: UploadJob) {
        if (job.cancelRequested && job.phase != UploadPhase.Abort) return finishCancellation(job)
        when (job.phase) {
            UploadPhase.Preparing -> prepare(job)
            UploadPhase.Parts -> uploadPart(job)
            UploadPhase.Complete -> complete(job)
            UploadPhase.Poster -> poster(job)
            UploadPhase.Abort -> abort(job)
            UploadPhase.Done, UploadPhase.Cancelled -> Unit
        }
    }

    /** Sends the abort for a job whose cancellation arrived after /api/upload/init had already created the video. */
    private suspend fun abortIfNeeded(id: String) {
        val job = queue.job(id) ?: return
        if (job.videoId == null || job.videoComplete || job.terminal) return
        if (!job.cancelRequested || !queue.owns(job)) return
        runCatching { abort(job) }
    }

    private suspend fun prepare(start: UploadJob) {
        var job = start
        val folder = queue.folder(job.id).apply { mkdirs() }
        val source = job.sourceUri?.let(Uri::parse)
        var file = job.localFile?.let { File(folder, it) }?.takeIf { it.exists() }
        if (file == null) {
            source ?: throw ApiException(app.getString(R.string.original_missing), 404)
            file = withContext(Dispatchers.IO) { UploadPreparation.copy(app, source, folder) }
            job = queue.update(job.id) { it.copy(localFile = file.name) } ?: return
        }
        if (job.metadata == null) {
            val date = source?.let { UploadPreparation.dateTaken(app, it) }
            val metadata = withContext(Dispatchers.IO) { UploadPreparation.metadata(app, file, date, folder) }
                .let { meta -> job.requestedTitle?.takeIf { it.isNotBlank() }?.let { meta.copy(title = it) } ?: meta }
            job = queue.update(job.id) { it.copy(metadata = metadata, title = metadata.title, progress = 0.06) } ?: return
        }
        if (job.videoId == null) {
            // One job per batch creates the shared album; siblings wait for its id, or take over if it fails.
            if (job.albumId == null) {
                val leader = queue.jobs.value.firstOrNull { it.batch == job.batch && !it.terminal && it.error == null }
                if (leader?.id != job.id) {
                    queue.jobs.first { list ->
                        val me = list.firstOrNull { it.id == job.id }
                        me == null || me.albumId != null || me.cancelRequested ||
                            list.firstOrNull { it.batch == job.batch && !it.terminal && it.error == null }?.id == job.id
                    }
                    return
                }
            }
            val metadata = job.metadata!!
            // This call creates the album and video server-side, so it must finish even when the work is being
            // cancelled: losing its response would strand a row nothing can abort. Cancellation is picked up next.
            val response: InitResponse = withContext(NonCancellable) {
                api.request<InitResponse, InitBody>(
                    "/api/upload/init", "POST",
                    InitBody(
                        filename = metadata.filename, mimeType = metadata.mimeType, sizeBytes = metadata.sizeBytes, title = metadata.title,
                        durationSec = metadata.durationSec, width = metadata.width.takeIf { it > 0 }, height = metadata.height.takeIf { it > 0 },
                        recordedAt = metadata.recordedAt, albumId = job.albumId,
                        newAlbum = if (job.albumId == null) job.newAlbumName?.let { NewAlbum(it) } else null,
                    ),
                )
            }
            queue.update(job.id) { it.copy(videoId = response.videoId, partSize = response.partSize) }
            queue.updateBatch(job.batch) { it.copy(albumId = response.albumId) }
            job = queue.job(job.id) ?: return
        }
        val size = file.length()
        val partSize = job.partSize!!
        val count = ((size + partSize - 1) / partSize).toInt()
        if (count == 0) throw ApiException(app.getString(R.string.not_playable), 415)
        queue.update(job.id) { it.copy(partCount = count, phase = UploadPhase.Parts, attempts = 0, progress = 0.12) }
    }

    private suspend fun uploadPart(job: UploadJob) {
        val next = (1..job.partCount).firstOrNull { number -> job.parts.none { it.partNumber == number } }
        if (next == null) {
            queue.update(job.id) { it.copy(phase = UploadPhase.Complete) }
            return
        }
        val file = File(queue.folder(job.id), job.localFile ?: throw ApiException(app.getString(R.string.original_missing), 404))
        if (!file.exists()) throw ApiException(app.getString(R.string.original_missing), 404)
        val partSize = job.partSize!!
        val offset = (next - 1) * partSize
        val length = minOf(partSize, file.length() - offset)
        val body = FileRangeBody(file, offset, length, OCTET) { sent ->
            val fraction = sent.toDouble() / length
            progress(job.id, 0.12 + 0.8 * (job.parts.size + fraction) / maxOf(1, job.partCount))
        }
        val text = send(Request.Builder().url(api.resolve("/api/upload/part?videoId=${job.videoId}&partNumber=$next")).put(body))
        val part = api.json.decodeFromString<UploadedPart>(text)
        if (part.partNumber !in 1..job.partCount || part.etag.isEmpty()) throw ApiException("Invalid part response", 502)
        queue.update(job.id) { current ->
            val parts = current.parts.filter { it.partNumber != part.partNumber } + part
            current.copy(parts = parts, attempts = 0, progress = 0.12 + 0.8 * parts.size / maxOf(1, current.partCount))
        }
    }

    private suspend fun complete(job: UploadJob) {
        val body = api.json.encodeToString(CompleteBody.serializer(), CompleteBody(job.videoId!!, job.parts.sortedBy { it.partNumber }, job.metadata?.location))
        send(Request.Builder().url(api.resolve("/api/upload/complete")).post(body.toRequestBody(JSON)))
        queue.update(job.id) { it.copy(videoComplete = true, cancelRequested = false, phase = UploadPhase.Poster, attempts = 0, progress = 0.95) }
    }

    private suspend fun poster(job: UploadJob) {
        val poster = File(queue.folder(job.id), "poster.jpg")
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", "poster.jpg", poster.asRequestBody("image/jpeg".toMediaType()))
            .build()
        send(Request.Builder().url(api.resolve("/api/upload/poster?videoId=${job.videoId}")).post(body))
        // Before the job turns terminal: a finished job isn't picked up again if the process dies in between.
        job.sourceUri?.let { app.albumMedia.recordUploaded(job.videoId!!, it, queue.sourcesInUse()) }
        val done = queue.update(job.id) { it.copy(phase = UploadPhase.Done, progress = 1.0, attempts = 0) } ?: return
        queue.cleanup(done, releasePermission = false)
        queue.finished()
    }

    private suspend fun abort(job: UploadJob) {
        val body = api.json.encodeToString(AbortBody.serializer(), AbortBody(job.videoId!!))
        try {
            send(Request.Builder().url(api.resolve("/api/upload/abort")).post(body.toRequestBody(JSON)))
            markCancelled(job)
        } catch (error: ApiException) {
            when (error.status) {
                404 -> markCancelled(job)
                // The upload completed before the abort arrived: keep the video and finish its poster.
                409 -> queue.update(job.id) { it.copy(videoComplete = true, cancelRequested = false, phase = UploadPhase.Poster, progress = 0.95) }
                else -> throw error
            }
        }
    }

    private fun finishCancellation(job: UploadJob) {
        if (job.videoId != null && !job.videoComplete) queue.update(job.id) { it.copy(phase = UploadPhase.Abort) } else markCancelled(job)
    }

    private fun markCancelled(job: UploadJob) {
        val done = queue.update(job.id) { it.copy(phase = if (it.videoComplete) UploadPhase.Done else UploadPhase.Cancelled) } ?: return
        queue.cleanup(done)
        queue.finished()
    }

    private fun progress(id: String, value: Double) {
        val now = System.currentTimeMillis()
        if (now - lastProgressWrite < 500) return
        lastProgressWrite = now
        queue.update(id) { it.copy(progress = value) }
    }

    /** Sends an authorized request and returns the body, mapping failures to [ApiException]. */
    private suspend fun send(builder: Request.Builder): String = withContext(Dispatchers.IO) {
        val token = api.token ?: throw ApiException(app.getString(R.string.session_expired), 401)
        val response = try {
            uploadClient.newCall(builder.header("Authorization", "Bearer $token").build()).execute()
        } catch (_: IOException) {
            throw ApiException(app.getString(R.string.network_error))
        }
        response.use {
            val text = it.body.string()
            if (!it.isSuccessful) throw ApiException(api.errorMessage(text) ?: "HTTP ${it.code}", it.code)
            text
        }
    }

    private val uploadClient by lazy { api.http.newBuilder().writeTimeout(10, java.util.concurrent.TimeUnit.MINUTES).build() }

    private fun foregroundInfo(id: String): ForegroundInfo {
        val manager = app.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, app.getString(R.string.upload_channel), NotificationManager.IMPORTANCE_LOW))
        val notification: Notification = NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(app.getString(R.string.upload_notification_title))
            .setContentText(queue.job(id)?.title ?: app.getString(R.string.preparing_your_media))
            .setOngoing(true)
            .setSilent(true)
            .build()
        return ForegroundInfo(id.hashCode(), notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    }

    /** Streams one multipart range of the original without splitting it into part files. */
    private class FileRangeBody(
        private val file: File,
        private val offset: Long,
        private val length: Long,
        private val type: MediaType,
        private val onProgress: (Long) -> Unit,
    ) : RequestBody() {
        override fun contentType() = type
        override fun contentLength() = length
        override fun writeTo(sink: BufferedSink) {
            RandomAccessFile(file, "r").use { input ->
                input.seek(offset)
                val buffer = ByteArray(64 * 1024)
                var sent = 0L
                while (sent < length) {
                    val read = input.read(buffer, 0, minOf(buffer.size.toLong(), length - sent).toInt())
                    if (read < 0) throw IOException("Unexpected end of file")
                    sink.write(buffer, 0, read)
                    sent += read
                    onProgress(sent)
                }
            }
        }
    }

    @Serializable
    private data class NewAlbum(val name: String)

    @Serializable
    private data class InitBody(
        val filename: String,
        val mimeType: String,
        val sizeBytes: Long,
        val title: String,
        val durationSec: Double?,
        val width: Int?,
        val height: Int?,
        val recordedAt: Long?,
        val source: String = "google_photos",
        val albumId: String?,
        val newAlbum: NewAlbum?,
    )

    @Serializable
    private data class InitResponse(val videoId: String, val albumId: String, val partSize: Long)

    @Serializable
    private data class CompleteBody(val videoId: String, val parts: List<UploadedPart>, val location: UploadLocation?)

    @Serializable
    private data class AbortBody(val videoId: String)

    companion object {
        const val JOB_ID = "jobId"
        const val TAG = "upload"
        private const val CHANNEL = "uploads"
        private val JSON = "application/json".toMediaType()
        private val OCTET = "application/octet-stream".toMediaType()
    }
}
