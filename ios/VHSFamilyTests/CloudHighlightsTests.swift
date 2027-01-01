import Foundation
import Testing
import UniformTypeIdentifiers
@testable import VHSFamily

@MainActor @Suite(.serialized)
struct CloudHighlightsTests {
    private let model: CloudHighlights

    init() {
        URLProtocol.registerClass(CloudServer.self)
        CloudServer.reset()
        let api = APIClient()
        api.token = "secret"
        model = CloudHighlights(albumID: "a1", api: api)
    }

    @Test func nothingIsOfferedWhileTheFeatureIsOff() async {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.off)
        await model.refresh()
        #expect(model.loaded)
        #expect(!model.offered)
    }

    @Test func aStoredConsentCanBeWithdrawnWhileTheFeatureIsOff() async {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.off.replacingOccurrences(of: "\"stored\":false", with: "\"stored\":true"))
        CloudServer.answer("DELETE /api/highlights/consent", "", status: 204)
        await model.refresh()
        #expect(model.offered)
        #expect(await model.withdraw())
    }

    @Test func anUnreachableServerOffersNothing() async {
        await model.refresh()
        #expect(model.stale)
        #expect(!model.offered)
    }

    @Test func aMissingAlbumIsNotAskedForAgain() async {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        await model.refresh()
        #expect(model.offered)
        CloudServer.answer("GET /api/albums/a1/highlights", "{}", status: 404)
        await model.refresh()
        #expect(model.missing)
        #expect(!model.stale)
        #expect(!model.offered)
    }

    @Test func startsAFilmAndShowsItEvenWhenTheNextLookFails() async throws {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        await model.refresh()
        CloudServer.answer("GET /api/albums/a1/highlights", "{}", status: 500)
        CloudServer.answer("POST /api/albums/a1/highlights", CloudServer.film(state: "queued"), status: 202)
        #expect(await model.start(NewCloudFilm(mood: .calm, seconds: 60, title: "  ", music: MusicChoice(kind: "track", id: "t1"))))
        #expect(model.making)
        #expect(model.films.map(\.id) == ["f1"])
        let body = try CloudServer.body("POST /api/albums/a1/highlights")
        #expect(body["mood"] as? String == "calm")
        #expect(body["seconds"] as? Int == 60)
        #expect(body["title"] == nil)
        #expect((body["requestKey"] as? String)?.count == 36)
        #expect(body["music"] as? [String: String] == ["kind": "track", "id": "t1"])
    }

    @Test func aRepeatedRequestKeepsItsKeyUntilItsFilmIsSeen() async throws {
        let film = NewCloudFilm(mood: .warm, seconds: 30, title: "", music: nil)
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        await model.refresh()
        CloudServer.answer("POST /api/albums/a1/highlights", "{}", status: 502)
        #expect(await !model.start(film))
        let first = try CloudServer.body("POST /api/albums/a1/highlights")["requestKey"] as? String
        // The film was made after all, and a look shows it.
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on(films: CloudServer.film(state: "saved")))
        #expect(await !model.start(film))
        #expect(try CloudServer.body("POST /api/albums/a1/highlights")["requestKey"] as? String == first)
        #expect(await !model.start(film))
        #expect(try CloudServer.body("POST /api/albums/a1/highlights")["requestKey"] as? String != first)
    }

    @Test func removingTheMusicOfAFilmIsSentAsNull() throws {
        let change = CloudFilmChange(mood: .upbeat, title: "Rome", subtitle: "", music: nil, scenes: [.init(id: "s2")])
        let body = try #require(JSONSerialization.jsonObject(with: JSONEncoder().encode(change)) as? [String: Any])
        #expect(body["music"] is NSNull)
        #expect((body["scenes"] as? [[String: String]]) == [["id": "s2"]])
    }

    @Test func refusalsAreExplainedInOurOwnWords() async {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        CloudServer.answer("POST /api/albums/a1/highlights", #"{"statusMessage":"raw text","data":{"code":"highlight_budget"}}"#, status: 503)
        #expect(await !model.start(NewCloudFilm(mood: .warm, seconds: 30, title: "", music: nil)))
        #expect(model.error == String(localized: "No more films can be made in the cloud this month. You can still make one on this device."))
        #expect(!model.needsConsent)
        #expect(CloudHighlights.message(for: APIError.http(500, "raw text")) == String(localized: "That didn't work. Check your connection and try again."))
        #expect(CloudHighlights.message(for: APIError.refused(code: "brand_new", message: "raw text")) == String(localized: "That didn't work. Check your connection and try again."))
    }

    @Test func outdatedWordingAsksAgainWithTheVersionThatWasShown() async throws {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        CloudServer.answer("GET /api/highlights/consent", CloudServer.consent)
        let text = try await model.consentText()
        #expect(text.version == "7+title")
        #expect(text.ai?.uses == ["write a title"])
        CloudServer.answer("PUT /api/highlights/consent", #"{"data":{"code":"consent_outdated"}}"#, status: 409)
        #expect(await !model.agree(to: text.version, ai: true))
        #expect(model.needsConsent)
        #expect(try CloudServer.body("PUT /api/highlights/consent")["version"] as? String == "7+title")
        #expect(["en", "pt-BR"].contains(CloudServer.language))
    }

    @Test func earlierChoicesOnlyCountForTheWordingTheyWereMadeFor() async throws {
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on())
        await model.refresh()
        CloudServer.answer("GET /api/highlights/consent", CloudServer.consent)
        let agreed = try await model.consentText()
        #expect(model.consent(to: agreed)?.given == true)
        // The wording changed after the album was opened.
        CloudServer.answer("GET /api/highlights/consent", CloudServer.consent.replacingOccurrences(of: "7+title", with: "8+title"))
        let changed = try await model.consentText()
        #expect(model.consent(to: changed) == nil)
    }

    @Test func onlyFilmsWithSomethingToDoAreShown() async {
        let films = [CloudServer.film(id: "f3", state: "ready"), CloudServer.film(id: "f2", state: "failed"), CloudServer.film(id: "f1", state: "saved")].joined(separator: ",")
        CloudServer.answer("GET /api/albums/a1/highlights", CloudServer.on(films: films))
        await model.refresh()
        #expect(model.films.map(\.id) == ["f3"])
    }

    @Test func musicIsSuggestedUploadedAndDeleted() async throws {
        CloudServer.answer("GET /api/music", CloudServer.music)
        await model.loadMusic()
        #expect(model.suggestedMusic(for: .calm) == MusicChoice(kind: "track", id: "t2"))

        let file = URL.temporaryDirectory.appendingPathComponent("Our song.mp3")
        // A URL remembers the size it saw, so the large file is another one.
        let large = URL.temporaryDirectory.appendingPathComponent("Our concert.mp3")
        defer { for used in [file, large] { try? FileManager.default.removeItem(at: used) } }
        try Data(repeating: 1, count: 200).write(to: large)
        await #expect { _ = try await model.uploadMusic(large) } throws: { if case APIError.refused("music_too_large", _) = $0 { true } else { false } }

        try Data(repeating: 1, count: 50).write(to: file)
        CloudServer.answer("POST /api/music", #"{"kind":"upload","id":"u1","title":"Our song","seconds":42,"url":"/api/music/upload/u1/file","sizeBytes":50,"createdAt":1}"#, status: 201)
        let added = try await model.uploadMusic(file)
        #expect(CloudServer.query["title"] == "Our song.mp3")
        #expect(CloudServer.query["rights"] == "true")
        #expect(model.item(added.choice)?.title == "Our song")

        CloudServer.answer("DELETE /api/music/upload/u1", "", status: 204)
        try await model.deleteMusic(added)
        #expect(model.item(added.choice) == nil)
    }

    @Test func everyKindOfMusicTheServerAcceptsCanBePicked() {
        for (type, name) in ["audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/wav": "wav", "audio/flac": "flac"] {
            let accepted = UTType(mimeType: type)
            #expect(accepted?.isDynamic == false, "\(type)")
            #expect(accepted.map { UTType(filenameExtension: name)?.conforms(to: $0) == true } == true, "\(name)")
        }
    }
}

/// Answers the paths of the real API inside the app, so nothing goes over the network. What has no answer is a 503.
private final class CloudServer: URLProtocol {
    nonisolated(unsafe) private static var answers: [String: (Int, String)] = [:]
    nonisolated(unsafe) private static var bodies: [String: Data] = [:]
    nonisolated(unsafe) static var query: [String: String] = [:]
    nonisolated(unsafe) static var language = ""
    private static let lock = NSLock()

    static let off = #"{"cloud":{"available":false,"needsPremium":false,"filmsLeft":0,"limits":{"films":0,"edits":0,"draftDays":0},"consent":{"version":"","given":false,"stored":false,"ai":false,"steps":[]}},"films":[]}"#
    static let consent = #"{"version":"7+title","title":"Before","intro":"Hello","sections":[{"title":"What","text":"This"}],"people":"I may","ai":{"title":"Optional","label":"Yes","intro":"It's used to:","uses":["write a title"],"details":["Stills"]},"policy":"Policy","policyUrl":"/privacy"}"#
    static let music = #"{"tracks":[{"kind":"track","id":"t1","title":"Picnic","artist":"A","mood":"warm","seconds":187,"url":"/api/music/track/t1/file","source":"x"},{"kind":"track","id":"t2","title":"Breeze","artist":"B","mood":"calm","seconds":198,"url":"/api/music/track/t2/file","source":"x"}],"uploads":[],"upload":{"available":true,"types":["audio/mpeg"],"maxBytes":100,"minSeconds":15,"maxSeconds":600,"maxFiles":10}}"#
    static func on(films: String = "") -> String {
        #"{"cloud":{"available":true,"needsPremium":false,"filmsLeft":1,"limits":{"films":1,"edits":1,"draftDays":30},"consent":{"version":"7+title","given":true,"stored":true,"ai":false,"steps":["title"]}},"films":["# + films + "]}"
    }
    static func film(id: String = "f1", state: String) -> String {
        #"{"id":"\#(id)","albumId":"a1","state":"\#(state)","progress":0.5,"mood":"warm","seconds":60,"portrait":false,"music":null,"title":null,"subtitle":null,"scenes":[{"id":"s1","mediaId":"v1","mediaType":"video","startSec":0,"seconds":3,"caption":""}],"filmUrl":null,"posterUrl":null,"filmBytes":null,"filmSeconds":null,"skipped":0,"error":null,"editsLeft":0,"expiresAt":null,"savedVideoId":null,"createdAt":1,"updatedAt":1}"#
    }

    static func reset() { lock.withLock { answers = [:]; bodies = [:]; query = [:]; language = "" } }
    static func answer(_ request: String, _ body: String, status: Int = 200) { lock.withLock { answers[request] = (status, body) } }
    static func body(_ request: String) throws -> [String: Any] {
        try #require(JSONSerialization.jsonObject(with: lock.withLock { bodies[request] ?? Data() }) as? [String: Any])
    }

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path.hasPrefix("/api/") == true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let name = "\(request.httpMethod ?? "GET") \(request.url!.path)"
        var sent = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            defer { stream.close() }
            var buffer = [UInt8](repeating: 0, count: 1024)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { sent.append(contentsOf: buffer[..<count]) }
        }
        let (status, body) = Self.lock.withLock {
            Self.bodies[name] = sent
            Self.language = request.value(forHTTPHeaderField: "Accept-Language") ?? ""
            for item in URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? [] { Self.query[item.name] = item.value }
            return Self.answers[name] ?? (503, "{}")
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        if !body.isEmpty { client?.urlProtocol(self, didLoad: Data(body.utf8)) }
        client?.urlProtocolDidFinishLoading(self)
    }
}
