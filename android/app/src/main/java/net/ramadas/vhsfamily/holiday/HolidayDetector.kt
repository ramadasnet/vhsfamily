package net.ramadas.vhsfamily.holiday

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.icu.text.DateFormat
import android.location.Location
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.content.edit
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import com.google.android.gms.tasks.Task
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import net.ramadas.vhsfamily.BuildConfig
import net.ramadas.vhsfamily.MainActivity
import net.ramadas.vhsfamily.R
import net.ramadas.vhsfamily.VhsApplication
import java.io.File
import java.io.IOException
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

@Serializable
data class HolidayCoordinate(val latitude: Double, val longitude: Double) {
    /** Great-circle distance in metres. */
    fun distanceTo(other: HolidayCoordinate): Double {
        val dLat = Math.toRadians(other.latitude - latitude)
        val dLon = Math.toRadians(other.longitude - longitude)
        val a = sin(dLat / 2).pow(2) + cos(Math.toRadians(latitude)) * cos(Math.toRadians(other.latitude)) * sin(dLon / 2).pow(2)
        return 2 * 6_371_008.8 * asin(sqrt(a.coerceIn(0.0, 1.0)))
    }
}

/** A trip: more than 50 km from home for over 48 hours. Times are epoch milliseconds; asset ids are MediaStore content URIs. */
@Serializable
data class HolidayTrip(
    val id: String = UUID.randomUUID().toString(),
    val start: Long,
    val end: Long,
    val latitude: Double,
    val longitude: Double,
    val place: String,
    val assetIds: List<String> = emptyList(),
    val videoIds: List<String> = emptyList(),
    val actioned: Boolean = false,
    val notified: Boolean = false,
) {
    val coordinate: HolidayCoordinate get() = HolidayCoordinate(latitude, longitude)

    /** Suggested album: the place followed by the localized month and year ("Lisbon November 2026"). */
    val suggestedName: String get() = suggestedName(Locale.getDefault())

    fun suggestedName(locale: Locale): String = "$place ${DateFormat.getInstanceForSkeleton("MMMMy", locale).format(Date(start))}"
}

/** One photo or video from MediaStore; [date] is DATE_TAKEN in epoch milliseconds. */
data class HolidayAsset(val id: String, val date: Long, val coordinate: HolidayCoordinate?, val video: Boolean)

@Serializable
internal data class HolidayState(
    val owner: String? = null,
    val home: Home? = null,
    val away: Away? = null,
    val atHome: Boolean = false,
    val lastLocation: Long? = null,
    val lastScan: Long? = null,
    val trips: List<HolidayTrip> = emptyList(),
) {
    @Serializable
    data class Home(val name: String, val coordinate: HolidayCoordinate)

    @Serializable
    data class Away(val start: Long, val coordinate: HolidayCoordinate)
}

data class HolidayUiState(
    val homeName: String? = null,
    val locatingHome: Boolean = false,
    val error: String? = null,
    val pendingTrip: HolidayTrip? = null,
    val presentedTrip: HolidayTrip? = null,
)

/** Runtime permissions the detector is waiting for; [HolidayPermissionHost] shows the system dialog. */
data class HolidayPermissionRequest(val id: Long, val permissions: List<String>)

internal const val HOME_RADIUS = 50_000.0
internal const val TRIP_MINIMUM = 48 * 3_600_000L
private const val MERGE_SLACK = 6 * 3_600_000L
private const val DAY = 86_400_000L

/** Running mean of the most frequent 25 km cluster of the assets' locations. */
internal fun homeCluster(assets: List<HolidayAsset>): HolidayCoordinate? {
    val clusters = mutableListOf<Pair<HolidayCoordinate, Int>>()
    for (point in assets.mapNotNull { it.coordinate }) {
        val i = clusters.indexOfFirst { it.first.distanceTo(point) < 25_000 }
        if (i < 0) {
            clusters += point to 1
            continue
        }
        val (center, count) = clusters[i]
        clusters[i] = HolidayCoordinate(
            (center.latitude * count + point.latitude) / (count + 1),
            (center.longitude * count + point.longitude) / (count + 1),
        ) to count + 1
    }
    return clusters.maxByOrNull { it.second }?.first
}

/**
 * Runs of located assets more than 50 km from home spanning over 48 hours. A run closes at the next located asset back
 * home; the trailing run only closes once the user is known to be home ([returnedAt]) after its last asset.
 */
internal fun photoTrips(assets: List<HolidayAsset>, home: HolidayCoordinate, returnedAt: Long?, place: String): List<HolidayTrip> {
    val result = mutableListOf<HolidayTrip>()
    val away = mutableListOf<HolidayAsset>()
    fun close() {
        val first = away.firstOrNull()
        val last = away.lastOrNull()
        val coordinate = first?.coordinate
        if (first != null && last != null && coordinate != null && last.date - first.date > TRIP_MINIMUM) {
            result += HolidayTrip(start = first.date, end = last.date, latitude = coordinate.latitude, longitude = coordinate.longitude, place = place)
        }
        away.clear()
    }
    for (asset in assets.sortedBy { it.date }) {
        val point = asset.coordinate ?: continue
        if (point.distanceTo(home) > HOME_RADIUS) away += asset else close()
    }
    val last = away.lastOrNull()
    if (returnedAt != null && last != null && returnedAt >= last.date) close()
    return result
}

/** Extends the first trip within 6 hours of [trip], or appends it. */
internal fun merge(trips: List<HolidayTrip>, trip: HolidayTrip): List<HolidayTrip> {
    val i = trips.indexOfFirst { it.start <= trip.end + MERGE_SLACK && it.end >= trip.start - MERGE_SLACK }
    if (i < 0) return trips + trip
    return trips.toMutableList().apply { this[i] = this[i].copy(start = minOf(this[i].start, trip.start), end = maxOf(this[i].end, trip.end)) }
}

/**
 * State after a location fix, or null without a home or for a fix older than the last one. Leaving home starts "away";
 * coming back after more than 48 hours records a trip. [atHome] overrides the distance check for geofence transitions.
 */
internal fun HolidayState.recording(coordinate: HolidayCoordinate, at: Long, place: String, atHome: Boolean? = null): HolidayState? {
    val home = home ?: return null
    if (lastLocation != null && at < lastLocation) return null
    val inside = atHome ?: (coordinate.distanceTo(home.coordinate) <= HOME_RADIUS)
    val next = copy(lastLocation = at, atHome = inside)
    if (!inside) return if (away == null) next.copy(away = HolidayState.Away(at, coordinate)) else next
    val away = away ?: return next
    if (at - away.start <= TRIP_MINIMUM) return next.copy(away = null)
    val trip = HolidayTrip(start = away.start, end = at, latitude = away.coordinate.latitude, longitude = away.coordinate.longitude, place = place)
    return next.copy(away = null, trips = merge(trips, trip))
}

/**
 * Home city, trip detection and welcome-home reminders, ported from the iOS HolidayDetector. With background location
 * it watches a 50 km home geofence plus hourly low-power fixes; otherwise fixes taken in the foreground detect returns.
 * A 6-hourly WorkManager job scans photo locations. Main thread only.
 */
class HolidayDetector(private val app: VhsApplication) {
    private val mutable = MutableStateFlow(HolidayUiState())
    val state: StateFlow<HolidayUiState> = mutable.asStateFlow()
    private val requests = MutableStateFlow<HolidayPermissionRequest?>(null)
    val permissionRequest: StateFlow<HolidayPermissionRequest?> = requests.asStateFlow()

    private val file = File(app.noBackupFilesDir, "holidays/state.json")
    private val json = Json { ignoreUnknownKeys = true }
    private val prefs = app.getSharedPreferences("holidays", Context.MODE_PRIVATE)
    private val location by lazy { LocationServices.getFusedLocationProviderClient(app) }
    private val geofencing by lazy { LocationServices.getGeofencingClient(app) }
    private val work get() = WorkManager.getInstance(app)
    private val notifications get() = NotificationManagerCompat.from(app)
    private val asking = Mutex()
    private var answer: CompletableDeferred<Unit>? = null

    private var data = HolidayState()
    private var presentedTrip: HolidayTrip? = null
    private var error: String? = null
    private var locatingHome = false
    private var generation = 0L
    private var scanJob: Job? = null
    private var scanning = false

    private val enabled: Boolean get() = data.owner != null && app.settings.holidayReminders.value
    private val clockOffset: Long get() = if (BuildConfig.DEBUG) prefs.getLong(TIME_OFFSET, 0) * 1000 else 0
    private val now: Long get() = System.currentTimeMillis() + clockOffset
    private val yourHoliday: String get() = app.getString(R.string.your_holiday)

    init {
        try {
            if (file.exists()) data = json.decodeFromString(HolidayState.serializer(), file.readText())
        } catch (failure: Exception) {
            error = failure.message
        }
        publish()
    }

    fun signedIn() {
        val user = app.session.user ?: return
        val owner = "${app.api.baseUrl}|${user.id}"
        if (data.owner != null && data.owner != owner) signOut()
        data = data.copy(owner = owner)
        save()
        updateMonitoring()
    }

    fun signOut() {
        stop()
        data = HolidayState()
        presentedTrip = null
        locatingHome = false
        error = null
        app.settings.setHolidayReminders(false)
        save()
    }

    /** Turns reminders on (asking for notifications, location, then background location) or off. */
    suspend fun setReminders(on: Boolean) {
        app.settings.setHolidayReminders(on)
        error = null
        if (!on) {
            stop()
            data = data.copy(away = null, lastLocation = null, atHome = false)
            save()
            return
        }
        publish()
        if (data.owner == null) return
        val token = generation
        ask(listOf(Manifest.permission.POST_NOTIFICATIONS))
        if (!enabled || generation != token) return
        if (!locationGranted()) ask(LOCATION)
        if (!enabled || generation != token) return
        // Android only offers background location once foreground location is granted, as a separate request.
        if (locationGranted()) ask(listOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION))
        if (!enabled || generation != token) return
        updateMonitoring()
        scan(requestAccess = true)
    }

    /** Sets home from the current location, asking for location first; falls back to recent photo locations. */
    fun requestHome() {
        if (data.owner == null || locatingHome) return
        error = null
        locatingHome = true
        publish()
        val token = generation
        app.scope.launch {
            try {
                if (!locationGranted()) ask(LOCATION)
                if (generation != token) return@launch
                if (!locationGranted()) {
                    inferHome(requestAccess = true)
                    return@launch
                }
                val fix = try {
                    currentLocation()
                } catch (failure: Exception) {
                    error = failure.message
                    null
                }
                if (fix == null) {
                    inferHome(requestAccess = false)
                    return@launch
                }
                val coordinate = HolidayCoordinate(fix.latitude, fix.longitude)
                val name = HolidayMedia.place(app, coordinate, country = true) ?: yourHoliday
                if (generation != token || data.owner == null) return@launch
                data = data.copy(home = HolidayState.Home(name, coordinate), away = null, atHome = true, lastLocation = now)
                locatingHome = false
                save()
                foreground()
            } finally {
                if (generation == token && locatingHome) {
                    locatingHome = false
                    publish()
                }
            }
        }
    }

    /** App came to the foreground: re-register monitoring, take a fix and scan, never prompting. */
    fun foreground() {
        if (data.owner == null) return
        updateMonitoring()
        if (data.home == null && prefs.getBoolean(LOCATION_ASKED, false) && !locationGranted()) {
            app.scope.launch { inferHome(requestAccess = false) }
        }
        if (enabled && locationGranted()) {
            app.scope.launch { runCatching { currentLocation() }.getOrNull()?.let { record(it) } }
        }
        if (!enabled || scanJob != null) return
        scanJob = app.scope.launch {
            try {
                scan()
            } finally {
                scanJob = null
            }
        }
    }

    fun present(trip: HolidayTrip?) {
        presentedTrip = trip
        publish()
    }

    fun markActioned(id: String) {
        val i = data.trips.indexOfFirst { it.id == id }
        if (i < 0) return
        data = data.copy(trips = data.trips.toMutableList().apply { this[i] = this[i].copy(actioned = true) })
        notifications.cancel(notificationTag(id), 0)
        save()
    }

    /** Notification taps carry [EXTRA_TRIP]; debug builds also accept a holidayTimeOffset extra in seconds. */
    fun handleIntent(intent: Intent?) {
        intent ?: return
        if (BuildConfig.DEBUG) intent.getStringExtra(TIME_OFFSET)?.toLongOrNull()?.let { prefs.edit { putLong(TIME_OFFSET, it) } }
        val id = intent.getStringExtra(EXTRA_TRIP) ?: return
        intent.removeExtra(EXTRA_TRIP)
        val trip = data.trips.firstOrNull { it.id == id && !it.actioned }
        if (enabled && trip != null) present(trip)
    }

    /** Called by [HolidayPermissionHost] once the system dialog for request [id] has answered. */
    fun permissionsAnswered(id: Long) {
        if (requests.value?.id == id) answer?.complete(Unit)
    }

    /** Asks for the permissions not granted yet and waits for the answer shown by [HolidayPermissionHost]. */
    private suspend fun ask(permissions: List<String>) = asking.withLock {
        val missing = permissions.filterNot(::granted)
        if (missing.isEmpty()) return@withLock
        val deferred = CompletableDeferred<Unit>()
        answer = deferred
        requests.value = HolidayPermissionRequest(Random.nextLong(), missing)
        try {
            deferred.await()
        } finally {
            requests.value = null
            answer = null
            if (missing.any { it in LOCATION }) prefs.edit { putBoolean(LOCATION_ASKED, true) }
        }
    }

    private fun granted(permission: String) = ContextCompat.checkSelfPermission(app, permission) == PackageManager.PERMISSION_GRANTED

    private fun locationGranted() = LOCATION.any(::granted)

    private fun mediaGranted() = MEDIA_VISUAL.any(::granted)

    /** The geofence and low-power updates need background location, like iOS visits need Always access. */
    @SuppressLint("MissingPermission")
    internal fun updateMonitoring() {
        val updates = HolidayReceiver.pendingIntent(app, HolidayReceiver.ACTION_LOCATION)
        val fence = HolidayReceiver.pendingIntent(app, HolidayReceiver.ACTION_GEOFENCE)
        if (!enabled) {
            location.removeLocationUpdates(updates)
            geofencing.removeGeofences(fence)
            work.cancelUniqueWork(REFRESH_WORK)
            return
        }
        val home = data.home
        if (home != null && locationGranted() && granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION)) {
            location.requestLocationUpdates(LocationRequest.Builder(Priority.PRIORITY_LOW_POWER, TimeUnit.HOURS.toMillis(1)).build(), updates)
            if (granted(Manifest.permission.ACCESS_FINE_LOCATION)) {
                val geofence = Geofence.Builder()
                    .setRequestId(GEOFENCE)
                    .setCircularRegion(home.coordinate.latitude, home.coordinate.longitude, HOME_RADIUS.toFloat())
                    .setExpirationDuration(Geofence.NEVER_EXPIRE)
                    .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER or Geofence.GEOFENCE_TRANSITION_EXIT)
                    .build()
                geofencing.addGeofences(GeofencingRequest.Builder().setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_EXIT).addGeofence(geofence).build(), fence)
            }
        } else {
            location.removeLocationUpdates(updates)
            geofencing.removeGeofences(fence)
        }
        work.enqueueUniquePeriodicWork(REFRESH_WORK, ExistingPeriodicWorkPolicy.KEEP, PeriodicWorkRequestBuilder<HolidayWorker>(6, TimeUnit.HOURS).build())
    }

    private fun stop() {
        generation++
        scanJob?.cancel()
        scanJob = null
        location.removeLocationUpdates(HolidayReceiver.pendingIntent(app, HolidayReceiver.ACTION_LOCATION))
        geofencing.removeGeofences(HolidayReceiver.pendingIntent(app, HolidayReceiver.ACTION_GEOFENCE))
        work.cancelUniqueWork(REFRESH_WORK)
        work.cancelUniqueWork(SCAN_WORK)
        data.trips.forEach { notifications.cancel(notificationTag(it.id), 0) }
    }

    @SuppressLint("MissingPermission")
    private suspend fun currentLocation(): Location? {
        val cancellation = CancellationTokenSource()
        try {
            return withTimeoutOrNull(30_000) { location.getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, cancellation.token).await() }
                ?.takeIf { !it.hasAccuracy() || it.accuracy < 10_000 }
        } finally {
            cancellation.cancel()
        }
    }

    /** Records a fix from the foreground, low-power updates or a geofence transition ([atHome] from ENTER/EXIT), then scans. */
    internal fun record(fix: Location, atHome: Boolean? = null) {
        if (!enabled || (fix.hasAccuracy() && fix.accuracy >= 10_000)) return
        data = data.recording(HolidayCoordinate(fix.latitude, fix.longitude), fix.time + clockOffset, yourHoliday, atHome) ?: return
        save()
        work.enqueueUniqueWork(SCAN_WORK, ExistingWorkPolicy.KEEP, OneTimeWorkRequestBuilder<HolidayWorker>().build())
    }

    private suspend fun inferHome(requestAccess: Boolean) {
        val token = generation
        if (!mediaGranted() && requestAccess) ask(MEDIA)
        if (!mediaGranted()) return
        val since = System.currentTimeMillis() - 90 * DAY
        val assets = withContext(Dispatchers.IO) { HolidayMedia.assets(app, since) }
        val coordinate = homeCluster(assets)
        if (coordinate == null) {
            error = app.getString(R.string.holiday_no_recent_photos)
            publish()
            return
        }
        val name = HolidayMedia.place(app, coordinate, country = true) ?: yourHoliday
        if (token != generation || data.owner == null) return
        data = data.copy(home = HolidayState.Home(name, coordinate), away = null)
        save()
        updateMonitoring()
    }

    /** Finds trips in photo locations, refreshes every trip's media, and posts one welcome-home reminder per new trip. */
    suspend fun scan(requestAccess: Boolean = false) {
        if (!enabled || scanning) return
        scanning = true
        try {
            val token = generation
            if (!mediaGranted() && requestAccess) ask(MEDIA)
            if (!enabled || token != generation || !mediaGranted()) return
            if (data.home == null) inferHome(requestAccess = false)
            val home = data.home ?: return
            if (!enabled || token != generation) return
            // Revisit recently modified items too: late imports carry backdated capture dates.
            val current = System.currentTimeMillis()
            val since = listOfNotNull(data.lastScan, current - 90 * DAY, data.away?.start, data.trips.minOfOrNull { it.start }).min()
            val modified = data.lastScan
            val assets = withContext(Dispatchers.IO) { HolidayMedia.assets(app, since, modified) }
            if (!enabled || token != generation) return
            var trips = data.trips
            for (trip in photoTrips(assets, home.coordinate, if (data.atHome) data.lastLocation else null, yourHoliday)) trips = merge(trips, trip)
            trips = trips.map { trip ->
                val included = assets.filter { it.date in trip.start..trip.end }
                val center = homeCluster(included) ?: trip.coordinate
                trip.copy(
                    assetIds = included.map { it.id },
                    videoIds = included.filter { it.video }.map { it.id },
                    latitude = center.latitude,
                    longitude = center.longitude,
                )
            }
            data = data.copy(trips = trips, lastScan = current)
            save()
            for (trip in data.trips.filter { !it.actioned && !it.notified }) {
                if (!enabled || token != generation) return
                val name = HolidayMedia.place(app, trip.coordinate, country = false) ?: yourHoliday
                if (!enabled || token != generation) return
                val named = data.trips.firstOrNull { it.id == trip.id }?.takeUnless { it.actioned }?.copy(place = name) ?: continue
                replace(named)
                if (named.assetIds.isNotEmpty() && notify(named)) replace(named.copy(notified = true))
            }
        } finally {
            scanning = false
        }
    }

    private fun replace(trip: HolidayTrip) {
        data = data.copy(trips = data.trips.map { if (it.id == trip.id) trip else it })
        save()
    }

    @SuppressLint("MissingPermission")
    private fun notify(trip: HolidayTrip): Boolean {
        if (!granted(Manifest.permission.POST_NOTIFICATIONS) || !notifications.areNotificationsEnabled()) return false
        app.getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel(CHANNEL, app.getString(R.string.holiday_reminders), NotificationManager.IMPORTANCE_DEFAULT))
        val videos = trip.videoIds.size
        val photos = trip.assetIds.size - videos
        val body = app.getString(
            R.string.holiday_welcome_body,
            trip.place,
            app.resources.getQuantityString(R.plurals.holiday_photos, photos, photos),
            app.resources.getQuantityString(R.plurals.holiday_videos, videos, videos),
        )
        val tap = Intent(app, MainActivity::class.java).putExtra(EXTRA_TRIP, trip.id).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val notification = NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(app.getString(R.string.holiday_welcome_home))
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(PendingIntent.getActivity(app, trip.id.hashCode(), tap, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
            .build()
        notifications.notify(notificationTag(trip.id), 0, notification)
        return true
    }

    private fun save() {
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.parentFile, "state.json.tmp")
            temp.writeText(json.encodeToString(HolidayState.serializer(), data))
            if (!temp.renameTo(file)) throw IOException("Could not save ${file.name}")
        } catch (failure: Exception) {
            error = failure.message
        }
        publish()
    }

    private fun publish() {
        mutable.value = HolidayUiState(
            homeName = data.home?.name,
            locatingHome = locatingHome,
            error = error,
            pendingTrip = if (enabled) data.trips.lastOrNull { !it.actioned } else null,
            presentedTrip = presentedTrip,
        )
    }

    private fun notificationTag(id: String) = "holiday.$id"

    companion object {
        const val EXTRA_TRIP = "tripId"
        private const val TIME_OFFSET = "holidayTimeOffset"
        private const val LOCATION_ASKED = "locationAsked"
        private const val CHANNEL = "holiday"
        private const val GEOFENCE = "home"
        private const val REFRESH_WORK = "holiday-refresh"
        private const val SCAN_WORK = "holiday-scan"
        private val LOCATION = listOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION)
        private val MEDIA_VISUAL = buildList {
            add(Manifest.permission.READ_MEDIA_IMAGES)
            add(Manifest.permission.READ_MEDIA_VIDEO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) add(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        }
        private val MEDIA = MEDIA_VISUAL + Manifest.permission.ACCESS_MEDIA_LOCATION
    }
}

private suspend fun <T> Task<T>.await(): T = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        if (task.isSuccessful) continuation.resume(task.result) else continuation.resumeWithException(task.exception ?: IllegalStateException("Location task failed"))
    }
}
