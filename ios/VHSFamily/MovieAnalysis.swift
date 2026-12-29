@preconcurrency import AVFoundation
@preconcurrency import Photos
import Vision
import CoreImage
import ImageIO

enum MovieSource: Sendable, Hashable {
    case asset(String)
    case file(url: URL, isVideo: Bool, date: Date?, latitude: Double?, longitude: Double?)
}

struct MovieMoment: Sendable, Identifiable {
    let id: UUID
    let image: URL
    let video: URL?
    let start: Double
    let duration: Double
    let date: Date?
    let latitude: Double?
    let longitude: Double?
    let portrait: Bool
    let focus: CGPoint
    let score: Float
    let labels: [String]
}

enum MovieAnalysis {
    private static let maxSamplesPerVideo = 60

    private struct Assessment {
        let score: Float
        let utility: Bool
        let print: FeaturePrintObservation?
        let focus: CGPoint
        let labels: [String]
    }

    private struct SourceMetadata {
        let date: Date?
        let latitude: Double?
        let longitude: Double?
    }

    private static func assess(_ image: CGImage) async throws -> Assessment {
        try Task.checkCancellation()
        // Vision may not provide every model on a simulator; keep usable media.
        let aesthetics = try? await CalculateImageAestheticsScoresRequest().perform(on: image)
        let feature = try? await GenerateImageFeaturePrintRequest().perform(on: image)
        let faces = try? await DetectFaceRectanglesRequest().perform(on: image)
        let labels = try? await ClassifyImageRequest().perform(on: image)
        let rect = faces?.max(by: { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height })?.boundingBox
        let focus = rect.map { CGPoint(x: $0.origin.x + $0.width / 2, y: $0.origin.y + $0.height / 2) } ?? CGPoint(x: 0.5, y: 0.5)
        return Assessment(score: aesthetics?.overallScore ?? 0, utility: aesthetics?.isUtility ?? false, print: feature, focus: focus, labels: Array((labels ?? []).filter { $0.confidence > 0.15 }.prefix(4).map(\.identifier)))
    }

    static func run(sources: [MovieSource], folder: URL, target: Double, mood: MovieMood = .warm, progress: @escaping @Sendable (Double) async -> Void) async throws -> [MovieMoment] {
        guard !sources.isEmpty else { throw APIError.server(String(localized: "Download or add media to this album first.")) }
        var candidates: [(MovieMoment, FeaturePrintObservation?)] = []
        let context = CIContext()
        for (index, input) in sources.enumerated() {
            try Task.checkCancellation()
            let directory = folder.appendingPathComponent(String(index))
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            let original: URL
            let isVideo: Bool
            let meta: SourceMetadata
            switch input {
            case .asset(let identifier):
                guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject else {
                    throw APIError.server(String(localized: "Some memories are unavailable on this device. Download them again and retry."))
                }
                if asset.mediaSubtypes.contains(.photoScreenshot) {
                    await progress(Double(index + 1) / Double(sources.count))
                    continue
                }
                isVideo = asset.mediaType == .video
                meta = SourceMetadata(date: asset.creationDate, latitude: asset.location?.coordinate.latitude, longitude: asset.location?.coordinate.longitude)
                if isVideo {
                    original = try await UploadPreparation.export(assetID: identifier, folder: directory).0
                } else {
                    guard let resource = PHAssetResource.assetResources(for: asset).first(where: { $0.type == .photo || $0.type == .fullSizePhoto }) else { continue }
                    original = directory.appendingPathComponent("original")
                    let options = PHAssetResourceRequestOptions()
                    options.isNetworkAccessAllowed = true
                    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                        PHAssetResourceManager.default().writeData(for: resource, toFile: original, options: options) { error in
                            if let error { continuation.resume(throwing: error) } else { continuation.resume() }
                        }
                    }
                }
            case .file(let url, let video, let date, let latitude, let longitude):
                guard FileManager.default.fileExists(atPath: url.path) else {
                    throw APIError.server(String(localized: "Some memories are unavailable on this device. Download them again and retry."))
                }
                isVideo = video
                let ext = url.pathExtension
                original = directory.appendingPathComponent(ext.isEmpty ? "original" : "original.\(ext)")
                try FileManager.default.copyItem(at: url, to: original)
                meta = SourceMetadata(date: date, latitude: latitude, longitude: longitude)
            }
            var samples: [(Double, Assessment)] = []
            if isVideo {
                let source = AVURLAsset(url: original)
                let duration = try await source.load(.duration).seconds
                guard duration.isFinite, duration > 0 else { continue }
                let generator = AVAssetImageGenerator(asset: source)
                generator.appliesPreferredTrackTransform = true
                generator.maximumSize = CGSize(width: 1280, height: 1280)
                // Cap the Vision work so a long clip costs the same as a short one.
                let step = max(1, duration / Double(maxSamplesPerVideo))
                let times = Array(stride(from: 0.0, to: duration, by: step))
                for (position, second) in times.enumerated() {
                    try Task.checkCancellation()
                    let frame = try await generator.image(at: CMTime(seconds: second, preferredTimescale: 600)).image
                    samples.append((second, try await assess(frame)))
                    await progress((Double(index) + min(0.95, Double(position + 1) / Double(times.count))) / Double(sources.count))
                }
                let window = min(5, duration)
                var windows: [(Double, Assessment)] = []
                // Score each window once instead of inside every sort comparison.
                let averages = samples.map { sample -> Float in
                    let start = min(sample.0, duration - window)
                    var total: Float = 0
                    var count = 0
                    for other in samples where other.0 >= start && other.0 < start + window {
                        total += other.1.score
                        count += 1
                    }
                    return total / Float(max(1, count))
                }
                let ranked = samples.indices.sorted { averages[$0] > averages[$1] }.map { samples[$0] }
                let limit = max(1, min(12, Int(ceil(target / 4))))
                for sample in ranked where windows.count < limit {
                    let start = max(0, min(sample.0, duration - window))
                    if !windows.contains(where: { abs($0.0 - start) < window }) {
                        windows.append((start, sample.1))
                    }
                }
                samples = windows
                for (number, sample) in samples.enumerated() {
                    let frame = try await generator.image(at: CMTime(seconds: sample.0, preferredTimescale: 600)).image
                    let imageURL = directory.appendingPathComponent("frame-\(number).jpg")
                    try write(frame, to: imageURL)
                    candidates.append((moment(meta, image: imageURL, video: original, start: sample.0, duration: window, frame: frame, assessment: sample.1), nil))
                }
            } else if let image = CIImage(contentsOf: original, options: [.applyOrientationProperty: true]) {
                let scale = min(1, 2200 / max(image.extent.width, image.extent.height))
                let resized = image.transformed(by: .init(scaleX: scale, y: scale))
                if let frame = context.createCGImage(resized, from: resized.extent) {
                    let assessment = try await assess(frame)
                    if !assessment.utility {
                        let imageURL = directory.appendingPathComponent("photo.jpg")
                        try write(frame, to: imageURL)
                        candidates.append((moment(meta, image: imageURL, video: nil, start: 0, duration: 0, frame: frame, assessment: assessment), assessment.print))
                    }
                }
            }
            await progress(Double(index + 1) / Double(sources.count))
        }
        var chosen: [(MovieMoment, FeaturePrintObservation?)] = []
        for candidate in candidates.sorted(by: { $0.0.score > $1.0.score }) {
            try Task.checkCancellation()
            if let print = candidate.1, chosen.contains(where: { other in
                guard let feature = other.1 else { return false }
                return (try? print.distance(to: feature)).map { $0 < 0.35 } ?? false
            }) { continue }
            chosen.append(candidate)
        }
        let pace = mood == .upbeat ? 2.5 : (mood == .calm ? 5 : 3.5)
        let maximum = max(1, Int(target / pace))
        var selected = chosen.prefix(maximum).map(\.0)
        if !selected.contains(where: { $0.video != nil }), let video = chosen.first(where: { $0.0.video != nil })?.0 {
            if selected.count == maximum { selected.removeLast() }
            selected.append(video)
        }
        selected.sort { ($0.date ?? .distantPast, $0.start) < ($1.date ?? .distantPast, $1.start) }
        guard !selected.isEmpty else { throw APIError.server(String(localized: "Try a few more photos or videos. These look like utility images.")) }
        return selected
    }

    private static func moment(_ meta: SourceMetadata, image: URL, video: URL?, start: Double, duration: Double, frame: CGImage, assessment: Assessment) -> MovieMoment {
        MovieMoment(id: UUID(), image: image, video: video, start: start, duration: duration, date: meta.date, latitude: meta.latitude, longitude: meta.longitude, portrait: frame.height > frame.width, focus: assessment.focus, score: assessment.score, labels: assessment.labels)
    }

    private static func write(_ image: CGImage, to url: URL) throws {
        guard let destination = CGImageDestinationCreateWithURL(url as CFURL, "public.jpeg" as CFString, 1, nil) else { throw URLError(.cannotCreateFile) }
        CGImageDestinationAddImage(destination, image, [kCGImageDestinationLossyCompressionQuality: 0.88] as CFDictionary)
        guard CGImageDestinationFinalize(destination) else { throw URLError(.cannotWriteToFile) }
    }
}
