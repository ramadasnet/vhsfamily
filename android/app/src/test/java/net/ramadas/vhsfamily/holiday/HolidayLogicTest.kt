package net.ramadas.vhsfamily.holiday

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Locale
import java.util.TimeZone

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class HolidayLogicTest {
    private val hour = 3_600_000L
    private val day = 24 * hour
    private val berlin = HolidayCoordinate(52.52, 13.405)
    private val potsdam = HolidayCoordinate(52.39, 13.065)
    private val lisbon = HolidayCoordinate(38.72, -9.14)
    private val porto = HolidayCoordinate(41.15, -8.61)

    private fun asset(at: Long, where: HolidayCoordinate?, video: Boolean = false) = HolidayAsset("content://media/$at", at, where, video)

    private fun trip(start: Long, end: Long) = HolidayTrip(start = start, end = end, latitude = lisbon.latitude, longitude = lisbon.longitude, place = "Lisbon")

    @Test
    fun homeClusterPicksTheMostFrequentPlace() {
        val assets = listOf(asset(0, lisbon), asset(1, berlin), asset(2, potsdam), asset(3, berlin), asset(4, null))
        val home = homeCluster(assets)!!
        assertTrue(home.distanceTo(berlin) < 1_000)
        assertNull(homeCluster(listOf(asset(0, null))))
    }

    @Test
    fun homeClusterSeparatesPlacesFurtherThan25Km() {
        val home = homeCluster(listOf(asset(0, berlin), asset(1, potsdam), asset(2, potsdam)))!!
        assertTrue(home.distanceTo(potsdam) < 1_000)
    }

    @Test
    fun photoTripsCloseWhenBackHome() {
        val assets = listOf(asset(0, berlin), asset(day, lisbon), asset(2 * day, porto), asset(4 * day, lisbon), asset(5 * day, berlin))
        val trips = photoTrips(assets, berlin, returnedAt = null, place = "Your holiday")
        assertEquals(1, trips.size)
        assertEquals(day, trips[0].start)
        assertEquals(4 * day, trips[0].end)
        assertEquals(lisbon, trips[0].coordinate)
    }

    @Test
    fun photoTripsIgnoreShortRunsAndUnlocatedAssets() {
        val assets = listOf(asset(0, lisbon), asset(47 * hour, lisbon), asset(48 * hour, null), asset(49 * hour, berlin))
        assertTrue(photoTrips(assets, berlin, returnedAt = null, place = "x").isEmpty())
    }

    @Test
    fun trailingRunOnlyClosesOnceHomeAfterItsLastAsset() {
        val assets = listOf(asset(day, lisbon), asset(4 * day, lisbon))
        assertTrue(photoTrips(assets, berlin, returnedAt = null, place = "x").isEmpty())
        assertTrue(photoTrips(assets, berlin, returnedAt = 3 * day, place = "x").isEmpty())
        assertEquals(1, photoTrips(assets, berlin, returnedAt = 4 * day, place = "x").size)
    }

    @Test
    fun mergeExtendsTripsWithinSixHours() {
        val first = trip(0, 3 * day)
        val merged = merge(listOf(first), trip(3 * day + 6 * hour, 5 * day))
        assertEquals(1, merged.size)
        assertEquals(first.id, merged[0].id)
        assertEquals(0L, merged[0].start)
        assertEquals(5 * day, merged[0].end)
        assertEquals(2, merge(listOf(first), trip(3 * day + 7 * hour, 5 * day)).size)
    }

    @Test
    fun recordingStartsAwayAndRecordsTripAfter48Hours() {
        val home = HolidayState(home = HolidayState.Home("Berlin, Berlin", berlin), atHome = true, lastLocation = 0)
        val away = home.recording(lisbon, day, "Your holiday")!!
        assertEquals(HolidayState.Away(day, lisbon), away.away)
        assertEquals(false, away.atHome)
        val stillAway = away.recording(porto, 2 * day, "Your holiday")!!
        assertEquals(day, stillAway.away?.start)
        val back = stillAway.recording(potsdam, 4 * day, "Your holiday")!!
        assertNull(back.away)
        assertTrue(back.atHome)
        assertEquals(1, back.trips.size)
        assertEquals(day, back.trips[0].start)
        assertEquals(4 * day, back.trips[0].end)
    }

    @Test
    fun recordingIgnoresShortTripsStaleFixesAndMissingHome() {
        val home = HolidayState(home = HolidayState.Home("Berlin", berlin), lastLocation = 0)
        val short = home.recording(lisbon, day, "x")!!.recording(berlin, 3 * day - hour, "x")!!
        assertNull(short.away)
        assertTrue(short.trips.isEmpty())
        assertNull(short.recording(lisbon, day, "x"))
        assertNull(HolidayState().recording(lisbon, day, "x"))
    }

    @Test
    fun geofenceTransitionsOverrideTheDistance() {
        val home = HolidayState(home = HolidayState.Home("Berlin", berlin))
        assertEquals(day, home.recording(berlin, day, "x", atHome = false)!!.away?.start)
    }

    @Test
    fun suggestedNameUsesTheLocalizedMonthAndYear() {
        val zone = TimeZone.getDefault()
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"))
        try {
            val trip = HolidayTrip(start = 1_794_700_800_000, end = 1_794_700_800_000, latitude = 0.0, longitude = 0.0, place = "Lisbon")
            assertEquals("Lisbon November 2026", trip.suggestedName(Locale.US))
            assertEquals("Lisbon novembro de 2026", trip.suggestedName(Locale.forLanguageTag("pt-BR")))
        } finally {
            TimeZone.setDefault(zone)
        }
    }
}
