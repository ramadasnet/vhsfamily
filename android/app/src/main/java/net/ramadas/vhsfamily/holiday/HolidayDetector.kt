package net.ramadas.vhsfamily.holiday

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import net.ramadas.vhsfamily.VhsApplication

/** A trip: more than 50 km from home for over 48 hours. Times are epoch milliseconds. */
@Serializable
data class HolidayTrip(
    val id: String,
    val start: Long,
    val end: Long,
    val latitude: Double,
    val longitude: Double,
    val place: String,
    val assetIds: List<String> = emptyList(),
    val videoIds: List<String> = emptyList(),
    val actioned: Boolean = false,
    val notified: Boolean = false,
)

data class HolidayUiState(
    val homeName: String? = null,
    val locatingHome: Boolean = false,
    val error: String? = null,
    val pendingTrip: HolidayTrip? = null,
    val presentedTrip: HolidayTrip? = null,
)

/** Home city, trip detection and welcome-home reminders. Placeholder API; implemented in the holiday package. */
class HolidayDetector(private val app: VhsApplication) {
    private val mutable = MutableStateFlow(HolidayUiState())
    val state: StateFlow<HolidayUiState> = mutable.asStateFlow()

    fun signedIn() {}
    fun signOut() {}
    fun requestHome() {}
    suspend fun setReminders(on: Boolean) { app.settings.setHolidayReminders(on) }
    fun foreground() {}
    fun present(trip: HolidayTrip?) { mutable.value = mutable.value.copy(presentedTrip = trip) }
    fun markActioned(id: String) {}
    fun handleIntent(intent: android.content.Intent?) {}
}
