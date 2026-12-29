import Foundation
import os
@preconcurrency import Photos
import UniformTypeIdentifiers

struct AlbumMediaAvailability: Sendable {
    let onDevice: [(VideoDTO, MovieSource)]
    let missing: [VideoDTO]

    var totalCount: Int { onDevice.count + missing.count }
    var onDeviceCount: Int { onDevice.count }
    var missingCount: Int { missing.count }
    var sources: [MovieSource] { onDevice.map(\.1) }
}

/// Tracks which album media items are already available on this device (cached downloads, uploads from this device,
/// or matched Photos library assets when access is already granted) and downloads missing items on demand.
@MainActor
final class AlbumMediaStore {
    static let shared = AlbumMediaStore()
    private let downloadDir: URL
    private let indexFile: URL
    private var uploadedIndex: [String: String] = [:]

    init(
        downloadDir: URL = URL.cachesDirectory.appendingPathComponent("AlbumMedia", isDirectory: true),
        indexFile: URL = URL.applicationSupportDirectory.appendingPathComponent("album-media-index.json")
    ) {
        self.downloadDir = downloadDir
        self.indexFile = indexFile
        if let data = try? Data(contentsOf: indexFile),
           let decoded = try? JSONDecoder().decode([String: String].self, from: data) {
            uploadedIndex = decoded
        }
    }

    /// Remembers that [videoId] was uploaded from the local Photos asset [assetID].
    func recordUploaded(videoId: String, assetID: String) {
        uploadedIndex[videoId] = assetID
        persistIndex()
    }

    /// Deletes the downloaded media and forgets the uploaded sources, so nothing of the family stays after sign-out.
    func clear() {
        uploadedIndex = [:]
        try? FileManager.default.removeItem(at: downloadDir)
        try? FileManager.default.removeItem(at: indexFile)
    }

    /// Returns the downloaded file for `item` if it is whole. A file of another size is partial and gets downloaded again,
    /// unless its name has the size: the server confirmed that one, and the size on record is wrong (possible for old uploads).
    func cachedFile(for item: VideoDTO) -> URL? {
        guard let entries = try? FileManager.default.contentsOfDirectory(at: downloadDir, includingPropertiesForKeys: [.fileSizeKey]) else {
            return nil
        }
        let prefix = "\(item.id)."
        let expected = Int(item.sizeBytes)
        return entries.first { url in
            let name = url.lastPathComponent
            guard name.hasPrefix(prefix), !name.hasSuffix(".tmp") else { return false }
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return size > 0 && (expected <= 0 || size == expected || name.hasPrefix("\(prefix)\(size)."))
        }
    }

    func targetFile(for item: VideoDTO) -> URL {
        let ext = Self.extensionFor(mimeType: item.mimeType, streamUrl: item.streamUrl)
        return downloadDir.appendingPathComponent("\(item.id).\(ext)")
    }

    /// Resolves which ready items in [items] are already on this device without prompting for Photos permission.
    /// Photos originals that only exist in iCloud count as missing.
    func resolve(_ items: [VideoDTO]) async -> AlbumMediaAvailability {
        let ready = items.filter { $0.status == "ready" }
        var found: [String: MovieSource] = [:]
        var remaining: [VideoDTO] = []
        let photosAuth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        let canReadPhotos = photosAuth == .authorized || photosAuth == .limited

        for item in ready {
            if let cached = cachedFile(for: item) {
                found[item.id] = .file(
                    url: cached,
                    isVideo: !item.isPhoto,
                    date: item.recordedAt.map { Date(timeIntervalSince1970: $0 / 1000) },
                    latitude: item.location?.latitude,
                    longitude: item.location?.longitude
                )
                continue
            }
            remaining.append(item)
        }

        if canReadPhotos, !remaining.isEmpty {
            for (videoId, assetID) in await Self.localAssets(for: remaining, uploaded: uploadedIndex) {
                found[videoId] = .asset(assetID)
            }
        }

        let onDevice = ready.compactMap { item in found[item.id].map { (item, $0) } }
        let missing = ready.filter { found[$0.id] == nil }
        return AlbumMediaAvailability(onDevice: onDevice, missing: missing)
    }

    /// Downloads every missing item into the local cache, updating progress as each completes.
    func downloadMissing(
        _ items: [VideoDTO],
        api: APIClient,
        onProgress: @escaping @MainActor (Int, Int, Double) -> Void = { _, _, _ in }
    ) async throws {
        guard !items.isEmpty else { return }
        let total = items.count
        onProgress(0, total, 0)
        for (index, item) in items.enumerated() {
            try Task.checkCancellation()
            if cachedFile(for: item) == nil {
                let file = targetFile(for: item)
                let size = try await api.download(item.streamUrl, to: file, expectedBytes: Int(item.sizeBytes))
                if size != Int(item.sizeBytes) {
                    let confirmed = downloadDir.appendingPathComponent("\(item.id).\(size).\(file.pathExtension)")
                    try? FileManager.default.removeItem(at: confirmed)
                    try FileManager.default.moveItem(at: file, to: confirmed)
                }
            }
            onProgress(index + 1, total, Double(index + 1) / Double(total))
        }
    }

    /// Photos assets for [items]: the ones uploaded from this device, then library matches. Runs off the main actor.
    @concurrent
    private nonisolated static func localAssets(for items: [VideoDTO], uploaded: [String: String]) async -> [String: String] {
        var assets: [String: PHAsset] = [:]
        var unmatched: [VideoDTO] = []
        for item in items {
            if let id = uploaded[item.id], let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject {
                assets[item.id] = asset
            } else {
                unmatched.append(item)
            }
        }
        let used = Set(assets.values.map(\.localIdentifier))
        assets.merge(matchPhotosLibrary(unmatched, excluding: used)) { current, _ in current }
        var local: [String: String] = [:]
        for (videoId, asset) in assets {
            if Task.isCancelled { break }
            if await isLocal(asset) { local[videoId] = asset.localIdentifier }
        }
        return local
    }

    /// Whether the original can be read without iCloud: asks for it with network access off and stops at the first bytes.
    private nonisolated static func isLocal(_ asset: PHAsset) async -> Bool {
        guard let resource = UploadPreparation.original(of: asset) else { return false }
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = false
        let request = OSAllocatedUnfairLock<PHAssetResourceDataRequestID?>(initialState: nil)
        let local = await withCheckedContinuation { (continuation: CheckedContinuation<Bool, Never>) in
            let pending = OSAllocatedUnfairLock<CheckedContinuation<Bool, Never>?>(initialState: continuation)
            let answer: @Sendable (Bool) -> Void = { value in
                let waiting = pending.withLock { current in
                    defer { current = nil }
                    return current
                }
                waiting?.resume(returning: value)
            }
            let id = PHAssetResourceManager.default().requestData(for: resource, options: options) { @Sendable _ in
                answer(true)
            } completionHandler: { @Sendable error in
                answer(error == nil)
            }
            request.withLock { $0 = id }
        }
        if let id = request.withLock({ $0 }) { PHAssetResourceManager.default().cancelDataRequest(id) }
        return local
    }

    private nonisolated static func matchPhotosLibrary(_ items: [VideoDTO], excluding used: Set<String>) -> [String: PHAsset] {
        let dated = items.compactMap { item -> (item: VideoDTO, date: Date)? in
            item.recordedAt.map { (item, Date(timeIntervalSince1970: $0 / 1000)) }
        }
        guard let minDate = dated.map(\.date).min(), let maxDate = dated.map(\.date).max() else { return [:] }
        let options = PHFetchOptions()
        options.predicate = NSPredicate(
            format: "creationDate >= %@ AND creationDate <= %@",
            minDate.addingTimeInterval(-2) as NSDate,
            maxDate.addingTimeInterval(2) as NSDate
        )
        var candidates: [PHAsset] = []
        PHAsset.fetchAssets(with: options).enumerateObjects { asset, _, _ in
            if !used.contains(asset.localIdentifier) { candidates.append(asset) }
        }

        func distance(_ asset: PHAsset, _ entry: (item: VideoDTO, date: Date)) -> TimeInterval? {
            let item = entry.item
            guard asset.mediaType == (item.isPhoto ? .image : .video), let created = asset.creationDate else { return nil }
            if let w = item.width, let h = item.height, w > 0, h > 0 {
                let same = (asset.pixelWidth == w && asset.pixelHeight == h) || (asset.pixelWidth == h && asset.pixelHeight == w)
                if !same { return nil }
            }
            if !item.isPhoto, let sec = item.durationSec, abs(asset.duration - sec) > 1.5 { return nil }
            let distance = abs(created.timeIntervalSince(entry.date))
            return distance <= 2 ? distance : nil
        }

        var matches: [String: PHAsset] = [:]
        var uncertain: [(item: VideoDTO, date: Date)] = []
        // Same capture instant (the server keeps milliseconds). Each asset stands for one album item only.
        for entry in dated {
            if let index = candidates.firstIndex(where: { distance($0, entry).map { $0 < 0.01 } == true }) {
                matches[entry.item.id] = candidates.remove(at: index)
            } else {
                uncertain.append(entry)
            }
        }
        // Dates rounded to seconds: accept only when nothing else fits, so rapid shots stay available to download.
        for entry in uncertain {
            let hits = candidates.filter { distance($0, entry) != nil }
            if hits.count == 1, uncertain.filter({ distance(hits[0], $0) != nil }).count == 1 {
                matches[entry.item.id] = hits[0]
            }
        }
        return matches
    }

    private func persistIndex() {
        do {
            try FileManager.default.createDirectory(at: indexFile.deletingLastPathComponent(), withIntermediateDirectories: true)
            let data = try JSONEncoder().encode(uploadedIndex)
            try data.write(to: indexFile, options: .atomic)
            var file = indexFile
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? file.setResourceValues(values)
        } catch {
            // Non-fatal: cache files and Photos matching still work.
        }
    }

    nonisolated static func extensionFor(mimeType: String, streamUrl: String) -> String {
        let normalized = mimeType.split(separator: ";").first.map { String($0).trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        if let ext = UTType(mimeType: normalized)?.preferredFilenameExtension, !ext.isEmpty {
            return ext == "jpeg" ? "jpg" : ext
        }
        let path = streamUrl.split(separator: "?").first.map(String.init) ?? streamUrl
        let fromPath = URL(fileURLWithPath: path).pathExtension.lowercased()
        if (2...5).contains(fromPath.count), fromPath.allSatisfy({ $0.isLetter || $0.isNumber }) {
            return fromPath
        }
        return normalized.hasPrefix("image/") ? "jpg" : "mp4"
    }
}
