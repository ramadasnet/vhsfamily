import Foundation
import Testing
@testable import VHSFamily

@MainActor
struct UploadTests {
    private let folder = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var film: URL { folder.appendingPathComponent("film.mp4") }

    init() throws { try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }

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
