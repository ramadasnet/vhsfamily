import Observation
import CoreLocation
import MapKit
@preconcurrency import Photos
@preconcurrency import UserNotifications
@preconcurrency import BackgroundTasks

struct HolidayCoordinate: Codable, Sendable {
    var latitude: Double
    var longitude: Double
    var location: CLLocation { CLLocation(latitude: latitude, longitude: longitude) }
    func distance(from other: Self) -> Double { location.distance(from: other.location) }
}

struct HolidayTrip: Codable, Identifiable, Sendable {
    var id = UUID()
    var start: Date
    var end: Date
    var coordinate: HolidayCoordinate
    var place: String
    var assetIDs: [String] = []
    var videoIDs: [String] = []
    var actioned = false
    var notified = false
    var suggestedName: String { String(localized: "\(place) \(start.formatted(.dateTime.month(.wide).year()))", comment: "Suggested trip album: city followed by localized month and year") }
}

struct HolidayAsset: Sendable {
    let id: String
    let date: Date
    let coordinate: HolidayCoordinate?
    let video: Bool
}

private struct HolidayState: Codable {
    struct Home: Codable { var name: String; var coordinate: HolidayCoordinate }
    struct Away: Codable { var start: Date; var coordinate: HolidayCoordinate }
    var owner: String?
    var home: Home?
    var away: Away?
    var atHome = false
    var lastLocation: Date?
    var lastScan: Date?
    var trips: [HolidayTrip] = []
}

@MainActor @Observable
final class HolidayDetector: NSObject, @preconcurrency CLLocationManagerDelegate, UNUserNotificationCenterDelegate {
    static let shared = HolidayDetector()
    static let refreshID = "net.ramadas.vhsfamily.refresh"
    var presentedTrip: HolidayTrip?
    var error: String?
    var locatingHome = false
    private var state = HolidayState()
    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private let notifications = UNUserNotificationCenter.current()
    @ObservationIgnored private var scanTask: Task<Void, Never>?
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var homeRequested = false
    @ObservationIgnored private var registered = false
    @ObservationIgnored private var scanning = false
    private let file = URL.applicationSupportDirectory.appendingPathComponent("Holidays/state.json")
    var homeName: String? { state.home?.name }
    var enabled: Bool { state.owner != nil && UserDefaults.standard.bool(forKey: "holidayReminders") }
    var pendingTrip: HolidayTrip? { enabled ? state.trips.last(where: { !$0.actioned }) : nil }
    private var clockOffset: TimeInterval {
        #if DEBUG
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "-holidayTimeOffset"), args.indices.contains(i + 1) else { return 0 }
        return Double(args[i + 1]) ?? 0
        #else
        return 0
        #endif
    }
    private var now: Date { Date().addingTimeInterval(clockOffset) }

    private override init() {
        super.init()
        do {
            if FileManager.default.fileExists(atPath: file.path) {
                state = try JSONDecoder().decode(HolidayState.self, from: Data(contentsOf: file))
            }
        } catch { self.error = error.localizedDescription }
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
        notifications.delegate = self
    }

    func registerBackgroundTasks() {
        guard !registered else { return }
        registered = true
        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.refreshID, using: .main) { task in
            MainActor.assumeIsolated {
                let work = Task { @MainActor in
                    self.scheduleRefresh()
                    await self.scan()
                    task.setTaskCompleted(success: !Task.isCancelled)
                }
                task.expirationHandler = { work.cancel() }
            }
        }
        if TokenStore.read() != nil { updateMonitoring() }
    }

    func signedIn() {
        guard let user = Session.shared.user else { return }
        let owner = "\(Session.shared.api.baseURL.absoluteString)|\(user.id)"
        if let previous = state.owner, previous != owner { signOut() }
        state.owner = owner
        save()
        updateMonitoring()
    }

    func signOut() {
        stop()
        state = HolidayState()
        presentedTrip = nil
        homeRequested = false
        locatingHome = false
        error = nil
        UserDefaults.standard.set(false, forKey: "holidayReminders")
        save()
    }

    func setReminders(_ on: Bool) async {
        UserDefaults.standard.set(on, forKey: "holidayReminders")
        error = nil
        if !on {
            stop()
            state.away = nil
            state.lastLocation = nil
            state.atHome = false
            save()
            return
        }
        guard state.owner != nil else { return }
        let token = generation
        do { _ = try await notifications.requestAuthorization(options: [.alert, .sound, .badge]) }
        catch { self.error = error.localizedDescription }
        guard enabled, generation == token else { return }
        if manager.authorizationStatus == .notDetermined || manager.authorizationStatus == .authorizedWhenInUse {
            manager.requestAlwaysAuthorization()
        }
        updateMonitoring()
        await scan(requestAccess: true)
    }

    func requestHome() {
        guard state.owner != nil, !locatingHome else { return }
        error = nil
        locatingHome = true
        homeRequested = true
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedAlways, .authorizedWhenInUse: manager.requestLocation()
        default:
            homeRequested = false
            Task { await inferHome(requestAccess: true); locatingHome = false }
        }
    }

    func foreground() {
        guard state.owner != nil else { return }
        updateMonitoring()
        if state.home == nil && (manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted) {
            Task { await inferHome(requestAccess: false) }
        }
        if enabled && (manager.authorizationStatus == .authorizedAlways || manager.authorizationStatus == .authorizedWhenInUse) {
            manager.requestLocation()
        }
        guard enabled, scanTask == nil else { return }
        scanTask = Task { await scan(); scanTask = nil }
    }

    private func updateMonitoring() {
        guard enabled else { manager.stopMonitoringVisits(); manager.stopMonitoringSignificantLocationChanges(); return }
        if manager.authorizationStatus == .authorizedAlways {
            manager.startMonitoringVisits()
            if CLLocationManager.significantLocationChangeMonitoringAvailable() { manager.startMonitoringSignificantLocationChanges() }
        } else {
            manager.stopMonitoringVisits()
            manager.stopMonitoringSignificantLocationChanges()
        }
        scheduleRefresh()
    }

    private func stop() {
        generation = UUID()
        scanTask?.cancel()
        scanTask = nil
        manager.stopMonitoringVisits()
        manager.stopMonitoringSignificantLocationChanges()
        manager.stopUpdatingLocation()
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.refreshID)
        let ids = state.trips.map { "holiday.\($0.id.uuidString)" }
        notifications.removePendingNotificationRequests(withIdentifiers: ids)
        notifications.removeDeliveredNotifications(withIdentifiers: ids)
    }

    private func scheduleRefresh() {
        guard enabled else { return }
        let request = BGAppRefreshTaskRequest(identifier: Self.refreshID)
        request.earliestBeginDate = Date().addingTimeInterval(6 * 3600)
        do { try BGTaskScheduler.shared.submit(request) }
        catch { /* Foreground scans remain available if background refresh is disabled. */ }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        updateMonitoring()
        if homeRequested {
            switch manager.authorizationStatus {
            case .authorizedAlways, .authorizedWhenInUse: manager.requestLocation()
            case .denied, .restricted:
                homeRequested = false
                Task { await inferHome(requestAccess: true); locatingHome = false }
            default: break
            }
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last, location.horizontalAccuracy >= 0, location.horizontalAccuracy < 10_000,
              abs(location.timestamp.timeIntervalSinceNow) < 300 else { return }
        let coordinate = HolidayCoordinate(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude)
        if homeRequested {
            homeRequested = false
            let token = generation
            Task {
                let name = await Self.place(coordinate, country: true)
                guard generation == token, state.owner != nil else { return }
                state.home = .init(name: name, coordinate: coordinate)
                state.away = nil
                state.atHome = true
                state.lastLocation = now
                locatingHome = false
                save()
                foreground()
            }
        } else { record(coordinate, at: location.timestamp.addingTimeInterval(clockOffset)) }
    }

    func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        let date = visit.departureDate == .distantFuture ? visit.arrivalDate : visit.departureDate
        guard date != .distantPast else { return }
        let timestamp = date.addingTimeInterval(clockOffset)
        record(.init(latitude: visit.coordinate.latitude, longitude: visit.coordinate.longitude), at: timestamp)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if homeRequested {
            homeRequested = false
            self.error = error.localizedDescription
            Task { await inferHome(requestAccess: false); locatingHome = false }
        }
    }

    private func record(_ coordinate: HolidayCoordinate, at date: Date) {
        guard enabled, let home = state.home, date >= (state.lastLocation ?? .distantPast) else { return }
        state.lastLocation = date
        state.atHome = coordinate.distance(from: home.coordinate) <= 50_000
        if !state.atHome {
            if state.away == nil { state.away = .init(start: date, coordinate: coordinate) }
        } else if let away = state.away {
            state.away = nil
            if date.timeIntervalSince(away.start) > 48 * 3600 {
                merge(HolidayTrip(start: away.start, end: date, coordinate: away.coordinate, place: String(localized: "Your holiday")))
            }
        }
        save()
        foregroundScan()
    }

    private func foregroundScan() {
        guard scanTask == nil else { return }
        scanTask = Task { await scan(); scanTask = nil }
    }

    nonisolated static func assets(since: Date, modifiedSince: Date? = nil) -> [HolidayAsset] {
        let options = PHFetchOptions()
        if let modifiedSince {
            options.predicate = NSPredicate(format: "creationDate >= %@ OR modificationDate > %@", since as NSDate, modifiedSince as NSDate)
        } else { options.predicate = NSPredicate(format: "creationDate >= %@", since as NSDate) }
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        let fetched = PHAsset.fetchAssets(with: options)
        var result: [HolidayAsset] = []
        fetched.enumerateObjects { asset, _, _ in
            guard let date = asset.creationDate, asset.mediaType == .image || asset.mediaType == .video else { return }
            result.append(HolidayAsset(id: asset.localIdentifier, date: date, coordinate: asset.location.map { .init(latitude: $0.coordinate.latitude, longitude: $0.coordinate.longitude) }, video: asset.mediaType == .video))
        }
        return result
    }

    nonisolated static func homeCluster(_ assets: [HolidayAsset]) -> HolidayCoordinate? {
        var clusters: [(HolidayCoordinate, Int)] = []
        for point in assets.compactMap(\.coordinate) {
            if let i = clusters.firstIndex(where: { $0.0.distance(from: point) < 25_000 }) {
                let count = Double(clusters[i].1)
                clusters[i].0 = .init(latitude: (clusters[i].0.latitude * count + point.latitude) / (count + 1), longitude: (clusters[i].0.longitude * count + point.longitude) / (count + 1))
                clusters[i].1 += 1
            } else { clusters.append((point, 1)) }
        }
        return clusters.max(by: { $0.1 < $1.1 })?.0
    }

    private func inferHome(requestAccess: Bool) async {
        let token = generation
        var authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if authorization == .notDetermined && requestAccess { authorization = await PHPhotoLibrary.requestAuthorization(for: .readWrite) }
        guard authorization == .authorized || authorization == .limited else { return }
        let since = Date().addingTimeInterval(-90 * 86400)
        let assets = await Task.detached { Self.assets(since: since) }.value
        guard let coordinate = Self.homeCluster(assets) else {
            error = String(localized: "No recent location-tagged photos yet. You can set home later.")
            return
        }
        let name = await Self.place(coordinate, country: true)
        guard token == generation, state.owner != nil else { return }
        state.home = .init(name: name, coordinate: coordinate)
        state.away = nil
        save()
    }

    nonisolated static func photoTrips(_ assets: [HolidayAsset], home: HolidayCoordinate, returnedAt: Date?) -> [HolidayTrip] {
        var result: [HolidayTrip] = []
        var away: [HolidayAsset] = []
        func close() {
            if let first = away.first, let last = away.last, last.date.timeIntervalSince(first.date) > 48 * 3600, let coordinate = first.coordinate {
                result.append(HolidayTrip(start: first.date, end: last.date, coordinate: coordinate, place: String(localized: "Your holiday")))
            }
            away.removeAll()
        }
        for asset in assets.sorted(by: { $0.date < $1.date }) {
            guard let point = asset.coordinate else { continue }
            if point.distance(from: home) > 50_000 { away.append(asset) }
            else { close() }
        }
        if let returnedAt, let last = away.last, returnedAt >= last.date { close() }
        return result
    }

    func scan(requestAccess: Bool = false) async {
        guard enabled, !scanning else { return }
        scanning = true
        defer { scanning = false }
        let token = generation
        var authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if authorization == .notDetermined && requestAccess { authorization = await PHPhotoLibrary.requestAuthorization(for: .readWrite) }
        guard enabled, token == generation, !Task.isCancelled else { return }
        guard authorization == .authorized || authorization == .limited else { return }
        if state.home == nil { await inferHome(requestAccess: false) }
        guard let home = state.home, token == generation else { return }
        // Revisit recent metadata for late imports with backdated EXIF creation dates.
        let since = min(state.lastScan ?? Date(), Date().addingTimeInterval(-90 * 86400), state.away?.start ?? Date(), state.trips.map(\.start).min() ?? Date())
        let modified = state.lastScan
        let assets = await Task.detached { Self.assets(since: since, modifiedSince: modified) }.value
        guard enabled, token == generation, !Task.isCancelled else { return }
        for trip in Self.photoTrips(assets, home: home.coordinate, returnedAt: state.atHome ? state.lastLocation : nil) { merge(trip) }
        for i in state.trips.indices {
            let trip = state.trips[i]
            let included = assets.filter { $0.date >= trip.start && $0.date <= trip.end }
            state.trips[i].assetIDs = included.map(\.id)
            state.trips[i].videoIDs = included.filter(\.video).map(\.id)
            if let coordinate = Self.homeCluster(included) { state.trips[i].coordinate = coordinate }
        }
        state.lastScan = Date()
        save()
        for trip in state.trips where !trip.actioned && !trip.notified {
            guard enabled, token == generation, !Task.isCancelled else { return }
            let name = await Self.place(trip.coordinate, country: false)
            guard enabled, token == generation, !Task.isCancelled, let i = state.trips.firstIndex(where: { $0.id == trip.id }), !state.trips[i].actioned else { continue }
            state.trips[i].place = name
            save()
            guard !state.trips[i].assetIDs.isEmpty else { continue }
            let current = state.trips[i]
            let settings = await notifications.notificationSettings()
            guard enabled, token == generation, !Task.isCancelled, state.trips.first(where: { $0.id == trip.id })?.actioned == false else { return }
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { continue }
            let content = UNMutableNotificationContent()
            content.title = String(localized: "Welcome home.")
            let photos = String(localized: "\(current.assetIDs.count - current.videoIDs.count) photos")
            let videos = String(localized: "\(current.videoIDs.count) videos")
            content.body = String(localized: "Welcome back from \(name) — \(photos) and \(videos) are ready to share")
            content.sound = .default
            content.userInfo = ["tripID": trip.id.uuidString]
            let id = "holiday.\(trip.id.uuidString)"
            do {
                try await notifications.add(UNNotificationRequest(identifier: id, content: content, trigger: UNTimeIntervalNotificationTrigger(timeInterval: 3, repeats: false)))
                guard enabled, token == generation, !Task.isCancelled, state.trips.first(where: { $0.id == trip.id })?.actioned == false else {
                    notifications.removePendingNotificationRequests(withIdentifiers: [id])
                    notifications.removeDeliveredNotifications(withIdentifiers: [id])
                    return
                }
                if let j = state.trips.firstIndex(where: { $0.id == trip.id }) { state.trips[j].notified = true; save() }
            } catch { self.error = error.localizedDescription }
        }
    }

    private func merge(_ trip: HolidayTrip) {
        if let i = state.trips.firstIndex(where: { $0.start <= trip.end.addingTimeInterval(6 * 3600) && $0.end >= trip.start.addingTimeInterval(-6 * 3600) }) {
            state.trips[i].start = min(state.trips[i].start, trip.start)
            state.trips[i].end = max(state.trips[i].end, trip.end)
        } else { state.trips.append(trip) }
    }

    func markActioned(_ id: UUID) {
        guard let i = state.trips.firstIndex(where: { $0.id == id }) else { return }
        state.trips[i].actioned = true
        let notification = "holiday.\(id.uuidString)"
        notifications.removePendingNotificationRequests(withIdentifiers: [notification])
        notifications.removeDeliveredNotifications(withIdentifiers: [notification])
        save()
    }

    nonisolated static func place(_ coordinate: HolidayCoordinate, country: Bool) async -> String {
        guard let request = MKReverseGeocodingRequest(location: coordinate.location) else { return String(localized: "Your holiday") }
        request.preferredLocale = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
        guard let item = try? await request.mapItems.first else { return String(localized: "Your holiday") }
        let city = item.addressRepresentations?.cityName ?? item.address?.shortAddress
        if country { return [city, item.addressRepresentations?.regionName].compactMap { $0 }.joined(separator: ", ") }
        return city ?? String(localized: "Your holiday")
    }

    private func save() {
        do {
            let folder = file.deletingLastPathComponent()
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            var excluded = folder
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try excluded.setResourceValues(values)
            try JSONEncoder().encode(state).write(to: file, options: .atomic)
        } catch { self.error = error.localizedDescription }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void) {
        Task { @MainActor in completionHandler(Self.shared.enabled ? [.banner, .sound, .list] : []) }
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let value = response.notification.request.content.userInfo["tripID"] as? String
        Task { @MainActor in
            if Self.shared.enabled, let value, let id = UUID(uuidString: value),
               let trip = Self.shared.state.trips.first(where: { $0.id == id && !$0.actioned }) {
                Self.shared.presentedTrip = trip
            }
            completionHandler()
        }
    }
}
