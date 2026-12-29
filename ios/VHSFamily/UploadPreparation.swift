@preconcurrency import AVFoundation
@preconcurrency import Photos
import CoreLocation
import ImageIO
import MapKit
import UniformTypeIdentifiers
import UIKit

struct UploadLocation: Codable, Sendable, Equatable {
    let latitude, longitude: Double
}

struct UploadMetadata: Codable, Sendable {
    var filename: String
    var mimeType: String
    var sizeBytes: Int64
    var title: String
    var durationSec: Double?
    var width: Int
    var height: Int
    var recordedAt: Double?
    var mediaType: String?
    var location: UploadLocation?
}

enum UploadPreparation {
    nonisolated static func original(of asset: PHAsset) -> PHAssetResource? {
        PHAssetResource.assetResources(for: asset).first { resource in
            asset.mediaType == .image
                ? resource.type == .photo || resource.type == .fullSizePhoto
                : resource.type == .video || resource.type == .fullSizeVideo
        }
    }

    nonisolated static func export(assetID: String, folder: URL) async throws -> (URL, Date?, CLLocation?) {
        guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [assetID], options: nil).firstObject else {
            throw APIError.server(String(localized: "This media item is no longer available in Photos."))
        }
        let isPhoto = asset.mediaType == .image
        guard let resource = original(of: asset) else {
            throw APIError.server(String(localized: "This media item is no longer available in Photos."))
        }
        let utType = UTType(resource.uniformTypeIdentifier)
        if utType?.conforms(to: .svg) == true {
            throw APIError.server(String(localized: "This file cannot be uploaded as a photo or video."))
        }
        let rawExt = utType?.preferredFilenameExtension ?? (isPhoto ? "jpg" : "mov")
        let ext = rawExt == "jpeg" ? "jpg" : rawExt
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
        let utType = UTType(filenameExtension: file.pathExtension)
        if utType?.conforms(to: .svg) == true {
            throw APIError.server(String(localized: "This file cannot be uploaded as a photo or video."))
        }
        if utType?.conforms(to: .image) == true {
            return try await photoMetadata(file: file, utType: utType, date: date, location: location, folder: folder)
        }
        return try await videoMetadata(file: file, utType: utType, date: date, location: location, folder: folder)
    }

    private nonisolated static func photoMetadata(file: URL, utType: UTType?, date: Date?, location: CLLocation?, folder: URL) async throws -> UploadMetadata {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
              CGImageSourceGetCount(source) > 0 else {
            throw APIError.server(String(localized: "This file cannot be uploaded as a photo or video."))
        }
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let rawWidth = properties?[kCGImagePropertyPixelWidth] as? Int ?? 0
        let rawHeight = properties?[kCGImagePropertyPixelHeight] as? Int ?? 0
        let orientation = properties?[kCGImagePropertyOrientation] as? Int ?? 1
        let rotated = (5...8).contains(orientation)
        let width = rotated ? rawHeight : rawWidth
        let height = rotated ? rawWidth : rawHeight

        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 1280,
            kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        guard let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions as CFDictionary),
              let jpeg = UIImage(cgImage: thumb).jpegData(compressionQuality: 0.82) else {
            throw APIError.server(String(localized: "This file cannot be uploaded as a photo or video."))
        }
        try jpeg.write(to: folder.appendingPathComponent("poster.jpg"), options: .atomic)

        let exif = properties?[kCGImagePropertyExifDictionary] as? [CFString: Any]
        let exifDate = (exif?[kCGImagePropertyExifDateTimeOriginal] as? String).flatMap(parseExifDate)
        let recorded = date ?? exifDate
        let gpsLocation = location ?? parseGPSLocation(properties?[kCGImagePropertyGPSDictionary] as? [CFString: Any])
        let title = await buildTitle(recorded: recorded, location: gpsLocation)
        let bytes = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        let mime = utType?.preferredMIMEType ?? "image/jpeg"
        return UploadMetadata(
            filename: file.lastPathComponent,
            mimeType: mime,
            sizeBytes: Int64(bytes),
            title: String(title.prefix(120)),
            durationSec: nil,
            width: width > 0 ? width : thumb.width,
            height: height > 0 ? height : thumb.height,
            recordedAt: recorded.map { floor($0.timeIntervalSince1970 * 1000) },
            mediaType: "photo",
            // The server doesn't read GPS from HEIC files.
            location: gpsLocation.map(\.coordinate).flatMap {
                CLLocationCoordinate2DIsValid($0) ? UploadLocation(latitude: $0.latitude, longitude: $0.longitude) : nil
            }
        )
    }

    private nonisolated static func videoMetadata(file: URL, utType: UTType?, date: Date?, location: CLLocation?, folder: URL) async throws -> UploadMetadata {
        let asset = AVURLAsset(url: file)
        let duration = try await asset.load(.duration).seconds
        guard duration.isFinite, duration > 0, let track = try await asset.loadTracks(withMediaType: .video).first else {
            throw APIError.server(String(localized: "This file cannot be uploaded as a photo or video."))
        }
        let size = try await track.load(.naturalSize)
        let transform = try await track.load(.preferredTransform)
        let dimensions = size.applying(transform)
        let creation = try? await asset.load(.creationDate)
        let embeddedDate = try? await creation?.load(.dateValue)
        let recorded = date ?? embeddedDate
        let title = await buildTitle(recorded: recorded, location: location)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: 1280, height: 720)
        let frame = try await generator.image(at: CMTime(seconds: min(1, duration / 2), preferredTimescale: 600)).image
        guard let jpeg = UIImage(cgImage: frame).jpegData(compressionQuality: 0.82) else { throw URLError(.cannotDecodeContentData) }
        try jpeg.write(to: folder.appendingPathComponent("poster.jpg"), options: .atomic)
        let bytes = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        return UploadMetadata(
            filename: file.lastPathComponent,
            mimeType: utType?.preferredMIMEType ?? "video/quicktime",
            sizeBytes: Int64(bytes),
            title: String(title.prefix(120)),
            durationSec: duration,
            width: Int(abs(dimensions.width)),
            height: Int(abs(dimensions.height)),
            recordedAt: recorded.map { floor($0.timeIntervalSince1970 * 1000) },
            mediaType: "video"
        )
    }

    private nonisolated static func buildTitle(recorded: Date?, location: CLLocation?) async -> String {
        let displayDate = recorded ?? Date()
        let dateTitle = displayDate.formatted(date: .abbreviated, time: .omitted)
        if let location, let request = MKReverseGeocodingRequest(location: location) {
            request.preferredLocale = Locale(identifier: Bundle.main.preferredLocalizations.first ?? "en")
            if let place = try? await request.mapItems.first,
               let name = place.addressRepresentations?.cityWithContext ?? place.address?.shortAddress {
                return String(localized: "\(name) · \(dateTitle)")
            }
        }
        return dateTitle
    }

    private nonisolated static func parseExifDate(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
        return formatter.date(from: value)
    }

    private nonisolated static func parseGPSLocation(_ gps: [CFString: Any]?) -> CLLocation? {
        guard let gps,
              var lat = gps[kCGImagePropertyGPSLatitude] as? Double,
              var lon = gps[kCGImagePropertyGPSLongitude] as? Double else { return nil }
        if (gps[kCGImagePropertyGPSLatitudeRef] as? String) == "S" { lat = -lat }
        if (gps[kCGImagePropertyGPSLongitudeRef] as? String) == "W" { lon = -lon }
        if lat == 0 && lon == 0 { return nil }
        return CLLocation(latitude: lat, longitude: lon)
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
