import BackgroundTasks
import Foundation
import Network
import Observation
import OSLog
import Photos
import CoreLocation
import UIKit

struct UploadedPart: Codable, Sendable {
    let partNumber: Int
    let etag: String
}

struct UploadJob: Codable, Identifiable, Sendable {
    enum Phase: String, Codable { case preparing, parts, complete, poster, abort, done, cancelled }
    let id: UUID
    let batch: UUID
    let userID: String
    let server: URL
    let assetID: String?
    var localFile: String?
    var requestedTitle: String?
    var albumId: String?
    var newAlbumName: String?
    var title = String(localized: "Preparing your media")
    var metadata: UploadMetadata?
    var videoId: String?
    var phase: Phase = .preparing
    var partSize: Int?
    var partCount = 0
    var parts: [UploadedPart] = []
    var error: String?
    var attempts = 0
    var retryAt: Date?
    var cancelRequested = false
    var videoComplete = false
    var progress: Double = 0
    var terminal: Bool { phase == .done || phase == .cancelled }
}

@MainActor @Observable
final class UploadQueue {
    static let shared = UploadQueue()
    private(set) var jobs: [UploadJob] = []
    private(set) var storageError: String?
    /// The saved queue could not be read, so writing a new one would lose its uploads.
    @ObservationIgnored private var unreadable = false
    private(set) var revision = 0
    private(set) var wifiAvailable = true
    private(set) var waitingIDs = Set<UUID>()
    @ObservationIgnored var eventHandlers: [String: () -> Void] = [:]
    @ObservationIgnored private var sessions: [URLSession] = []
    @ObservationIgnored private let delegate = UploadDelegate()
    @ObservationIgnored private var active: [UUID: URLSessionTask] = [:]
    @ObservationIgnored private var workers: [UUID: Task<Void, Never>] = [:]
    @ObservationIgnored private var continued: [UUID: BGContinuedProcessingTask] = [:]
    @ObservationIgnored private var registrations = Set<UUID>()
    @ObservationIgnored private let monitor = NWPathMonitor()
    @ObservationIgnored private var connected = false
    @ObservationIgnored private var recovering = true
    private let root: URL
    private var queueFile: URL { root.appendingPathComponent("queue.json") }

    private init() {
        root = URL.applicationSupportDirectory.appendingPathComponent("Uploads", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
            var directory = root
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try directory.setResourceValues(values)
            if FileManager.default.fileExists(atPath: queueFile.path) {
                jobs = try JSONDecoder().decode([UploadJob].self, from: Data(contentsOf: queueFile))
            }
        } catch {
            unreadable = true
            storageFailed(error)
        }
    }

    /// The reason goes to the log; the screens show what to do about it.
    private func storageFailed(_ error: any Error) {
        Logger(subsystem: "com.vhsfamily.app", category: "uploads").error("Upload queue storage failed: \(String(describing: error))")
        storageError = String(localized: "Could not save this to your uploads. Check that your device has free space, then try again.")
    }

    func connect() {
        guard !connected else { return }
        connected = true
        let operationQueue = OperationQueue()
        operationQueue.maxConcurrentOperationCount = 1
        for cellular in [false, true] {
            let config = URLSessionConfiguration.background(withIdentifier: "com.vhsfamily.app.transfer.\(cellular ? "any" : "wifi")")
            config.allowsCellularAccess = cellular
            config.allowsExpensiveNetworkAccess = cellular
            config.isDiscretionary = false
            config.waitsForConnectivity = true
            config.sessionSendsLaunchEvents = true
            config.timeoutIntervalForResource = 7 * 24 * 60 * 60
            sessions.append(URLSession(configuration: config, delegate: delegate, delegateQueue: operationQueue))
        }
        monitor.pathUpdateHandler = { path in
            let wifi = path.status == .satisfied && !path.isExpensive
            Task { @MainActor in self.wifiAvailable = wifi }
        }
        monitor.start(queue: DispatchQueue(label: "com.vhsfamily.app.network"))
    }

    func recover() async {
        connect()
        for session in sessions {
            for task in await session.allTasks {
                guard task.state != .completed else { continue }
                guard let description = task.taskDescription, let id = UUID(uuidString: description),
                      let job = jobs.first(where: { $0.id == id }), !job.terminal else { task.cancel(); continue }
                active[id] = task
            }
        }
        recovering = false
        for job in jobs where !job.terminal {
            if owns(job) { requestContinued(job); active[job.id]?.resume(); drive(job.id) }
            else { active[job.id]?.cancel() }
        }
    }

    func credentialsChanged() {
        for (id, task) in active {
            if let job = jobs.first(where: { $0.id == id }), !owns(job) { task.cancel() }
        }
        for (id, worker) in workers {
            if let job = jobs.first(where: { $0.id == id }), !owns(job) { worker.cancel() }
        }
        for job in jobs where !job.terminal && owns(job) { drive(job.id) }
    }

    /// Copies local inputs before returning so callers may delete their original files.
    func enqueue(assets: [PHAsset] = [], localFileURLs: [URL] = [], albumId: String? = nil, newAlbumName: String? = nil, title: String? = nil) throws {
        if unreadable, let storageError { throw APIError.server(storageError) }
        guard let user = Session.shared.user else { throw APIError.unauthorized }
        let name = newAlbumName?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard albumId != nil || (name?.isEmpty == false && name!.count <= 80) else {
            throw APIError.server(String(localized: "Choose an album for these films."))
        }
        let batch = UUID()
        var added: [UploadJob] = []
        do {
            for asset in assets where asset.mediaType == .video || asset.mediaType == .image {
                let job = UploadJob(id: UUID(), batch: batch, userID: user.id, server: Session.shared.api.baseURL, assetID: asset.localIdentifier, albumId: albumId, newAlbumName: name)
                try FileManager.default.createDirectory(at: folder(job.id), withIntermediateDirectories: true)
                added.append(job)
            }
            for url in localFileURLs {
                var job = UploadJob(id: UUID(), batch: batch, userID: user.id, server: Session.shared.api.baseURL, assetID: nil, albumId: albumId, newAlbumName: name)
                try FileManager.default.createDirectory(at: folder(job.id), withIntermediateDirectories: true)
                job.localFile = "original.\(url.pathExtension.isEmpty ? "mp4" : url.pathExtension)"
                job.requestedTitle = title.map { String($0.prefix(120)) }
                added.append(job)
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                try FileManager.default.copyItem(at: url, to: folder(job.id).appendingPathComponent(job.localFile!))
            }
            jobs.append(contentsOf: added)
            try persist()
        } catch {
            let ids = Set(added.map(\.id))
            jobs.removeAll { ids.contains($0.id) }
            for id in ids { cleanup(id) }
            throw error
        }
        for job in added { requestContinued(job); drive(job.id) }
    }

    func retry(_ id: UUID) {
        guard let index = index(id), owns(jobs[index]) else { return }
        jobs[index].error = nil
        jobs[index].attempts = 0
        jobs[index].retryAt = nil
        do { try persist(); requestContinued(jobs[index]); drive(id) }
        catch { storageFailed(error) }
    }

    func cancel(_ id: UUID) {
        guard let index = index(id), !jobs[index].terminal else { return }
        jobs[index].cancelRequested = true
        jobs[index].error = nil
        do { try persist() } catch { storageFailed(error); return }
        active[id]?.cancel()
        if workers[id] == nil { drive(id) }
    }

    /// Removes completed and cancelled jobs for the signed-in account.
    func clearFinished() {
        // Usually gone already, unless the app was killed right after the job finished.
        for job in jobs where job.terminal && owns(job) { cleanup(job.id) }
        jobs.removeAll { $0.terminal && owns($0) }
        do { try persist() } catch { storageFailed(error) }
    }

    func status(_ job: UploadJob) -> String {
        if job.phase == .done { return String(localized: "Done") }
        if job.phase == .cancelled { return String(localized: "Cancelled") }
        if job.error != nil { return String(localized: "Failed") }
        if job.cancelRequested { return String(localized: "Cancelling") }
        if waitingIDs.contains(job.id) || (!UserDefaults.standard.bool(forKey: "uploadOverCellular") && !wifiAvailable && active[job.id] == nil) {
            return String(localized: "Waiting for Wi-Fi")
        }
        return job.phase == .preparing ? String(localized: "Preparing") : String(localized: "Uploading")
    }

    func sent(_ description: String, bytes: Int64, total: Int64) {
        guard let id = UUID(uuidString: description), let index = index(id), !jobs[index].terminal else { return }
        waitingIDs.remove(id)
        let job = jobs[index]
        let fraction = total > 0 ? min(1, Double(bytes) / Double(total)) : 0
        if job.phase == .parts {
            jobs[index].progress = 0.12 + 0.8 * (Double(job.parts.count) + fraction) / Double(max(1, job.partCount))
        }
    }

    func waiting(_ description: String, cellular: Bool) {
        guard !cellular, let id = UUID(uuidString: description) else { return }
        waitingIDs.insert(id)
    }

    func finishEvents(_ identifier: String) {
        // Completion callbacks enqueue their main-actor work before this callback.
        eventHandlers.removeValue(forKey: identifier)?()
    }

    private func folder(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString, isDirectory: true) }
    private func index(_ id: UUID) -> Int? { jobs.firstIndex { $0.id == id } }
    private func position(_ id: UUID) throws -> Int {
        guard let index = index(id) else { throw CancellationError() }
        return index
    }
    private func owns(_ job: UploadJob) -> Bool { Session.shared.user?.id == job.userID && Session.shared.api.baseURL == job.server }
    private func persist() throws {
        try JSONEncoder().encode(jobs).write(to: queueFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        if !unreadable { storageError = nil }
    }
    private func cleanup(_ id: UUID) { try? FileManager.default.removeItem(at: folder(id)) }

    private func drive(_ id: UUID) {
        guard !recovering, storageError == nil, let i = index(id), !jobs[i].terminal, jobs[i].error == nil,
              owns(jobs[i]), workers[id] == nil, active[id] == nil else { return }
        let job = jobs[i]
        // One job creates the shared album. A failed job must not hold the gate, or its siblings stay in Preparing.
        if job.albumId == nil, !job.cancelRequested {
            let leader = jobs.first { $0.batch == job.batch && !$0.terminal && $0.error == nil }
            let creating = jobs.contains { $0.batch == job.batch && $0.id != id && !$0.terminal && workers[$0.id] != nil }
            if leader?.id != id || creating { return }
        }
        workers[id] = Task {
            do {
                if let date = job.retryAt, date > Date() { try await Task.sleep(for: .seconds(date.timeIntervalSinceNow)) }
                if jobs[index(id)!].cancelRequested { try finishCancellation(id) }
                else if job.phase == .preparing { try await prepare(id) }
                else { try schedule(id) }
            } catch {
                fail(id, error)
            }
            workers[id] = nil
            if let i = index(id), jobs[i].error != nil, jobs[i].albumId == nil {
                let batch = jobs[i].batch
                for sibling in jobs where sibling.batch == batch && sibling.id != id { drive(sibling.id) }
            }
            // Preparation persists its next phase before handing work to URLSession.
            if let i = index(id), jobs[i].phase != .preparing || jobs[i].cancelRequested { drive(id) }
        }
    }

    private func prepare(_ id: UUID) async throws {
        // Clearing finished uploads shifts the rows, so the index is looked up again after every wait.
        guard var i = index(id) else { return }
        let directory = folder(id)
        var file: URL
        var date: Date?
        var location: CLLocation?
        if let assetID = jobs[i].assetID, let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetID], options: nil).firstObject {
            date = asset.creationDate
            location = asset.location
        }
        if let filename = jobs[i].localFile, FileManager.default.fileExists(atPath: directory.appendingPathComponent(filename).path) {
            file = directory.appendingPathComponent(filename)
        } else if let assetID = jobs[i].assetID {
            let exported = try await UploadPreparation.export(assetID: assetID, folder: directory)
            i = try position(id)
            file = exported.0; date = exported.1; location = exported.2
            jobs[i].localFile = file.lastPathComponent
            try persist()
        } else { throw APIError.server(String(localized: "The original video file is missing.")) }
        if jobs[i].cancelRequested { try finishCancellation(id); return }
        try Task.checkCancellation()
        if jobs[i].metadata == nil {
            let metadata = try await UploadPreparation.metadata(file: file, date: date, location: location, folder: directory)
            i = try position(id)
            jobs[i].metadata = metadata
            if let title = jobs[i].requestedTitle, !title.isEmpty { jobs[i].metadata?.title = title }
            jobs[i].title = jobs[i].metadata!.title
            jobs[i].progress = 0.06
            try persist()
            continued[id]?.progress.completedUnitCount = 40
        }
        if jobs[i].cancelRequested { try finishCancellation(id); return }
        try Task.checkCancellation()
        guard owns(jobs[i]) else { throw APIError.unauthorized }
        if jobs[i].videoId == nil {
            struct NewAlbum: Encodable { let name: String }
            struct Body: Encodable {
                let filename, mimeType: String
                let sizeBytes: Int64
                let title: String
                let durationSec: Double?
                let width, height: Int?
                let recordedAt: Double?
                let source = "apple_photos"
                let albumId: String?
                let newAlbum: NewAlbum?
            }
            struct Response: Decodable { let videoId, albumId: String; let partSize: Int }
            let metadata = jobs[i].metadata!
            let body = Body(
                filename: metadata.filename,
                mimeType: metadata.mimeType,
                sizeBytes: metadata.sizeBytes,
                title: metadata.title,
                durationSec: metadata.durationSec,
                width: metadata.width > 0 ? metadata.width : nil,
                height: metadata.height > 0 ? metadata.height : nil,
                recordedAt: metadata.recordedAt,
                albumId: jobs[i].albumId,
                newAlbum: jobs[i].albumId == nil ? jobs[i].newAlbumName.map { NewAlbum(name: $0) } : nil
            )
            let response: Response = try await Session.shared.api.request("/api/upload/init", method: "POST", body: JSONEncoder().encode(body))
            i = try position(id)
            jobs[i].videoId = response.videoId
            jobs[i].partSize = response.partSize
            let batch = jobs[i].batch
            for n in jobs.indices where jobs[n].batch == batch { jobs[n].albumId = response.albumId }
            try persist()
            continued[id]?.progress.completedUnitCount = 70
            for sibling in jobs where sibling.batch == batch && sibling.id != id { drive(sibling.id) }
        }
        if jobs[i].cancelRequested { try finishCancellation(id); return }
        let partSize = jobs[i].partSize!
        let count = try await Task.detached(priority: .utility) { try UploadPreparation.split(file: file, partSize: partSize, folder: directory) }.value
        i = try position(id)
        jobs[i].partCount = count
        jobs[i].phase = .parts
        jobs[i].attempts = 0
        jobs[i].retryAt = nil
        jobs[i].progress = 0.12
        try persist()
        endContinued(id, success: true)
    }

    private func schedule(_ id: UUID) throws {
        guard let i = index(id), owns(jobs[i]), let videoId = jobs[i].videoId, let token = Session.shared.api.token else { throw APIError.unauthorized }
        let job = jobs[i]
        let directory = folder(id)
        let path: String
        let file: URL
        var method = "POST"
        var contentType = "application/json"
        switch job.phase {
        case .parts:
            let next = (1...job.partCount).first { number in !job.parts.contains { $0.partNumber == number } }
            guard let next else {
                jobs[i].phase = .complete
                try persist()
                try schedule(id)
                return
            }
            path = "/api/upload/part?videoId=\(videoId)&partNumber=\(next)"
            file = directory.appendingPathComponent("part-\(next)")
            method = "PUT"
            contentType = "application/octet-stream"
        case .complete:
            path = "/api/upload/complete"
            file = directory.appendingPathComponent("complete.json")
            struct Body: Encodable { let videoId: String; let parts: [UploadedPart]; let location: UploadLocation? }
            try JSONEncoder().encode(Body(videoId: videoId, parts: job.parts, location: job.metadata?.location)).write(to: file, options: .atomic)
        case .poster:
            path = "/api/upload/poster?videoId=\(videoId)"
            file = directory.appendingPathComponent("poster-body")
            let boundary = "VHSFamily-\(id.uuidString)"
            contentType = "multipart/form-data; boundary=\(boundary)"
            var data = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"poster.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8)
            data.append(try Data(contentsOf: directory.appendingPathComponent("poster.jpg")))
            data.append(Data("\r\n--\(boundary)--\r\n".utf8))
            try data.write(to: file, options: .atomic)
        case .abort:
            path = "/api/upload/abort"
            file = directory.appendingPathComponent("abort.json")
            struct Body: Encodable { let videoId: String }
            try JSONEncoder().encode(Body(videoId: videoId)).write(to: file, options: .atomic)
        default: return
        }
        guard let url = URL(string: path, relativeTo: job.server)?.absoluteURL else { throw APIError.invalidURL }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue(String(try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0), forHTTPHeaderField: "Content-Length")
        let cellular = UserDefaults.standard.bool(forKey: "uploadOverCellular")
        let task = sessions[cellular ? 1 : 0].uploadTask(with: request, fromFile: file)
        task.taskDescription = id.uuidString
        task.earliestBeginDate = job.retryAt
        active[id] = task
        if !cellular && !wifiAvailable { waitingIDs.insert(id) }
        task.resume()
    }

    func finished(_ description: String, status: Int, data: Data, error: Error?) {
        guard let id = UUID(uuidString: description), let i = index(id) else { return }
        active[id] = nil
        waitingIDs.remove(id)
        guard !jobs[i].terminal else { return }
        if status == 401 && owns(jobs[i]) { Session.shared.signOut() }
        do {
            if jobs[i].cancelRequested && jobs[i].phase == .complete && error == nil && (200..<300).contains(status) {
                jobs[i].videoComplete = true
                jobs[i].cancelRequested = false
            }
            if jobs[i].cancelRequested && jobs[i].phase != .abort {
                try finishCancellation(id)
            } else if let error {
                throw error
            } else if !(200..<300).contains(status) {
                if jobs[i].phase == .abort && status == 404 { try markCancelled(id) }
                else if jobs[i].phase == .abort && status == 409 {
                    jobs[i].videoComplete = true
                    jobs[i].cancelRequested = false
                    jobs[i].phase = .poster
                    jobs[i].progress = 0.95
                    try persist()
                }
                else {
                    struct Failure: Decodable { let statusMessage: String? }
                    let message = (try? JSONDecoder().decode(Failure.self, from: data))?.statusMessage ?? HTTPURLResponse.localizedString(forStatusCode: status)
                    throw TransferFailure(status: status, message: message)
                }
            } else {
                jobs[i].attempts = 0
                jobs[i].retryAt = nil
                switch jobs[i].phase {
                case .parts:
                    let part = try JSONDecoder().decode(UploadedPart.self, from: data)
                    guard part.partNumber >= 1, part.partNumber <= jobs[i].partCount, !part.etag.isEmpty else { throw URLError(.badServerResponse) }
                    jobs[i].parts.removeAll { $0.partNumber == part.partNumber }
                    jobs[i].parts.append(part)
                    jobs[i].progress = 0.12 + 0.8 * Double(jobs[i].parts.count) / Double(jobs[i].partCount)
                case .complete:
                    jobs[i].videoComplete = true
                    jobs[i].phase = .poster
                    jobs[i].progress = 0.95
                case .poster:
                    jobs[i].phase = .done
                    jobs[i].progress = 1
                    if let videoId = jobs[i].videoId, let assetID = jobs[i].assetID {
                        AlbumMediaStore.shared.recordUploaded(videoId: videoId, assetID: assetID)
                    }
                    try persist()
                    cleanup(id)
                    revision += 1
                case .abort: try markCancelled(id)
                default: break
                }
                try persist()
            }
        } catch { fail(id, error) }
        drive(id)
    }

    private func finishCancellation(_ id: UUID) throws {
        guard let i = index(id) else { return }
        endContinued(id, success: false)
        if jobs[i].videoId != nil && !jobs[i].videoComplete {
            jobs[i].phase = .abort
            try persist()
            try schedule(id)
        } else { try markCancelled(id) }
    }

    private func markCancelled(_ id: UUID) throws {
        guard let i = index(id) else { return }
        jobs[i].phase = jobs[i].videoComplete ? .done : .cancelled
        try persist()
        cleanup(id)
        revision += 1
        let batch = jobs[i].batch
        for job in jobs where job.batch == batch && !job.terminal { drive(job.id) }
    }

    private func fail(_ id: UUID, _ error: Error) {
        guard let i = index(id), !jobs[i].terminal else { return }
        endContinued(id, success: false)
        let status: Int?
        if case APIError.http(let code, _) = error { status = code }
        else { status = (error as? TransferFailure)?.status }
        let transient = (status.map { $0 == 408 || $0 == 429 || $0 >= 500 } ?? false) || (error is URLError && (error as? URLError)?.code != .cancelled)
        if transient && jobs[i].attempts < 3 && owns(jobs[i]) {
            jobs[i].attempts += 1
            jobs[i].retryAt = Date().addingTimeInterval(pow(2, Double(jobs[i].attempts)) * 2)
            if jobs[i].phase == .preparing {
                Task { try? await Task.sleep(for: .seconds(1)); self.drive(id) }
            }
        } else {
            jobs[i].error = error.localizedDescription
        }
        do { try persist() } catch { storageFailed(error) }
    }

    private func requestContinued(_ job: UploadJob) {
        guard job.phase == .preparing, UIApplication.shared.applicationState == .active else { return }
        let identifier = "com.vhsfamily.app.upload.\(job.id.uuidString)"
        if registrations.insert(job.id).inserted {
            BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
                guard let task = task as? BGContinuedProcessingTask else { return }
                Task { @MainActor in
                    guard let i = self.index(job.id), self.jobs[i].phase == .preparing, !self.jobs[i].terminal else {
                        task.setTaskCompleted(success: true)
                        return
                    }
                    self.continued[job.id] = task
                    task.progress.totalUnitCount = 100
                    task.progress.completedUnitCount = max(1, Int64(self.jobs[i].progress * 600))
                    task.expirationHandler = {
                        Task { @MainActor in
                            self.workers[job.id]?.cancel()
                            self.fail(job.id, APIError.server(String(localized: "Preparation paused. Open the app and retry.")))
                        }
                    }
                    self.drive(job.id)
                }
            }
        }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: String(localized: "Preparing family films"), subtitle: String(localized: "Saving the original video"))
        request.strategy = .fail
        do { try BGTaskScheduler.shared.submit(request) }
        catch {
            // The simulator and system resource limits may reject continued processing.
            // Durable jobs resume on the next foreground launch.
        }
    }

    private func endContinued(_ id: UUID, success: Bool) {
        if let task = continued.removeValue(forKey: id) {
            if success { task.progress.completedUnitCount = task.progress.totalUnitCount }
            task.setTaskCompleted(success: success)
        }
        BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: "com.vhsfamily.app.upload.\(id.uuidString)")
    }
}

private struct TransferFailure: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}
