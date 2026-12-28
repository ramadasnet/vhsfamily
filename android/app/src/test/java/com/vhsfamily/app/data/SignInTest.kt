package com.vhsfamily.app.data

import android.app.Activity
import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performScrollTo
import androidx.core.net.toUri
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.NoCredentialException
import androidx.test.core.app.ApplicationProvider
import com.vhsfamily.app.R
import com.vhsfamily.app.VhsApplication
import com.vhsfamily.app.ui.SignInScreen
import com.vhsfamily.app.ui.VhsTheme
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.net.ServerSocket
import kotlin.concurrent.thread

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], application = Application::class)
@OptIn(ExperimentalCoroutinesApi::class)
class SignInTest {
    @get:Rule
    val compose = createComposeRule()

    private val context: Application get() = ApplicationProvider.getApplicationContext()

    @Test
    fun cancelledGoogleSignInShowsAMessage() {
        // Play Services reports an unregistered signing certificate this way too.
        assertEquals(R.string.google_not_completed, googleSignInError(GetCredentialCancellationException("activity is cancelled by the user.")))
        assertEquals(R.string.google_not_completed, googleSignInError(GetCredentialUnknownException("[28444] Developer console is not set up correctly.")))
        assertEquals(R.string.google_no_account, googleSignInError(NoCredentialException()))
    }

    @Test
    fun rejectedSignInIsNotAnExpiredSession() {
        assertEquals("Invalid or expired Google identity token" to false, unauthorizedResponse(token = null))
        assertEquals(context.getString(R.string.session_expired) to true, unauthorizedResponse(token = "bearer"))
    }

    /** Message shown for a 401 and whether it signed the user out. */
    private fun unauthorizedResponse(token: String?): Pair<String?, Boolean> = ServerSocket(0).use { server ->
        thread {
            server.accept().use { socket ->
                val input = socket.getInputStream().bufferedReader()
                while (!input.readLine().isNullOrEmpty()) Unit
                val body = """{"statusMessage":"Invalid or expired Google identity token"}"""
                socket.getOutputStream().write("HTTP/1.1 401 Unauthorized\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body".toByteArray())
            }
        }
        val settings = AppSettings(context).apply { setServerUrl("http://127.0.0.1:${server.localPort}".toHttpUrl()) }
        var signedOut = false
        val api = ApiClient(context, settings).apply {
            this.token = token
            onUnauthorized = { signedOut = true }
        }
        // The sign-out callback runs on Main, which runBlocking would otherwise hold.
        Dispatchers.setMain(Dispatchers.Unconfined)
        val error = try {
            runCatching { runBlocking { api.request<String>("/api/me") } }.exceptionOrNull()
        } finally {
            Dispatchers.resetMain()
        }
        error?.message to signedOut
    }

    @Test
    @Config(application = VhsApplication::class)
    fun webSignInDeepLinkStillCompletesAfterACancelledTabResult() = runBlocking {
        val session = VhsApplication.instance.session
        val state = session.beginWebSignIn().getQueryParameter("state")
        session.webSignInEnded()
        session.completeWebSignIn("vhsfamily://auth?state=$state".toUri())
        // The link was processed (it has no code), not ignored.
        assertEquals(context.getString(R.string.callback_invalid), session.state.value.error)
    }

    @Test
    @Config(application = VhsApplication::class)
    fun startingGoogleSignInClearsPendingWebSignIn() = runBlocking {
        val session = VhsApplication.instance.session
        val state = session.beginWebSignIn().getQueryParameter("state")
        session.webSignInEnded()
        session.signInWithGoogle(Robolectric.buildActivity(Activity::class.java).create().get())
        session.clearError()
        session.completeWebSignIn("vhsfamily://auth?state=$state".toUri())
        // The old browser deep link is ignored once native Google sign-in has started.
        assertNull(session.state.value.error)
    }

    @Test
    @Config(qualifiers = "w360dp-h640dp")
    fun errorIsVisibleNextToTheTappedButtonOnAShortScreen() {
        var state by mutableStateOf(SessionState(restoring = false))
        val message = context.getString(R.string.google_not_completed)
        compose.setContent { VhsTheme { SignInScreen(state, {}, {}, {}, nativeGoogle = true) } }
        compose.onNodeWithText(context.getString(R.string.sign_in_google)).performScrollTo()
        state = state.copy(error = message)
        compose.onNodeWithText(message).assertIsDisplayed()
    }
}
