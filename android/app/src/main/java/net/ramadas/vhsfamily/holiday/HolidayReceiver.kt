package net.ramadas.vhsfamily.holiday

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent
import com.google.android.gms.location.LocationResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import net.ramadas.vhsfamily.VhsApplication

/** Receives low-power location updates and home geofence transitions, and re-registers them after a reboot or update. */
class HolidayReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val holidays = (context.applicationContext as VhsApplication).holidays
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> holidays.updateMonitoring()
            ACTION_LOCATION -> LocationResult.extractResult(intent)?.lastLocation?.let { holidays.record(it) }
            ACTION_GEOFENCE -> {
                val event = GeofencingEvent.fromIntent(intent)?.takeUnless { it.hasError() } ?: return
                val fix = event.triggeringLocation ?: return
                when (event.geofenceTransition) {
                    Geofence.GEOFENCE_TRANSITION_ENTER -> holidays.record(fix, atHome = true)
                    Geofence.GEOFENCE_TRANSITION_EXIT -> holidays.record(fix, atHome = false)
                }
            }
        }
    }

    companion object {
        const val ACTION_LOCATION = "net.ramadas.vhsfamily.holiday.LOCATION"
        const val ACTION_GEOFENCE = "net.ramadas.vhsfamily.holiday.GEOFENCE"

        /** Mutable because Play services fills in the location or geofence extras. */
        fun pendingIntent(context: Context, action: String): PendingIntent = PendingIntent.getBroadcast(
            context, action.hashCode(), Intent(context, HolidayReceiver::class.java).setAction(action),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE,
        )
    }
}

/** Periodic (6 h, like the iOS app refresh task) and on-demand photo scan. */
class HolidayWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        withContext(Dispatchers.Main) { (applicationContext as VhsApplication).holidays.scan() }
        return Result.success()
    }
}
