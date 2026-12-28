package com.vhsfamily.app.data

import android.content.Context
import androidx.annotation.StringRes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.serializer
import com.vhsfamily.app.R
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** API failure with a message ready to show; [status] is the HTTP status when the server answered. */
class ApiException(message: String, val status: Int? = null) : IOException(message) {
    val transient: Boolean get() = status == null || status == 408 || status == 429 || status >= 500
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

    private suspend fun send(path: String, method: String, body: String?): String = withContext(Dispatchers.IO) {
        val builder = Request.Builder().url(resolve(path))
            .method(method, body?.toRequestBody(JSON) ?: if (method == "GET") null else ByteArray(0).toRequestBody(JSON))
        val bearer = token
        bearer?.let { builder.header("Authorization", "Bearer $it") }
        val response = try {
            http.newCall(builder.build()).execute()
        } catch (error: IOException) {
            throw ApiException(string(R.string.network_error))
        }
        response.use {
            val text = it.body.string()
            // Without a bearer token a 401 is a rejected sign-in, not an expired session: show the server's reason.
            if (it.code == 401 && bearer != null) {
                withContext(Dispatchers.Main) { onUnauthorized?.invoke() }
                throw ApiException(string(R.string.session_expired), 401)
            }
            if (!it.isSuccessful) throw ApiException(errorMessage(text) ?: it.message.ifEmpty { "HTTP ${it.code}" }, it.code)
            text
        }
    }

    /** Reads h3's `statusMessage` from an error body. */
    fun errorMessage(text: String): String? = runCatching { json.decodeFromString<ServerError>(text).statusMessage }.getOrNull()

    @Serializable
    private data class ServerError(val statusMessage: String? = null)

    companion object {
        val JSON = "application/json".toMediaType()
    }
}
