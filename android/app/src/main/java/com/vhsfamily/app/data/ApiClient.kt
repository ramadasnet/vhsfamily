package com.vhsfamily.app.data

import android.content.Context
import android.util.Log
import androidx.annotation.StringRes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.serializer
import com.vhsfamily.app.R
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.AbstractCoroutineContextElement
import kotlin.coroutines.CoroutineContext

/** API failure with a message ready to show; [status] is the HTTP status when the server answered, [code] its machine-readable reason. */
class ApiException(message: String, val status: Int? = null, val code: String? = null) : IOException(message) {
    val transient: Boolean get() = status == null || status == 408 || status == 429 || status >= 500
}

/** In a coroutine's context: its API requests only go out while this [token] is signed in, so work that outlives its screen never reaches another account. */
class SignedInAs(val token: String?) : AbstractCoroutineContextElement(SignedInAs) {
    companion object Key : CoroutineContext.Key<SignedInAs>
}

/** Bearer-token JSON client for the VHS Family API, restricted to the configured server origin. */
class ApiClient(private val context: Context, private val settings: AppSettings) {
    @Volatile var token: String? = null
    var onUnauthorized: (() -> Unit)? = null
    val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        encodeDefaults = true
    }
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .build()

    /** Same client with the bearer token attached to same-origin requests (images and streaming). */
    val authorizedHttp: OkHttpClient = http.newBuilder().addInterceptor(Interceptor { chain ->
        val request = chain.request()
        val current = token
        if (current != null && sameOrigin(request.url)) {
            chain.proceed(request.newBuilder().header("Authorization", "Bearer $current").build())
        } else {
            chain.proceed(request)
        }
    }).build()

    val baseUrl: HttpUrl get() = settings.serverUrl

    fun string(@StringRes id: Int): String = context.getString(id)

    fun sameOrigin(url: HttpUrl): Boolean = url.scheme == baseUrl.scheme && url.host == baseUrl.host && url.port == baseUrl.port

    /** Resolves an API or media path against the server, rejecting other origins. */
    fun resolve(path: String): HttpUrl {
        val url = baseUrl.resolve(path) ?: path.toHttpUrlOrNull()
        if (url == null || !sameOrigin(url)) throw ApiException(string(R.string.invalid_server_url))
        return url
    }

    suspend inline fun <reified T> request(path: String, method: String = "GET"): T = request(path, serializer<T>(), method, null)

    suspend inline fun <reified T, reified B> request(path: String, method: String, body: B): T =
        request(path, serializer<T>(), method, json.encodeToString(serializer<B>(), body))

    suspend fun <T> request(path: String, serializer: KSerializer<T>, method: String, body: String?): T {
        val text = send(path, method, body)
        return json.decodeFromString(serializer, text)
    }

    /** Sends [file] as the whole request body. */
    suspend fun <T> upload(path: String, serializer: KSerializer<T>, file: File, type: String): T =
        json.decodeFromString(serializer, send(path, "POST", file.asRequestBody(type.toMediaTypeOrNull()), downloadHttp))

    /** Sends an API request whose response body is empty (such as 204 No Content). */
    suspend fun requestNoContent(path: String, method: String = "DELETE", body: String? = null) {
        send(path, method, body)
    }

    /**
     * Streams a same-origin media path into [destination] atomically via a temporary file and returns its size.
     * That has to be the Content-Length or [expectedBytes], when either is known, so a partial file never counts.
     */
    suspend fun downloadToFile(path: String, destination: File, expectedBytes: Long = 0, onProgress: (Long, Long) -> Unit = { _, _ -> }): Long = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url(resolve(path)).get()
        val bearer = token
        bearer?.let { builder.header("Authorization", "Bearer $it") }
        val call = downloadHttp.newCall(builder.build())
        // Blocking reads don't notice cancellation, so closing the call is what stops a stalled transfer.
        val watcher = launch(start = CoroutineStart.UNDISPATCHED) { try { awaitCancellation() } finally { call.cancel() } }
        var copied = 0L
        val response = try {
            call.execute()
        } catch (_: IOException) {
            coroutineContext.ensureActive()
            throw ApiException(string(R.string.network_error))
        }
        response.use { res ->
            if (res.code == 401 && bearer != null) {
                withContext(Dispatchers.Main) { onUnauthorized?.invoke() }
                throw ApiException(string(R.string.session_expired), 401)
            }
            if (!res.isSuccessful) {
                val text = res.body.string()
                Log.w(TAG, "Media download failed: HTTP ${res.code}")
                throw ApiException(errorMessage(text) ?: string(R.string.movie_error_download), res.code)
            }
            destination.parentFile?.mkdirs()
            val temp = File(destination.parentFile, "${destination.name}.tmp")
            val length = res.body.contentLength()
            val total = if (length >= 0) length else expectedBytes
            try {
                res.body.byteStream().use { input ->
                    temp.outputStream().use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            coroutineContext.ensureActive()
                            val read = input.read(buffer)
                            if (read < 0) break
                            output.write(buffer, 0, read)
                            copied += read
                            onProgress(copied, total)
                        }
                    }
                }
                if (copied <= 0L || (total > 0 && copied != total && copied != expectedBytes)) throw IOException("Incomplete download: $copied of $total bytes")
                if (destination.exists()) destination.delete()
                if (!temp.renameTo(destination)) throw IOException("Could not save downloaded media")
            } catch (error: Exception) {
                temp.delete()
                coroutineContext.ensureActive()
                if (error is CancellationException || error is ApiException) throw error
                Log.w(TAG, "Media download failed", error)
                throw ApiException(string(R.string.movie_error_download))
            }
        }
        watcher.cancel()
        copied
    }

    private val downloadHttp: OkHttpClient by lazy {
        http.newBuilder().readTimeout(5, TimeUnit.MINUTES).build()
    }

    private suspend fun send(path: String, method: String, body: String?): String =
        send(path, method, body?.toRequestBody(JSON) ?: if (method == "GET") null else ByteArray(0).toRequestBody(JSON), http)

    private suspend fun send(path: String, method: String, body: RequestBody?, client: OkHttpClient): String = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url(resolve(path))
            // The server writes invitation emails in this language when the user hasn't saved one.
            .header("Accept-Language", context.resources.configuration.locales[0].toLanguageTag())
            .method(method, body)
        val bearer = token
        val account = currentCoroutineContext()[SignedInAs]
        if (account != null && account.token != bearer) throw ApiException(string(R.string.session_expired), 401)
        bearer?.let { builder.header("Authorization", "Bearer $it") }
        val call = client.newCall(builder.build())
        val watcher = launch(start = CoroutineStart.UNDISPATCHED) { try { awaitCancellation() } finally { call.cancel() } }
        try {
            val response = try {
                call.execute()
            } catch (_: IOException) {
                coroutineContext.ensureActive()
                throw ApiException(string(R.string.network_error))
            }
            response.use {
                val text = try {
                    it.body.string()
                } catch (_: IOException) {
                    coroutineContext.ensureActive()
                    throw ApiException(string(R.string.network_error))
                }
                coroutineContext.ensureActive()
                // Without a bearer token a 401 is a rejected sign-in, not an expired session: show the server's reason.
                if (it.code == 401 && bearer != null) {
                    if (token == bearer) {
                        withContext(Dispatchers.Main) {
                            if (token == bearer) onUnauthorized?.invoke()
                        }
                    }
                    throw ApiException(string(R.string.session_expired), 401)
                }
                if (!it.isSuccessful) throw ApiException(errorMessage(text) ?: it.message.ifEmpty { "HTTP ${it.code}" }, it.code, serverError(text)?.code)
                text
            }
        } finally {
            watcher.cancel()
        }
    }

    /** Reads h3's `statusMessage` from an error body. */
    fun errorMessage(text: String): String? = serverError(text)?.statusMessage

    private fun serverError(text: String): ServerError? = runCatching { json.decodeFromString<ServerError>(text) }.getOrNull()

    @Serializable
    private data class ServerError(val statusMessage: String? = null, val data: JsonElement? = null) {
        val code: String? get() = ((data as? JsonObject)?.get("code") as? JsonPrimitive)?.contentOrNull
    }

    companion object {
        val JSON = "application/json".toMediaType()
        private const val TAG = "ApiClient"
    }
}
