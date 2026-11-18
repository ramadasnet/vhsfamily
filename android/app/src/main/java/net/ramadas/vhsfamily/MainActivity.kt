package net.ramadas.vhsfamily

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.browser.auth.AuthTabIntent
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.launch
import net.ramadas.vhsfamily.ui.AppRoot
import net.ramadas.vhsfamily.ui.VhsTheme

class MainActivity : ComponentActivity() {
    private val app get() = application as VhsApplication

    // Auth Tab returns the vhsfamily://auth redirect directly, like ASWebAuthenticationSession on iOS.
    private val authTab = AuthTabIntent.registerActivityResultLauncher(this) { result ->
        when (result.resultCode) {
            AuthTabIntent.RESULT_OK -> result.resultUri?.let { uri -> lifecycleScope.launch { app.session.completeWebSignIn(uri) } }
                ?: app.session.webSignInEnded(getString(R.string.callback_invalid))
            AuthTabIntent.RESULT_CANCELED -> app.session.webSignInEnded()
            else -> app.session.webSignInEnded(getString(R.string.could_not_open_sign_in))
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContent {
            VhsTheme {
                AppRoot(onWebSignIn = ::webSignIn)
            }
        }
        if (savedInstanceState == null) handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    override fun onResume() {
        super.onResume()
        app.holidays.foreground()
    }

    private fun webSignIn() {
        if (app.session.state.value.signingIn) return
        app.session.webSignInStarted()
        try {
            AuthTabIntent.Builder().build().launch(authTab, app.session.webSignInUri(), "vhsfamily")
        } catch (_: Exception) {
            app.session.webSignInEnded(getString(R.string.could_not_open_sign_in))
        }
    }

    /** Deep link fallback for browsers without Auth Tab, and holiday notification taps. */
    private fun handle(intent: Intent?) {
        val data = intent?.data
        if (data?.scheme == "vhsfamily" && data.host == "auth") {
            lifecycleScope.launch { app.session.completeWebSignIn(data) }
            return
        }
        app.holidays.handleIntent(intent)
    }
}
