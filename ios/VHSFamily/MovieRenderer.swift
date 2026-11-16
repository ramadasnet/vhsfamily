@preconcurrency import AVFoundation
import CoreImage
import CoreText

enum MovieRenderer {
    private struct Scene {
        let moment: MovieMoment?
        let image: CIImage
        let overlay: CIImage?
        let generator: AVAssetImageGenerator?
        let start: Double
        let duration: Double
    }

    static func render(story: MovieStory, mood: MovieMood, target: Double, folder: URL, progress: @escaping @Sendable (Double) async -> Void) async throws -> URL {
        guard !story.moments.isEmpty else { throw APIError.server(String(localized: "Choose a few memories first.")) }
        let portrait = story.moments.filter(\.portrait).count > story.moments.count / 2
        let size = CGSize(width: portrait ? 1080 : 1920, height: portrait ? 1920 : 1080)
        let bounds = CGRect(origin: .zero, size: size)
        let fade = min(mood.transition, (story.moments.filter { $0.video != nil }.map(\.duration).min() ?? 3) / 3)
        let photos = story.moments.filter { $0.video == nil }.count
        let maximum = story.moments.reduce(4.0) { $0 + $1.duration } - fade * Double(story.moments.count + 1)
        let total = photos > 0 ? target : min(target, maximum)
        let budget = total - 4 + fade * Double(story.moments.count + 1)
        let videoDurations = story.moments.map { $0.video == nil ? 0 : min($0.duration, max(3, 5 / mood.photoWeight)) }
        let videoSum = videoDurations.reduce(0, +)
        let videoScale = min(1, (photos > 0 ? budget * 0.7 : budget) / max(0.1, videoSum))
        let photoDuration = photos > 0 ? (budget - videoSum * videoScale) / Double(photos) : 0
        var scenes = [Scene(moment: nil, image: try textImage(story.title, subtitle: String(localized: "A FAMILY ORIGINAL"), size: size, card: true), overlay: nil, generator: nil, start: 0, duration: 2)]
        var cursor = 2 - fade
        for (index, moment) in story.moments.enumerated() {
            guard let image = CIImage(contentsOf: moment.image) else { throw URLError(.cannotDecodeContentData) }
            let duration = moment.video == nil ? photoDuration : videoDurations[index] * videoScale
            var generator: AVAssetImageGenerator?
            if let url = moment.video {
                generator = AVAssetImageGenerator(asset: AVURLAsset(url: url))
                generator?.appliesPreferredTrackTransform = true
                generator?.maximumSize = CGSize(width: 1920, height: 1920)
                generator?.requestedTimeToleranceBefore = .zero
                generator?.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 30)
            }
            let caption = story.captions.indices.contains(index) ? story.captions[index] : ""
            scenes.append(Scene(moment: moment, image: image, overlay: caption.isEmpty ? nil : try textImage(caption, subtitle: "", size: size, card: false), generator: generator, start: cursor, duration: duration))
            cursor += duration - fade
        }
        scenes.append(Scene(moment: nil, image: try textImage(String(localized: "VHS family", comment: "Brand name on the movie end card"), subtitle: String(localized: "MADE FOR THE MOMENTS THAT MATTER"), size: size, card: true), overlay: nil, generator: nil, start: cursor, duration: 2))
        let frameCount = Int((cursor + 2) * 30)
        let silent = folder.appendingPathComponent("picture.mp4")
        let output = folder.appendingPathComponent("family-film.mp4")
        var writer: AVAssetWriter?
        var input: AVAssetWriterInput?
        var pixelAdaptor: AVAssetWriterInputPixelBufferAdaptor?
        for codec in [AVVideoCodecType.hevc, .h264] {
            try? FileManager.default.removeItem(at: silent)
            let candidate = try AVAssetWriter(outputURL: silent, fileType: .mp4)
            let settings: [String: Any] = [AVVideoCodecKey: codec, AVVideoWidthKey: Int(size.width), AVVideoHeightKey: Int(size.height), AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 6_000_000, AVVideoExpectedSourceFrameRateKey: 30]]
            guard candidate.canApply(outputSettings: settings, forMediaType: .video) else { continue }
            let track = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
            track.expectsMediaDataInRealTime = false
            guard candidate.canAdd(track) else { continue }
            candidate.add(track)
            let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: track, sourcePixelBufferAttributes: [
                kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
                kCVPixelBufferWidthKey as String: Int(size.width),
                kCVPixelBufferHeightKey as String: Int(size.height),
                kCVPixelBufferIOSurfacePropertiesKey as String: [:]
            ])
            if candidate.startWriting() { writer = candidate; input = track; pixelAdaptor = adaptor; break }
            candidate.cancelWriting()
        }
        guard let writer, let input, let adaptor = pixelAdaptor else { throw APIError.server(String(localized: "This device could not start the movie encoder.")) }
        defer { if writer.status == .writing { writer.cancelWriting() } }
        writer.startSession(atSourceTime: .zero)
        let context = CIContext(options: [.cacheIntermediates: false])
        for frame in 0..<frameCount {
            try Task.checkCancellation()
            while !input.isReadyForMoreMediaData {
                guard writer.status == .writing else { throw writer.error ?? URLError(.cannotWriteToFile) }
                try await Task.sleep(for: .milliseconds(5))
            }
            let time = Double(frame) / 30
            let visible = scenes.filter { time >= $0.start && time < $0.start + $0.duration }
            var picture = CIImage(color: .black).cropped(to: bounds)
            for (index, scene) in visible.enumerated() {
                let local = time - scene.start
                var image = scene.image
                if let generator = scene.generator, let moment = scene.moment {
                    let sourceTime = moment.start + min(local, max(0, moment.duration - 1.0 / 30))
                    image = CIImage(cgImage: try await generator.image(at: CMTime(seconds: sourceTime, preferredTimescale: 600)).image)
                }
                if let moment = scene.moment {
                    image = crop(image, bounds: bounds, focus: moment.focus, fraction: local / scene.duration, motion: moment.video == nil)
                    image = grade(image, mood: mood)
                    if let overlay = scene.overlay, local > fade && local < scene.duration - fade { image = overlay.composited(over: image) }
                }
                if index == 0 { picture = image }
                else { picture = picture.applyingFilter("CIDissolveTransition", parameters: [kCIInputTargetImageKey: image, kCIInputTimeKey: min(1, local / fade)]) }
            }
            try autoreleasepool {
                var buffer: CVPixelBuffer?
                guard let pool = adaptor.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &buffer) == kCVReturnSuccess, let buffer else { throw URLError(.cannotCreateFile) }
                context.render(picture, to: buffer, bounds: bounds, colorSpace: CGColorSpaceCreateDeviceRGB())
                guard adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(frame), timescale: 30)) else { throw writer.error ?? URLError(.cannotWriteToFile) }
            }
            if frame % 15 == 0 { await progress(Double(frame) / Double(frameCount) * 0.9) }
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? URLError(.cannotWriteToFile) }
        try Task.checkCancellation()
        let composition = AVMutableComposition()
        let pictureAsset = AVURLAsset(url: silent)
        guard let source = try await pictureAsset.loadTracks(withMediaType: .video).first,
              let video = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else { throw URLError(.cannotDecodeContentData) }
        let length = CMTime(value: Int64(frameCount), timescale: 30)
        try video.insertTimeRange(CMTimeRange(start: .zero, duration: length), of: source, at: .zero)
        var parameters: [AVAudioMixInputParameters] = []
        for scene in scenes {
            try Task.checkCancellation()
            guard let moment = scene.moment, let url = moment.video else { continue }
            let asset = AVURLAsset(url: url)
            guard let audio = try await asset.loadTracks(withMediaType: .audio).first,
                  let track = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { continue }
            let clipDuration = min(scene.duration, moment.duration)
            let time = CMTime(seconds: scene.start, preferredTimescale: 600)
            try track.insertTimeRange(CMTimeRange(start: CMTime(seconds: moment.start, preferredTimescale: 600), duration: CMTime(seconds: clipDuration, preferredTimescale: 600)), of: audio, at: time)
            let parameter = AVMutableAudioMixInputParameters(track: track)
            let ramp = min(fade, clipDuration / 3)
            parameter.setVolumeRamp(fromStartVolume: 0, toEndVolume: 1, timeRange: CMTimeRange(start: time, duration: CMTime(seconds: ramp, preferredTimescale: 600)))
            parameter.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: CMTime(seconds: scene.start + clipDuration - ramp, preferredTimescale: 600), duration: CMTime(seconds: ramp, preferredTimescale: 600)))
            parameters.append(parameter)
        }
        let preset = parameters.isEmpty ? AVAssetExportPresetPassthrough : (await AVAssetExportSession.compatibility(ofExportPreset: AVAssetExportPresetHEVCHighestQuality, with: composition, outputFileType: .mp4) ? AVAssetExportPresetHEVCHighestQuality : AVAssetExportPresetHighestQuality)
        guard let exporter = AVAssetExportSession(asset: composition, presetName: preset) else { throw URLError(.cannotCreateFile) }
        if !parameters.isEmpty {
            let mix = AVMutableAudioMix()
            mix.inputParameters = parameters
            exporter.audioMix = mix
        }
        let cancellation = ExportCancellation(exporter)
        try await withTaskCancellationHandler {
            try await exporter.export(to: output, as: .mp4)
        } onCancel: { cancellation.cancel() }
        try FileManager.default.removeItem(at: silent)
        await progress(1)
        return output
    }

    private static func crop(_ image: CIImage, bounds: CGRect, focus: CGPoint, fraction: Double, motion: Bool) -> CIImage {
        let extent = image.extent
        let zoom = motion ? 1 + 0.12 * fraction : 1
        let scale = max(bounds.width / extent.width, bounds.height / extent.height) * zoom
        let scaled = image.transformed(by: .init(translationX: -extent.minX, y: -extent.minY)).transformed(by: .init(scaleX: scale, y: scale))
        let fx = 0.5 + (focus.x - 0.5) * fraction
        let fy = 0.5 + (focus.y - 0.5) * fraction
        let x = max(0, min(scaled.extent.width - bounds.width, scaled.extent.width * fx - bounds.width / 2))
        let y = max(0, min(scaled.extent.height - bounds.height, scaled.extent.height * fy - bounds.height / 2))
        return scaled.transformed(by: .init(translationX: -x, y: -y)).cropped(to: bounds)
    }

    private static func grade(_ image: CIImage, mood: MovieMood) -> CIImage {
        switch mood {
        case .warm: image.applyingFilter("CITemperatureAndTint", parameters: ["inputNeutral": CIVector(x: 6500, y: 0), "inputTargetNeutral": CIVector(x: 5800, y: 0)])
        case .upbeat: image.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 1.15, kCIInputContrastKey: 1.06])
        case .nostalgic: image.applyingFilter("CISepiaTone", parameters: [kCIInputIntensityKey: 0.24])
        case .calm: image.applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 0.9, kCIInputContrastKey: 0.96])
        }
    }

    private static func textImage(_ title: String, subtitle: String, size: CGSize, card: Bool) throws -> CIImage {
        guard let context = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { throw URLError(.cannotCreateFile) }
        if card {
            context.setFillColor(CGColor(red: 0.045, green: 0.035, blue: 0.04, alpha: 1))
            context.fill(CGRect(origin: .zero, size: size))
            context.setFillColor(CGColor(gray: 1, alpha: 0.035))
            for y in stride(from: 0, to: Int(size.height), by: 6) { context.fill(CGRect(x: 0, y: y, width: Int(size.width), height: 1)) }
        } else {
            context.setFillColor(CGColor(gray: 0, alpha: 0.48))
            context.fill(CGRect(x: 55, y: 80, width: size.width - 110, height: 170))
        }
        context.setFillColor(CGColor(red: 0.9, green: 0.035, blue: 0.08, alpha: 1))
        context.fill(CGRect(x: 65, y: card ? size.height * 0.64 : 100, width: card ? 100 : 5, height: card ? 8 : 125))
        func draw(_ string: String, font: String, size fontSize: Double, rect: CGRect) {
            let attributes: [NSAttributedString.Key: Any] = [
                NSAttributedString.Key(kCTFontAttributeName as String): CTFontCreateWithName(font as CFString, fontSize, nil),
                NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(red: 0.91, green: 0.88, blue: 0.8, alpha: 1)
            ]
            let text = NSAttributedString(string: string, attributes: attributes)
            let framesetter = CTFramesetterCreateWithAttributedString(text)
            let path = CGPath(rect: rect, transform: nil)
            CTFrameDraw(CTFramesetterCreateFrame(framesetter, CFRange(), path, nil), context)
        }
        draw(title, font: card ? "Georgia-Bold" : "HelveticaNeue-Medium", size: card ? 78 : 38, rect: CGRect(x: card ? 65 : 100, y: card ? size.height * 0.3 : 95, width: size.width - 165, height: card ? size.height * 0.3 : 135))
        if card { draw(subtitle, font: "Menlo-Regular", size: 24, rect: CGRect(x: 65, y: size.height * 0.23, width: size.width - 130, height: 90)) }
        guard let image = context.makeImage() else { throw URLError(.cannotCreateFile) }
        return CIImage(cgImage: image)
    }
}

private final class ExportCancellation: @unchecked Sendable {
    let exporter: AVAssetExportSession
    init(_ exporter: AVAssetExportSession) { self.exporter = exporter }
    func cancel() { exporter.cancelExport() }
}
