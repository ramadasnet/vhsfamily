import CoreLocation
import Foundation
import Testing
import UIKit
@testable import VHSFamily

@MainActor
struct UploadTests {
    private let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var film: URL { folder.appendingPathComponent("film.mp4") }

    init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }

    @Test func photoMetadataExtractsDimensionsThumbnailAndRejectsSvg() async throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let photoURL = folder.appendingPathComponent("original.jpg")
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 640, height: 480), format: format).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
        }
        try #require(image.jpegData(compressionQuality: 0.9)).write(to: photoURL)

        let meta = try await UploadPreparation.metadata(file: photoURL, date: Date(timeIntervalSince1970: 1_780_000_000), location: nil, folder: folder)
        #expect(meta.mediaType == "photo")
        #expect(meta.mimeType == "image/jpeg")
        #expect(meta.durationSec == nil)
        #expect(meta.width == 640)
        #expect(meta.height == 480)
        #expect(meta.location == nil)
        #expect(FileManager.default.fileExists(atPath: folder.appendingPathComponent("poster.jpg").path))

        let place = CLLocation(latitude: -33.9, longitude: 18.5)
        let placed = try await UploadPreparation.metadata(file: photoURL, date: nil, location: place, folder: folder)
        #expect(placed.location == UploadLocation(latitude: -33.9, longitude: 18.5))

        let svgURL = folder.appendingPathComponent("vector.svg")
        try Data("<svg xmlns='http://www.w3.org/2000/svg'/>".utf8).write(to: svgURL)
        await #expect(throws: APIError.self) {
            _ = try await UploadPreparation.metadata(file: svgURL, date: nil, location: nil, folder: folder)
        }
    }

    @Test func partsPutBackTogetherAreTheOriginalFile() throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        let original = Data((0..<2_500).map { UInt8($0 % 251) })
        try original.write(to: film)
        #expect(try UploadPreparation.split(file: film, partSize: 1_000, folder: folder) == 3)
        let parts = try (1...3).map { try Data(contentsOf: folder.appendingPathComponent("part-\($0)")) }
        #expect(parts.map(\.count) == [1_000, 1_000, 500])
        #expect(parts.reduce(Data(), +) == original)
    }

    @Test func anEmptyFileOrPartSizeIsRefused() throws {
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data().write(to: film)
        #expect(throws: URLError.self) { try UploadPreparation.split(file: film, partSize: 1_000, folder: folder) }
        #expect(throws: URLError.self) { try UploadPreparation.split(file: film, partSize: 0, folder: folder) }
    }

    @Test func aBrokenFilmFailsAndCancellingItRemovesItsCopy() async throws {
        let queue = UploadQueue.shared
        defer { try? FileManager.default.removeItem(at: folder) }
        try Data("not a film".utf8).write(to: film)
        #expect(throws: APIError.self) { try queue.enqueue(localFileURLs: [film], albumId: "a1") }

        Session.shared.user = SessionUser(id: UUID().uuidString, name: "Ana", email: nil, avatarUrl: nil, familyId: "f1", role: "owner", locale: nil)
        defer { Session.shared.user = nil }
        #expect(throws: APIError.self) { try queue.enqueue(localFileURLs: [film], newAlbumName: "  ") }

        try queue.enqueue(localFileURLs: [film], albumId: "a1")
        let id = try #require(queue.jobs.last?.id)
        let copy = URL.applicationSupportDirectory.appendingPathComponent("Uploads/\(id.uuidString)/original.mp4")
        #expect(FileManager.default.fileExists(atPath: copy.path))
        try await until { queue.jobs.first { $0.id == id }?.error != nil }

        queue.cancel(id)
        try await until { queue.jobs.first { $0.id == id }?.phase == .cancelled }
        #expect(!FileManager.default.fileExists(atPath: copy.path))
    }

    private func until(_ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(60)
        while !condition() {
            try #require(Date() < deadline, "Took more than a minute")
            try await Task.sleep(for: .milliseconds(50))
        }
    }
}
