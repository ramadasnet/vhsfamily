package com.vhsfamily.app.data

import android.app.Activity
import android.net.Uri
import android.util.Log
import androidx.annotation.StringRes
import androidx.core.net.toUri
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException
import java.io.IOException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import com.vhsfamily.app.BuildConfig
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import java.util.UUID

data class SessionState(
    val restoring: Boolean = true,
    val user: SessionUser? = null,
    val family: FamilyDTO? = null,
    val signingIn: Boolean = false,
    val error: String? = null,
)

/** Signed-in user, sign-in flows (Google via Credential Manager, the /auth/app web flow) and sign-out. */
class Session(private val app: VhsApplication) {
    private val api get() = app.api
    private val tokens get() = app.tokens
    private val mutable = MutableStateFlow(SessionState())
    val state: StateFlow<SessionState> = mutable.asStateFlow()
    val user: SessionUser? get() = mutable.value.user
    private var pendingWebState: String? = null

    init {
        api.token = tokens.read()
        api.onUnauthorized = { signOut() }
        // A cached profile lets background uploads resume before the network answers /api/me.
        tokens.profile?.takeIf { api.token != null }?.let { cached ->
            runCatching { api.json.decodeFromString<Profile>(cached) }.getOrNull()?.let { profile ->
                mutable.value = SessionState(restoring = true, user = profile.user, family = profile.family)
            }
        }
    }

    suspend fun restore() {
        if (api.token == null) {
            mutable.update { it.copy(restoring = false, user = null, family = null) }
            return
        }
        try {
            val me: MeResponse = api.request("/api/me")
            remember(me.user, me.family)
            mutable.update { it.copy(user = me.user, family = me.family) }
            app.holidays.signedIn()
        } catch (error: ApiException) {
            mutable.update { it.copy(error = error.message) }
        } finally {
            mutable.update { it.copy(restoring = false) }
        }
    }

    fun signOut() {
        pendingWebState = null
        app.holidays.signOut()
        tokens.clear()
        api.token = null
        mutable.update { it.copy(user = null, family = null, signingIn = false) }
        app.uploads.credentialsChanged()
        app.albumMedia.clear(inUse = app.uploads.jobs.value.filterNot { it.terminal }.mapNotNull { it.sourceUri }.toSet())
    }

    fun clearError() = mutable.update { it.copy(error = null) }

    /** Updates the cached family after family settings change (for example a rename). */
    fun updateFamily(family: FamilyDTO) {
        val currentUser = mutable.value.user ?: return
        remember(currentUser, family)
        mutable.update { it.copy(family = family) }
    }

    private fun accept(response: AppTokenResponse) {
        try {
            tokens.save(response.token)
        } catch (_: Exception) {
            throw ApiException(api.string(R.string.could_not_save_sign_in))
        }
        pendingWebState = null
        api.token = response.token
        remember(response.user, response.family)
        mutable.update { it.copy(user = response.user, family = response.family, error = null) }
        app.holidays.signedIn()
        if (app.holidays.state.value.homeName == null) app.holidays.requestHome()
        app.uploads.credentialsChanged()
    }

    private fun remember(user: SessionUser, family: FamilyDTO) {
        tokens.profile = api.json.encodeToString(Profile.serializer(), Profile(user, family))
    }

    suspend fun nativeGoogleAvailable(): Boolean {
        if (BuildConfig.GOOGLE_SERVER_CLIENT_ID.isBlank()) return false
        return try {
            api.request<Providers>("/api/auth/providers").nativeGoogle
        } catch (_: IOException) {
            false
        } catch (_: IllegalArgumentException) {
            false
        }
    }

    @Serializable
    private data class Providers(val nativeGoogle: Boolean)

    /** Sign in with Google through Credential Manager, then exchange the ID token at /api/auth/google. */
    suspend fun signInWithGoogle(activity: Activity) {
        if (mutable.value.signingIn) return
        pendingWebState = null
        if (BuildConfig.GOOGLE_SERVER_CLIENT_ID.isBlank()) {
            mutable.update { it.copy(error = api.string(R.string.google_not_configured)) }
            return
        }
        mutable.update { it.copy(signingIn = true, error = null) }
        try {
            val option = GetSignInWithGoogleOption.Builder(BuildConfig.GOOGLE_SERVER_CLIENT_ID).build()
            val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
            val credential = CredentialManager.create(activity).getCredential(activity, request).credential
            if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                throw ApiException(api.string(R.string.google_no_token))
            }
            val idToken = GoogleIdTokenCredential.createFrom(credential.data).idToken
            accept(api.request("/api/auth/google", "POST", GoogleBody(idToken)))
        } catch (error: GetCredentialException) {
            Log.w(TAG, "Google sign-in failed: ${error.type}", error)
            mutable.update { it.copy(error = api.string(googleSignInError(error))) }
        } catch (error: GoogleIdTokenParsingException) {
            Log.w(TAG, "Google sign-in returned an unreadable token", error)
            mutable.update { it.copy(error = api.string(R.string.google_no_token)) }
        } catch (error: ApiException) {
            mutable.update { it.copy(error = error.message) }
        } finally {
            mutable.update { it.copy(signingIn = false) }
        }
    }

    /**
     * Starts the web flow: returns the URL to open and remembers the state the server must echo back,
     * so a `vhsfamily://auth` link from elsewhere cannot swap the signed-in account.
     */
    fun beginWebSignIn(): Uri {
        val state = UUID.randomUUID().toString()
        pendingWebState = state
        mutable.update { it.copy(signingIn = true, error = null) }
        return api.resolve("/auth/app?state=$state").toString().toUri()
    }

    /**
     * The web tab closed. The pending state stays valid: browsers without Auth Tab report a cancelled result
     * just before the `vhsfamily://auth` deep link arrives, and that link still has to complete the sign-in.
     */
    fun webSignInEnded(error: String? = null) {
        mutable.update { it.copy(signingIn = false, error = error ?: it.error) }
    }

    /** Completes the web flow from the Auth Tab result or the deep link; anything else is ignored. */
    suspend fun completeWebSignIn(uri: Uri) {
        val expected = pendingWebState
        val ours = uri.scheme == "vhsfamily" && uri.host == "auth"
        if (!ours || expected == null) return
        pendingWebState = null
        mutable.update { it.copy(signingIn = true, error = null) }
        try {
            if (uri.getQueryParameter("state") != expected) throw ApiException(api.string(R.string.callback_invalid))
            val code = uri.getQueryParameter("code") ?: throw ApiException(api.string(R.string.callback_invalid))
            accept(api.request("/api/auth/app/token", "POST", CodeBody(code)))
        } catch (error: ApiException) {
            mutable.update { it.copy(error = error.message) }
        } finally {
            mutable.update { it.copy(signingIn = false) }
        }
    }

    @Serializable
    private data class Profile(val user: SessionUser, val family: FamilyDTO)

    @Serializable
    data class GoogleBody(val idToken: String)

    @Serializable
    data class CodeBody(val code: String)

    private companion object {
        const val TAG = "Session"
    }
}

/**
 * Message for a failed Google sign-in. Play Services also reports an unregistered package or signing certificate
 * as a user cancellation, so cancellations must not be silent.
 */
@StringRes
internal fun googleSignInError(error: GetCredentialException): Int =
    if (error is NoCredentialException) R.string.google_no_account else R.string.google_not_completed
