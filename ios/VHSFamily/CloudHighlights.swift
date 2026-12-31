import Foundation
import Observation
import OSLog
import UniformTypeIdentifiers

struct MusicChoice: Codable, Hashable, Sendable {
    /// "track" for the app's own music, "upload" for the member's.
    let kind, id: String
}

struct MusicItem: Decodable, Sendable {
    let kind, id, title: String
    let seconds: Double
    let url: String
    let artist: String?
    let mood: MovieMood?

    var choice: MusicChoice { MusicChoice(kind: kind, id: id) }
}

struct MusicLibrary: Decodable, Sendable {
    struct Upload: Decodable, Sendable {
        let available: Bool
        let types: [String]
        let maxBytes, minSeconds, maxSeconds: Double
        let maxFiles: Int
    }
    let tracks: [MusicItem]
    var uploads: [MusicItem]
    let upload: Upload
}

/// A film of an album made on the server. Only the member who started it sees it until it is saved.
struct CloudFilm: Decodable, Identifiable, Sendable {
    struct Scene: Decodable, Identifiable, Sendable { let id, mediaId: String }
    let id, state: String
    let progress: Double
    let mood: MovieMood
    let portrait: Bool
    let music: MusicChoice?
    let title, subtitle: String?
    let scenes: [Scene]
    /// While a film is being changed, these are still the previous one.
    let filmUrl, posterUrl: String?
    let skipped: Int
    let error: String?
    let editsLeft: Int
    let expiresAt: Double?

    var making: Bool { ["queued", "looking", "choosing", "rendering"].contains(state) }
}

struct AlbumHighlights: Decodable, Sendable {
    struct Cloud: Decodable, Sendable {
        struct Limits: Decodable, Sendable { let films: Int }
        /// `given` is only about the wording with this `version`; `stored` is true while any consent is kept.
        struct Consent: Decodable, Sendable {
            let version: String
            let given, stored, ai: Bool
        }
        let available, needsPremium: Bool
        let filmsLeft: Int
        let limits: Limits
        let consent: Consent
    }
    let cloud: Cloud
    let films: [CloudFilm]
}

/// The wording to agree to, in the app's language. It comes from the server together with its version, so what is recorded is what was shown.
struct ConsentText: Decodable, Sendable {
    struct Section: Decodable, Sendable { let title, text: String }
    struct AI: Decodable, Sendable {
        let title, label, intro: String
        let uses, details: [String]
    }
    let version, title, intro: String
    let sections: [Section]
    let people: String
    let ai: AI?
    let policy, policyUrl: String
}

struct NewCloudFilm: Sendable {
    let mood: MovieMood
    let seconds: Int
    let title: String
    let music: MusicChoice?
}

struct CloudFilmChange: Encodable, Sendable {
    struct Scene: Encodable, Sendable { let id: String }
    let mood: MovieMood
    let title, subtitle: String
    let music: MusicChoice?
    let scenes: [Scene]

    private enum CodingKeys: String, CodingKey { case mood, title, subtitle, music, scenes }
    func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(mood, forKey: .mood)
        try container.encode(title, forKey: .title)
        try container.encode(subtitle, forKey: .subtitle)
        // Sent as null when there is none: a missing field would keep the music the film has.
        try container.encode(music, forKey: .music)
        try container.encode(scenes, forKey: .scenes)
    }
}

/// The films of one album that are made in the cloud. The server makes them, so nothing is lost when the app closes.
@MainActor @Observable
final class CloudHighlights {
    @ObservationIgnored let api: APIClient
    @ObservationIgnored private let albumID: String
    private(set) var cloud: AlbumHighlights.Cloud?
    /// Films there is something to do with.
    private(set) var films: [CloudFilm] = []
    /// The last look at the films failed; what is shown is what was known before.
    private(set) var stale = false
    /// The album is gone, or this server doesn't make films. Asking again would give the same answer.
    @ObservationIgnored private(set) var missing = false
    private(set) var pending = false
    private(set) var music: MusicLibrary?
    private(set) var musicFailed = false
    /// Set when the server wants the member to agree (again) before it goes on.
    private(set) var needsConsent = false
    var error: String?
    var notice: String?
    @ObservationIgnored private var known: Set<String> = []
    /// Sent again when a request is repeated, so a lost answer doesn't lead to a second film.
    @ObservationIgnored private var requestKey = UUID().uuidString
    /// Counts looks and changes, so an answer that was overtaken by a newer one is ignored.
    @ObservationIgnored private var turn = 0

    init(albumID: String, api: APIClient) {
        self.albumID = albumID
        self.api = api
    }

    var loaded: Bool { cloud != nil }
    var making: Bool { films.contains(where: \.making) }
    /// Films made earlier and a stored consent stay within reach when the feature is switched off.
    var offered: Bool { cloud.map { $0.available || $0.consent.stored || !films.isEmpty } ?? false }

    /// Follows the films for as long as the screen is open.
    func watch() async {
        while !Task.isCancelled {
            if !missing, !loaded || making || stale { await refresh() }
            try? await Task.sleep(for: .seconds(5))
        }
    }

    func refresh() async {
        turn += 1
        let mine = turn
        do {
            let current: AlbumHighlights = try await api.request("/api/albums/\(albumID)/highlights")
            guard mine == turn else { return }
            show(current)
        } catch {
            guard mine == turn, !Task.isCancelled else { return }
            if case APIError.http(404, _) = error {
                missing = true
                cloud = nil
                films = []
            }
            stale = !missing
        }
    }

    private func show(_ current: AlbumHighlights) {
        let ids = Set(current.films.map(\.id))
        // The film the last request asked for is there. The next request is for another one.
        if loaded, !ids.isSubset(of: known) { requestKey = UUID().uuidString }
        known = ids
        // A failed film only matters until the next one.
        films = current.films.enumerated().filter { $1.making || $1.state == "ready" || ($1.state == "failed" && $0 == 0) }.map(\.element)
        cloud = current.cloud
        missing = false
        stale = false
    }

    /// Shows the server's answer about a film at once, also when the look that follows fails.
    private func show(_ film: CloudFilm) {
        turn += 1
        if let index = films.firstIndex(where: { $0.id == film.id }) { films[index] = film }
        else { films.insert(film, at: 0) }
    }

    /// Runs one action at a time. Returns whether it worked; otherwise `error` says why.
    @discardableResult
    private func act(_ work: () async throws -> Void) async -> Bool {
        guard !pending else { return false }
        pending = true
        defer { pending = false }
        error = nil
        notice = nil
        needsConsent = false
        do {
            try await work()
            await refresh()
            return true
        } catch {
            await refresh()
            self.error = Self.message(for: error)
            if case APIError.refused(let code, _) = error { needsConsent = code == "consent_required" || code == "consent_outdated" }
            return false
        }
    }

    // MARK: Films

    func start(_ film: NewCloudFilm) async -> Bool {
        struct Body: Encodable {
            let requestKey: String
            let mood: MovieMood
            let seconds: Int
            let title: String?
            let music: MusicChoice?
        }
        return await act {
            let title = film.title.trimmingCharacters(in: .whitespacesAndNewlines)
            let body = Body(requestKey: requestKey, mood: film.mood, seconds: film.seconds, title: title.isEmpty ? nil : title, music: film.music)
            show(try await api.request("/api/albums/\(albumID)/highlights", method: "POST", body: JSONEncoder().encode(body)) as CloudFilm)
            requestKey = UUID().uuidString
        }
    }

    func change(_ film: CloudFilm, _ change: CloudFilmChange) async -> Bool {
        await act { show(try await api.request("/api/highlights/\(film.id)/edit", method: "POST", body: JSONEncoder().encode(change)) as CloudFilm) }
    }

    func stop(_ film: CloudFilm) async {
        await act { try await api.send("/api/highlights/\(film.id)/cancel", method: "POST") }
    }

    func remove(_ film: CloudFilm) async {
        await act { try await api.send("/api/highlights/\(film.id)") }
    }

    /// Puts the film in the album, where it is a video like any other.
    @discardableResult
    func save(_ film: CloudFilm) async -> Bool {
        await act {
            try await api.send("/api/highlights/\(film.id)/save", method: "POST")
            notice = String(localized: "The film is saved. Your whole family can now see it in this album.")
        }
    }

    func saveToPhotos(_ film: CloudFilm) async {
        guard let path = film.filmUrl else { return }
        await act {
            let file = URL.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).mp4")
            defer { try? FileManager.default.removeItem(at: file) }
            try await api.download(path, to: file)
            try await MovieCreation.saveToPhotos(file)
            notice = String(localized: "Saved to Photos")
        }
    }

    // MARK: Consent

    func consentText() async throws -> ConsentText { try await api.request("/api/highlights/consent") }

    /// The choices made for exactly this wording. Any other has to be read and agreed to again.
    func consent(to text: ConsentText) -> AlbumHighlights.Cloud.Consent? {
        cloud.map(\.consent).flatMap { $0.given && $0.version == text.version ? $0 : nil }
    }

    func agree(to version: String, ai: Bool) async -> Bool {
        struct Body: Encodable { let version: String; let ai: Bool }
        return await act {
            try await api.send("/api/highlights/consent", method: "PUT", body: JSONEncoder().encode(Body(version: version, ai: ai)))
            notice = String(localized: "Your choices are saved.")
        }
    }

    func withdraw() async -> Bool {
        await act {
            try await api.send("/api/highlights/consent")
            notice = String(localized: "You've withdrawn your consent. We'll ask again if you make another film.")
        }
    }

    // MARK: Music

    /// A new film starts with a track that suits its mood, until the member chooses something.
    func suggestedMusic(for mood: MovieMood) -> MusicChoice? { music?.tracks.first { $0.mood == mood }?.choice }

    func item(_ choice: MusicChoice) -> MusicItem? { ((music?.tracks ?? []) + (music?.uploads ?? [])).first { $0.choice == choice } }

    func loadMusic() async {
        musicFailed = false
        do { music = try await api.request("/api/music") }
        catch { if !Task.isCancelled { musicFailed = true } }
    }

    /// Throws an error whose `message(for:)` can be shown.
    func uploadMusic(_ file: URL) async throws -> MusicItem {
        let scoped = file.startAccessingSecurityScopedResource()
        defer { if scoped { file.stopAccessingSecurityScopedResource() } }
        let values = try file.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
        if let size = values.fileSize, let limit = music?.upload.maxBytes, Double(size) > limit { throw APIError.refused(code: "music_too_large", message: "") }
        let query = [URLQueryItem(name: "title", value: file.lastPathComponent), URLQueryItem(name: "rights", value: "true")]
        let added: MusicItem = try await api.upload(file, to: "/api/music", query: query, contentType: values.contentType?.preferredMIMEType ?? "application/octet-stream")
        music?.uploads.append(added)
        return added
    }

    func deleteMusic(_ item: MusicItem) async throws {
        try await api.send("/api/music/upload/\(item.id)")
        music?.uploads.removeAll { $0.id == item.id }
    }

    // MARK: Words

    /// Explains why a request failed. The server's own text is never shown.
    static func message(for error: any Error) -> String {
        switch error {
        case APIError.unauthorized, APIError.server: return error.localizedDescription
        case APIError.refused(let code, _): return problem(code)
        default:
            Logger(subsystem: "com.vhsfamily.app", category: "highlights").error("Cloud film request failed: \(String(describing: error))")
            return problem("")
        }
    }

    private static func problem(_ code: String) -> String {
        switch code {
        case "highlights_off": String(localized: "Making films in the cloud isn't available right now.")
        case "premium_required": String(localized: "Making films in the cloud is part of Premium.")
        case "consent_outdated": String(localized: "This text has changed. Please read it again before you agree.")
        case "consent_required": String(localized: "Please read this and agree before we make your film.")
        case "highlight_limit": String(localized: "You've used up what's included for this film or album this month.")
        case "highlight_budget": String(localized: "No more films can be made in the cloud this month. You can still make one on this device.")
        case "highlight_busy": String(localized: "Many films are being made right now. Please try again in a few minutes.")
        case "highlight_running": String(localized: "A film of this album is already being made.")
        case "highlight_not_ready": String(localized: "This film can't be changed or saved right now.")
        case "highlight_not_running": String(localized: "This film isn't being made any more.")
        case "unknown_scene": String(localized: "Some of these moments are no longer in the film. Close this window and try again.")
        case "album_empty": String(localized: "Add photos or videos to this album first.")
        case "music_unavailable": String(localized: "This music isn't available any more. Choose another track.")
        case "music_too_large": String(localized: "This file is too large.")
        case "music_limit": String(localized: "You've reached the number of tracks you can keep. Delete one first.")
        case "music_length": String(localized: "This track is too short or too long.")
        case "music_unreadable": String(localized: "We can't use this file. Choose an MP3, M4A, WAV or FLAC file without copy protection.")
        default: String(localized: "That didn't work. Check your connection and try again.")
        }
    }

    /// Why a film, or the last change to it, stopped.
    static func reason(_ error: String?) -> String {
        switch error {
        case "no_moments": String(localized: "We found nothing we can use in this album. Add more photos and videos, then try again.")
        case "budget": String(localized: "This album takes more work than one film allows. Try an album with fewer or shorter videos.")
        case "music": String(localized: "The music you chose can't be played. Choose another track.")
        default: String(localized: "Something went wrong on our side. Please try again.")
        }
    }
}
