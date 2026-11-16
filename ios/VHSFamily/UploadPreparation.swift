@preconcurrency import AVFoundation
@preconcurrency import Photos
import CoreLocation
import MapKit
import UniformTypeIdentifiers
import UIKit

struct UploadMetadata: Codable, Sendable {
    var filename: String
    var mimeType: String
    var sizeBytes: Int64
    var title: String
    var durationSec: Double
    var width: Int
    var height: Int
    var recordedAt: Double?
}

enum UploadPreparation {
    nonisolated static func export(assetID: String, folder: URL) async throws -> (URL, Date?, CLLocation?) {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetID], options: nil).firstObject,
              let resource = PHAssetResource.assetResources(for: asset).first(where: { $0.type == .video || $0.type == .fullSizeVideo }) else {
            throw APIError.server(String(localized: "This video is no longer available in Photos."))
        }
        let ext = UTType(resource.uniformTypeIdentifier)?.preferredFilenameExtension ?? "mov"
        let url = folder.appendingPathComponent("original.\(ext)")
        try? FileManager.default.removeItem(at: url)
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options) { error in
                if let error { continuation.resume(throwing: error) }
                else { continuation.resume() }
            }
        }
        try Task.checkCancellation()
        return (url, asset.creationDate, asset.location)
    }

    nonisolated static func metadata(file: URL, date: Date?, location: CLLocation?, folder: URL) async throws -> UploadMetadata {
        let asset = AVURLAsset(url: file)
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0, let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw APIError.server(String(localized: "This file does not contain a playable video."))
        }
        let size = try await track.load(.naturalSize)
        let transform = try await track.load(.preferredTransform)
        let dimensions = size.applying(transform)
        let creation = try? await asset.load(.creationDate)
        let embeddedDate = try? await creation?.load(.dateValue)
        let recorded = date ?? embeddedDate
        let displayDate = recorded ?? Date()
        let dateTitle = displayDate.formatted(date: .abbreviated, time: .omitted)
        var title = dateTitle
        if let location, let request = MKReverseGeocodingRequest(location: location) {
            request.preferredLocale = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
            if let place = try? await request.mapItems.first,
               let name = place.addressRepresentations?.cityWithContext ?? place.address?.shortAddress {
                title = String(localized: "\(name) · \(dateTitle)")
            }
        }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1280, height: 720)
        let frame = try await generator.image(at: CMTime(seconds: min(1, duration / 2), preferredTimescale: 600)).image
        guard let jpeg = UIImage(cgImage: frame).jpegData(compressionQuality: 0.82) else { throw URLError(.cannotDecodeContentData) }
        try jpeg.write(to: folder.appendingPathComponent("poster.jpg"), options: .atomic)
        let bytes = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        return UploadMetadata(filename: file.lastPathComponent, mimeType: UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "video/quicktime", sizeBytes: Int64(bytes), title: String(title.prefix(120)), durationSec: duration, width: Int(abs(dimensions.width)), height: Int(abs(dimensions.height)), recordedAt: recorded.map { floor($0.timeIntervalSince1970 * 1000) })
    }

    nonisolated static func split(file: URL, partSize: Int, folder: URL) throws -> Int {
        guard partSize > 0 else { throw URLError(.badServerResponse) }
        let input = try FileHandle(forReadingFrom: file)
        defer { try? input.close() }
        var count = 0
        while let data = try input.read(upToCount: partSize), !data.isEmpty {
            try Task.checkCancellation()
            count += 1
            try data.write(to: folder.appendingPathComponent("part-\(count)"), options: .atomic)
        }
        guard count > 0 else { throw URLError(.zeroByteResource) }
        return count
    }
}
