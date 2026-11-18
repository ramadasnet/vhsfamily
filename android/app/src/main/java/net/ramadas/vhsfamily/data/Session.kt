package net.ramadas.vhsfamily.data

import android.app.Activity
import android.net.Uri
import androidx.core.net.toUri
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.Serializable
import net.ramadas.vhsfamily.BuildConfig
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.VhsApplication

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
        app.holidays.signOut()
        tokens.clear()
        api.token = null
        mutable.update { it.copy(user = null, family = null, signingIn = false) }
        app.uploads.credentialsChanged()
    }

    fun clearError() = mutable.update { it.copy(error = null) }

    private fun accept(response: AppTokenResponse) {
        try {
            tokens.save(response.token)
        } catch (_: Exception) {
            throw ApiException(api.string(R.string.could_not_save_sign_in))
        }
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

    /** Sign in with Google through Credential Manager, then exchange the ID token at /api/auth/google. */
    suspend fun signInWithGoogle(activity: Activity) {
        if (mutable.value.signingIn) return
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
        } catch (_: GetCredentialCancellationException) {
        } catch (_: NoCredentialException) {
            mutable.update { it.copy(error = api.string(R.string.google_no_account)) }
        } catch (error: GetCredentialException) {
            mutable.update { it.copy(error = error.message ?: api.string(R.string.could_not_open_sign_in)) }
        } catch (error: ApiException) {
            mutable.update { it.copy(error = error.message) }
        } finally {
            mutable.update { it.copy(signingIn = false) }
        }
    }

    /** Start of the web flow; the server hands back vhsfamily://auth?code=... */
    fun webSignInUri(): Uri = api.resolve("/auth/app").toString().toUri()

    fun webSignInStarted() = mutable.update { it.copy(signingIn = true, error = null) }

    fun webSignInEnded(error: String? = null) = mutable.update { it.copy(signingIn = false, error = error ?: it.error) }

    /** Completes the web flow from the Auth Tab result or the deep link. */
    suspend fun completeWebSignIn(uri: Uri) {
        mutable.update { it.copy(signingIn = true, error = null) }
        try {
            val code = uri.takeIf { it.scheme == "vhsfamily" && it.host == "auth" }?.getQueryParameter("code")
                ?: throw ApiException(api.string(R.string.callback_invalid))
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
}
