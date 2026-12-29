import Foundation
import Testing
@testable import VHSFamily

@MainActor @Suite(.serialized)
struct APIClientTests {
    private let client = APIClient()

    init() {
        URLProtocol.registerClass(StubServer.self)
        client.token = "secret"
    }

    @Test func testsStayOffTheProductionServer() {
        #expect(client.baseURL.absoluteString == "http://127.0.0.1:9")
    }

    @Test func sendsTheTokenAndReadsTheAccount() async throws {
        let me: MeResponse = try await client.request("/stub/me")
        #expect(me.user.familyId == "f1")
        #expect(me.user.email == nil)
        #expect(me.limits.maxAlbums == nil)
        #expect(me.limits.maxVideoBytes == 5_368_709_120)
    }

    @Test func anExpiredSessionSignsOut() async {
        var signedOut = false
        client.onUnauthorized = { signedOut = true }
        client.token = "expired"
        await #expect { let _: MeResponse = try await client.request("/stub/me") } throws: {
            if case APIError.unauthorized = $0 { true } else { false }
        }
        #expect(signedOut)
    }

    @Test func showsTheReasonGivenByTheServer() async {
        await #expect { let _: MeResponse = try await client.request("/stub/full") } throws: {
            if case APIError.http(409, "Album limit reached") = $0 { true } else { false }
        }
    }

    @Test func theTokenNeverGoesToAnotherServer() async {
        await #expect { _ = try await client.image("http://localhost:9/stub/cover.jpg") } throws: {
            if case APIError.invalidURL = $0 { true } else { false }
        }
        #expect(throws: APIError.self) { try client.playerItem("http://localhost:9/stub/film.mp4") }
    }

    @Test func familySettingsAndNoContentDeletesWork() async throws {
        let details: FamilyDetailsResponse = try await client.request("/stub/family")
        #expect(details.family.name == "Silva")
        #expect(details.members.count == 2)
        #expect(details.usage.videos == 3)

        struct RenameBody: Encodable { let name: String }
        let updated: FamilyDTO = try await client.request("/stub/family", method: "PATCH", body: JSONEncoder().encode(RenameBody(name: "Ramadas")))
        #expect(updated.name == "Ramadas")

        let invites: [FamilyInviteDTO] = try await client.request("/stub/family/invites")
        #expect(invites.count == 1)
        #expect(invites[0].url == "https://vhsfamily.com/invite/tok")

        try await client.send("/stub/family/invites/i1", method: "DELETE")
        try await client.send("/stub/family/members/u2", method: "DELETE")
    }

    @Test func albumDetailDecodesVideosAndPhotosAndMissingMediaDownloads() async throws {
        let detail: AlbumDetail = try await client.request("/stub/album")
        #expect(detail.videos.count == 1)
        #expect(detail.photos.count == 1)
        #expect(detail.photos[0].isPhoto)
        #expect(!detail.videos[0].isPhoto)

        let dir = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AlbumMediaStore(
            downloadDir: dir.appendingPathComponent("downloads"),
            indexFile: dir.appendingPathComponent("index.json")
        )
        let before = await store.resolve(detail.allMedia)
        #expect(before.onDeviceCount == 0)
        #expect(before.missingCount == 2)

        var lastCompleted = 0
        try await store.downloadMissing(before.missing, api: client) { completed, total, _ in
            #expect(total == 2)
            lastCompleted = completed
        }
        #expect(lastCompleted == 2)

        let after = await store.resolve(detail.allMedia)
        #expect(after.onDeviceCount == 2)
        #expect(after.missingCount == 0)

        store.clear()
        #expect(await store.resolve(detail.allMedia).missingCount == 2)
    }

    @Test func aPartialDownloadStaysMissing() async throws {
        let detail: AlbumDetail = try await client.request("/stub/bigger-album")
        let dir = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AlbumMediaStore(downloadDir: dir.appendingPathComponent("downloads"), indexFile: dir.appendingPathComponent("index.json"))
        await #expect(throws: URLError.self) { try await store.downloadMissing(detail.allMedia, api: client) }
        #expect(await store.resolve(detail.allMedia).missingCount == 2)
    }

    @Test func aPartialFileFromAnEarlierVersionIsDownloadedAgain() async throws {
        let detail: AlbumDetail = try await client.request("/stub/album")
        let dir = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AlbumMediaStore(downloadDir: dir.appendingPathComponent("downloads"), indexFile: dir.appendingPathComponent("index.json"))
        let file = store.targetFile(for: detail.videos[0])
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data("binary".utf8).write(to: file)
        #expect(await store.resolve(detail.videos).missingCount == 1)
        try await store.downloadMissing(detail.videos, api: client)
        #expect(await store.resolve(detail.videos).onDeviceCount == 1)
        #expect(try Data(contentsOf: file) == Data("binary-media-bytes".utf8))
    }

    @Test func aWholeFileCountsWhenTheSizeOnRecordIsWrong() async throws {
        let detail: AlbumDetail = try await client.request("/stub/old-album")
        let dir = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = AlbumMediaStore(downloadDir: dir.appendingPathComponent("downloads"), indexFile: dir.appendingPathComponent("index.json"))
        try await store.downloadMissing(detail.allMedia, api: client)
        #expect(await store.resolve(detail.allMedia).onDeviceCount == 2)
    }

    @Test func aFailedDownloadShowsOurOwnText() async {
        let file = URL.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        var text = ""
        do { try await client.download("/stub/broken.mp4", to: file) } catch { text = MovieCreation.message(for: error, fallback: "fallback") }
        #expect(text == String(localized: "Could not download all of this album's media. Check your connection and free space, then try again."))
        #expect(MovieCreation.message(for: URLError(.networkConnectionLost), fallback: "fallback") == "fallback")
    }
}

/// Answers the /stub/ paths inside the app, so nothing goes over the network.
private final class StubServer: URLProtocol {
    private static let me = """
    {"user":{"id":"u1","name":"Ana","email":null,"avatarUrl":null,"familyId":"f1","role":"owner","locale":"pt-BR"},
    "family":{"id":"f1","name":"Silva","plan":"premium","promoEndsAt":null,"createdAt":1780000000000},
    "limits":{"plan":"premium","maxAlbums":null,"maxVideos":null,"maxVideoBytes":5368709120,"includedStorageBytes":null,"includedAiCreations":10,"aiCreationsPeriod":"month"},
    "usage":{"albums":2,"videos":3,"storageBytes":1024,"aiCreations":0},"connectedProviders":["apple"]}
    """
    private static let family = """
    {"family":{"id":"f1","name":"Silva","plan":"premium","createdAt":1780000000000},
    "members":[{"id":"u1","name":"Ana","email":"ana@example.com","avatarUrl":null,"role":"owner","createdAt":1780000000000},{"id":"u2","name":"Igor","email":"igor@example.com","avatarUrl":null,"role":"member","createdAt":1780000000000}],
    "limits":{"plan":"premium","maxAlbums":null,"maxVideos":null,"maxVideoBytes":5368709120,"includedStorageBytes":null,"includedAiCreations":10,"aiCreationsPeriod":"month"},
    "usage":{"albums":2,"videos":3,"storageBytes":1024,"aiCreations":0}}
    """
    private static let renamed = """
    {"id":"f1","name":"Ramadas","plan":"premium","createdAt":1780000000000}
    """
    private static let invites = """
    [{"id":"i1","token":"tok","email":"mom@example.com","url":"https://vhsfamily.com/invite/tok","invitedByName":"Ana","expiresAt":1800000000000,"acceptedAt":null,"createdAt":1780000000000}]
    """
    private static let album = """
    {"album":{"id":"a1","name":"Lisbon","description":null,"coverUrl":null,"coverStatus":"none","coverVideoCount":0,"videoCount":1,"createdAt":1780000000000,"updatedAt":1780000000000},
    "videos":[{"id":"v1","albumId":"a1","albumName":"Lisbon","title":"Tram","description":null,"streamUrl":"/stub/media/v1.mp4","thumbnailUrl":null,"mimeType":"video/mp4","sizeBytes":18,"durationSec":5,"width":1920,"height":1080,"status":"ready","mediaType":"video","source":"apple_photos","recordedAt":1780000000000,"location":{"latitude":38.72,"longitude":-9.14,"name":"Lisbon","provider":null},"uploadedByName":"Ana","createdAt":1780000000000}],
    "photos":[{"id":"p1","albumId":"a1","albumName":"Lisbon","title":"Sunset","description":null,"streamUrl":"/stub/media/p1.jpg","thumbnailUrl":null,"mimeType":"image/jpeg","sizeBytes":18,"durationSec":null,"width":4032,"height":3024,"status":"ready","mediaType":"photo","source":"apple_photos","recordedAt":1780000000000,"location":null,"uploadedByName":"Ana","createdAt":1780000000000}]}
    """

    /// The "name" a JSON request sends. URLSession hands the body to a protocol as a stream.
    private static func name(in request: URLRequest) -> String? {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 1024)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { body.append(contentsOf: buffer[..<count]) }
        }
        return (try? JSONDecoder().decode([String: String].self, from: body))?["name"]
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path.hasPrefix("/stub/") == true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let path = request.url?.path ?? ""
        let method = request.httpMethod ?? "GET"
        let (status, body): (Int, String) = if request.value(forHTTPHeaderField: "Authorization") != "Bearer secret" { (401, "{}") }
            else if path == "/stub/me" { (200, Self.me) }
            else if path == "/stub/family" && method == "GET" { (200, Self.family) }
            else if path == "/stub/family" && method == "PATCH" && Self.name(in: request) == "Ramadas" { (200, Self.renamed) }
            else if path == "/stub/family/invites" && method == "GET" { (200, Self.invites) }
            else if method == "DELETE" && ["/stub/family/invites/i1", "/stub/family/members/u2"].contains(path) { (204, "") }
            else if path == "/stub/album" { (200, Self.album) }
            else if path == "/stub/bigger-album" { (200, Self.album.replacingOccurrences(of: "\"sizeBytes\":18", with: "\"sizeBytes\":99")) }
            else if path == "/stub/old-album" { (200, Self.album.replacingOccurrences(of: "\"sizeBytes\":18", with: "\"sizeBytes\":99").replacingOccurrences(of: "/stub/media/", with: "/stub/sized/")) }
            else if path == "/stub/broken.mp4" { (502, "<html>Bad gateway</html>") }
            else if path.hasPrefix("/stub/media/") || path.hasPrefix("/stub/sized/") { (200, "binary-media-bytes") }
            else { (409, #"{"statusMessage":"Album limit reached"}"#) }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: path.hasPrefix("/stub/sized/") ? ["Content-Length": "\(body.utf8.count)"] : nil)!, cacheStoragePolicy: .notAllowed)
        if !body.isEmpty { client?.urlProtocol(self, didLoad: Data(body.utf8)) }
        client?.urlProtocolDidFinishLoading(self)
    }
}
