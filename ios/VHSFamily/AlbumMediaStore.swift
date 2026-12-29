import Foundation
import Photos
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

    /// Returns the downloaded cache file for [videoId] if it exists and is non-empty.
    func cachedFile(videoId: String) -> URL? {
        guard let entries = try? FileManager.default.contentsOfDirectory(at: downloadDir, includingPropertiesForKeys: [.fileSizeKey]) else {
            return nil
        }
        let prefix = "\(videoId)."
        return entries.first { url in
            let name = url.lastPathComponent
            guard name.hasPrefix(prefix), !name.hasSuffix(".tmp") else { return false }
            let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
            return size > 0
        }
    }

    func targetFile(for item: VideoDTO) -> URL {
        let ext = Self.extensionFor(mimeType: item.mimeType, streamUrl: item.streamUrl)
        return downloadDir.appendingPathComponent("\(item.id).\(ext)")
    }

    /// Resolves which ready items in [items] are already on this device without prompting for Photos permission.
    func resolve(_ items: [VideoDTO]) -> AlbumMediaAvailability {
        let ready = items.filter { $0.status == "ready" }
        var found: [String: MovieSource] = [:]
        var remaining: [VideoDTO] = []
        let photosAuth = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        let canReadPhotos = photosAuth == .authorized || photosAuth == .limited

        for item in ready {
            if let cached = cachedFile(videoId: item.id) {
                found[item.id] = .file(
                    url: cached,
                    isVideo: !item.isPhoto,
                    date: item.recordedAt.map { Date(timeIntervalSince1970: $0 / 1000) },
                    latitude: item.location?.latitude,
                    longitude: item.location?.longitude
                )
                continue
            }
            if canReadPhotos, let assetID = uploadedIndex[item.id],
               PHAsset.fetchAssets(withLocalIdentifiers: [assetID], options: nil).firstObject != nil {
                found[item.id] = .asset(assetID)
                continue
            }
            remaining.append(item)
        }

        if canReadPhotos, !remaining.isEmpty {
            for (videoId, assetID) in matchPhotosLibrary(remaining) {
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
            if cachedFile(videoId: item.id) == nil {
                try await api.download(item.streamUrl, to: targetFile(for: item))
            }
            onProgress(index + 1, total, Double(index + 1) / Double(total))
        }
    }

    private func matchPhotosLibrary(_ items: [VideoDTO]) -> [(String, String)] {
        let dated = items.compactMap { item -> (VideoDTO, Date)? in
            guard let ms = item.recordedAt else { return nil }
            return (item, Date(timeIntervalSince1970: ms / 1000))
        }
        guard let minDate = dated.map(\.1).min(), let maxDate = dated.map(\.1).max() else { return [] }
        let options = PHFetchOptions()
        options.predicate = NSPredicate(
            format: "creationDate >= %@ AND creationDate <= %@",
            minDate.addingTimeInterval(-2) as NSDate,
            maxDate.addingTimeInterval(2) as NSDate
        )
        let fetched = PHAsset.fetchAssets(with: options)
        var candidates: [PHAsset] = []
        fetched.enumerateObjects { asset, _, _ in candidates.append(asset) }
        guard !candidates.isEmpty else { return [] }

        var matches: [(String, String)] = []
        for (item, date) in dated {
            let expectedType: PHAssetMediaType = item.isPhoto ? .image : .video
            guard let hit = candidates.first(where: { asset in
                guard asset.mediaType == expectedType, let created = asset.creationDate else { return false }
                guard abs(created.timeIntervalSince(date)) <= 2 else { return false }
                if let w = item.width, let h = item.height, w > 0, h > 0 {
                    let same = (asset.pixelWidth == w && asset.pixelHeight == h) || (asset.pixelWidth == h && asset.pixelHeight == w)
                    if !same { return false }
                }
                if !item.isPhoto, let sec = item.durationSec, abs(asset.duration - sec) > 1.5 {
                    return false
                }
                return true
            }) else { continue }
            matches.append((item.id, hit.localIdentifier))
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
