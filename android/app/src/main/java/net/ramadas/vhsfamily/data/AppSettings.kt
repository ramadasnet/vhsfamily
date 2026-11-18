package net.ramadas.vhsfamily.data

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import net.ramadas.vhsfamily.BuildConfig
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull

/** User preferences shared by the UI and background workers. */
class AppSettings(context: Context) {
    private val prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    private val cellular = MutableStateFlow(prefs.getBoolean(CELLULAR, false))
    private val reminders = MutableStateFlow(prefs.getBoolean(REMINDERS, false))

    /** Off means Wi-Fi only (unmetered networks). */
    val uploadOverCellular: StateFlow<Boolean> = cellular.asStateFlow()
    val holidayReminders: StateFlow<Boolean> = reminders.asStateFlow()

    fun setUploadOverCellular(value: Boolean) {
        prefs.edit { putBoolean(CELLULAR, value) }
        cellular.value = value
    }

    fun setHolidayReminders(value: Boolean) {
        prefs.edit { putBoolean(REMINDERS, value) }
        reminders.value = value
    }

    /** Debug builds may point at a development server; release builds always use the configured default. */
    val serverUrl: HttpUrl
        get() {
            if (BuildConfig.DEBUG) prefs.getString(SERVER, null)?.toHttpUrlOrNull()?.let { return it }
            return BuildConfig.DEFAULT_SERVER_URL.toHttpUrl()
        }

    fun setServerUrl(value: HttpUrl) {
        prefs.edit { putString(SERVER, value.toString().trimEnd('/')) }
    }

    private companion object {
        const val CELLULAR = "uploadOverCellular"
        const val REMINDERS = "holidayReminders"
        const val SERVER = "serverURL"
    }
}
