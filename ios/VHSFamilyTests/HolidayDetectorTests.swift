import Foundation
import Testing
@testable import VHSFamily

struct HolidayDetectorTests {
    private let home = HolidayCoordinate(latitude: 52.52, longitude: 13.405)
    private let beach = HolidayCoordinate(latitude: 38.72, longitude: -9.14)
    private let start = Date(timeIntervalSince1970: 1_780_000_000)

    private func asset(_ hours: Double, _ coordinate: HolidayCoordinate?) -> HolidayAsset {
        HolidayAsset(id: "\(hours)", date: start.addingTimeInterval(hours * 3600), coordinate: coordinate, video: false)
    }

    @Test func homeIsWhereMostPhotosWereTaken() throws {
        let nearHome = HolidayCoordinate(latitude: 52.53, longitude: 13.41)
        let found = try #require(HolidayDetector.homeCluster([asset(0, beach), asset(1, home), asset(2, nil), asset(3, nearHome), asset(4, home)]))
        #expect(found.distance(from: home) < 5_000)
        #expect(HolidayDetector.homeCluster([asset(0, nil)]) == nil)
    }

    @Test func aTripRunsFromTheFirstToTheLastPhotoAway() throws {
        // Photos from the library may come in any order.
        let trips = HolidayDetector.photoTrips([asset(120, home), asset(72, beach), asset(0, home), asset(10, beach), asset(40, nil)], home: home, returnedAt: nil)
        let trip = try #require(trips.first)
        #expect(trips.count == 1)
        #expect(trip.start == start.addingTimeInterval(10 * 3600))
        #expect(trip.end == start.addingTimeInterval(72 * 3600))
        #expect(trip.coordinate.distance(from: beach) < 1)
    }

    @Test func aWeekendAwayIsNotAHoliday() {
        #expect(HolidayDetector.photoTrips([asset(0, beach), asset(48, beach), asset(50, home)], home: home, returnedAt: nil).isEmpty)
    }

    @Test func aTripEndsOnlyAfterTheReturn() {
        let away = [asset(0, beach), asset(72, beach)]
        #expect(HolidayDetector.photoTrips(away, home: home, returnedAt: nil).isEmpty)
        #expect(HolidayDetector.photoTrips(away, home: home, returnedAt: start.addingTimeInterval(71 * 3600)).isEmpty)
        #expect(HolidayDetector.photoTrips(away, home: home, returnedAt: start.addingTimeInterval(80 * 3600)).count == 1)
    }
}
