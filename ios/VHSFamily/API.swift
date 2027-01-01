import AVFoundation
import Foundation
import OSLog
import Security
import UIKit

struct SessionUser: Codable, Sendable {
    let id, name: String
    let email, avatarUrl: String?
    let familyId, role: String
    let locale: String?
}

struct FamilyDTO: Codable, Sendable {
    let id, name, plan: String
    let createdAt: Double
}

struct FamilyMemberDTO: Codable, Identifiable, Sendable {
    let id, name: String
    let email, avatarUrl: String?
    let role: String
    let createdAt: Double
}

struct FamilyInviteDTO: Codable, Identifiable, Sendable {
    let id, token: String
    let email: String?
    let url, invitedByName: String
    let expiresAt: Double
    let acceptedAt: Double?
    let createdAt: Double
    /// When the invitation email was sent; nil when only the link exists.
    let emailedAt: Double?
    /// Only in the answer to a new invite: "sent", "limited", or another reason the email didn't go out.
    let emailStatus: String?
}

struct FamilyDetailsResponse: Codable, Sendable {
    let family: FamilyDTO
    let members: [FamilyMemberDTO]
    let limits: PlanLimits
    let usage: PlanUsage
}

struct PlanLimits: Codable, Sendable {
    let plan: String
    let maxAlbums, maxVideos: Int?
    let maxVideoBytes: Double
    let includedStorageBytes: Double?
    let includedAiCreations: Int
    let aiCreationsPeriod: String
}

struct PlanUsage: Codable, Sendable {
    let albums, videos: Int
    let storageBytes: Double
    let aiCreations: Int
}

struct MeResponse: Codable, Sendable {
    let user: SessionUser
    let family: FamilyDTO
    let limits: PlanLimits
    let usage: PlanUsage
    let connectedProviders: [String]
}

struct AppTokenResponse: Codable, Sendable {
    let token: String
    let user: SessionUser
    let family: FamilyDTO
}

struct AlbumDTO: Codable, Identifiable, Hashable, Sendable {
    let id, name: String
    let description, coverUrl: String?
    let coverStatus: String
    let coverVideoCount, videoCount: Int
    let createdAt, updatedAt: Double
}

struct MediaLocation: Codable, Sendable {
    let latitude, longitude: Double
    let name, provider: String?
}

struct VideoDTO: Codable, Identifiable, Sendable {
    struct Progress: Codable, Sendable {
        let positionSec, durationSec: Double
        let completed: Bool
    }
    let id, albumId, albumName, title: String
    let description: String?
    let streamUrl: String
    let thumbnailUrl: String?
    let mimeType: String
    let sizeBytes: Double
    let durationSec: Double?
    let width, height: Int?
    let status: String
    let mediaType: String?
    let source: String
    let recordedAt: Double?
    let location: MediaLocation?
    let uploadedByName: String
    let createdAt: Double
    let progress: Progress?

    var isPhoto: Bool { mediaType == "photo" }
}

struct AlbumDetail: Codable, Sendable {
    let album: AlbumDTO
    let videos: [VideoDTO]
    let photos: [VideoDTO]

    var allMedia: [VideoDTO] { videos + photos }

    private enum CodingKeys: String, CodingKey {
        case album, videos, photos
    }

    init(album: AlbumDTO, videos: [VideoDTO], photos: [VideoDTO] = []) {
        self.album = album
        self.videos = videos
        self.photos = photos
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        album = try container.decode(AlbumDTO.self, forKey: .album)
        videos = try container.decode([VideoDTO].self, forKey: .videos)
        photos = try container.decodeIfPresent([VideoDTO].self, forKey: .photos) ?? []
    }
}

enum APIError: LocalizedError {
    case invalidURL, unauthorized, server(String), http(Int, String)
    /// The server names the reason, so the app can explain it in its own words.
    case refused(code: String, message: String)
    var errorDescription: String? {
        switch self {
        case .invalidURL: String(localized: "Enter a valid server URL.")
        case .unauthorized: String(localized: "Your session expired. Please sign in again.")
        case .server(let message): message
        case .http(_, let message), .refused(_, let message): message
        }
    }
}

@MainActor enum TokenStore {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.vhsfamily.app",
        kSecAttrAccount as String: "app-token"
    ]
    static func read() -> String? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
    static func save(_ token: String) throws {
        var attributes: [String: Any] = [kSecValueData as String: Data(token.utf8)]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            attributes.merge(query) { current, _ in current }
            attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            guard SecItemAdd(attributes as CFDictionary, nil) == errSecSuccess else {
                throw APIError.server(String(localized: "Could not securely save your sign-in."))
            }
        } else if status != errSecSuccess {
            throw APIError.server(String(localized: "Could not securely save your sign-in."))
        }
    }
    static func clear() { SecItemDelete(query as CFDictionary) }
}

@MainActor
final class APIClient {
    var token: String?
    var onUnauthorized: (() -> Void)?
    var baseURL: URL {
        #if DEBUG
        if let value = UserDefaults.standard.string(forKey: "serverURL"), let url = URL(string: value),
           ["http", "https"].contains(url.scheme), url.host != nil { return url }
        #endif
        return URL(string: "https://vhsfamily.com")!
    }
    private let images = NSCache<NSURL, UIImage>()

    func request<T: Decodable>(_ path: String, method: String = "GET", body: Data? = nil) async throws -> T {
        let data = try await data(from: baseURL.appending(path: path), method: method, body: body)
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// Sends a request whose response has no JSON body (such as 204 No Content).
    func send(_ path: String, method: String = "DELETE", body: Data? = nil) async throws {
        _ = try await data(from: baseURL.appending(path: path), method: method, body: body)
    }

    /// Downloads a same-origin media path with bearer auth into [destination] atomically and returns its size.
    /// That has to be the Content-Length or `expectedBytes`, when either is known, so a partial file never counts.
    @discardableResult
    func download(_ path: String, to destination: URL, expectedBytes: Int = 0) async throws -> Int {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL,
              url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port else {
            throw APIError.invalidURL
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 300
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let (tempURL, response) = try await URLSession.shared.download(for: request)
        defer { try? FileManager.default.removeItem(at: tempURL) }
        try Task.checkCancellation()
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if response.statusCode == 401 {
            onUnauthorized?()
            throw APIError.unauthorized
        }
        guard (200..<300).contains(response.statusCode) else {
            let bodyData = (try? Data(contentsOf: tempURL)) ?? Data()
            struct ServerError: Decodable { let statusMessage: String? }
            let message = (try? JSONDecoder().decode(ServerError.self, from: bodyData))?.statusMessage
            Logger(subsystem: "com.vhsfamily.app", category: "api").error("Media download failed: HTTP \(response.statusCode)")
            throw APIError.http(response.statusCode, message ?? String(localized: "Could not download all of this album's media. Check your connection and free space, then try again."))
        }
        let size = (try? tempURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard size > 0 else { throw URLError(.zeroByteResource) }
        let length = Int(response.expectedContentLength)
        guard size == length || size == expectedBytes || (length < 0 && expectedBytes <= 0) else { throw URLError(.networkConnectionLost) }
        try FileManager.default.createDirectory(at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
        let staged = destination.deletingLastPathComponent().appendingPathComponent("\(destination.lastPathComponent).tmp")
        try? FileManager.default.removeItem(at: staged)
        try FileManager.default.moveItem(at: tempURL, to: staged)
        do {
            if FileManager.default.fileExists(atPath: destination.path) {
                _ = try FileManager.default.replaceItemAt(destination, withItemAt: staged)
            } else {
                try FileManager.default.moveItem(at: staged, to: destination)
            }
        } catch {
            try? FileManager.default.removeItem(at: staged)
            throw error
        }
        return size
    }

    /// Sends a file as the request body, read from disk.
    func upload<T: Decodable>(_ file: URL, to path: String, query: [URLQueryItem], contentType: String) async throws -> T {
        var request = try authorized(baseURL.appending(path: path).appending(queryItems: query))
        request.httpMethod = "POST"
        request.timeoutInterval = 300
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        let (data, response) = try await URLSession.shared.upload(for: request, fromFile: file)
        return try JSONDecoder().decode(T.self, from: accepted(data, response))
    }

    private func data(from url: URL, method: String = "GET", body: Data? = nil) async throws -> Data {
        var request = try authorized(url)
        request.httpMethod = method
        request.httpBody = body
        request.timeoutInterval = 30
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let (data, response) = try await URLSession.shared.data(for: request)
        return try accepted(data, response)
    }

    private func authorized(_ url: URL) throws -> URLRequest {
        guard url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port else { throw APIError.invalidURL }
        var request = URLRequest(url: url)
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        // Texts from the server have to match the language of the screen they are shown on.
        if let language = Bundle.main.preferredLocalizations.first { request.setValue(language, forHTTPHeaderField: "Accept-Language") }
        return request
    }

    private func accepted(_ data: Data, _ response: URLResponse) throws -> Data {
        guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if response.statusCode == 401 {
            onUnauthorized?()
            throw APIError.unauthorized
        }
        guard (200..<300).contains(response.statusCode) else {
            struct ServerError: Decodable {
                struct Details: Decodable { let code: String? }
                let statusMessage: String?
                let data: Details?
            }
            let error = try? JSONDecoder().decode(ServerError.self, from: data)
            let message = error?.statusMessage ?? HTTPURLResponse.localizedString(forStatusCode: response.statusCode)
            if let code = error?.data?.code { throw APIError.refused(code: code, message: message) }
            throw APIError.http(response.statusCode, message)
        }
        return data
    }

    func image(_ path: String) async throws -> UIImage {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL else { throw APIError.invalidURL }
        if let cached = images.object(forKey: url as NSURL) { return cached }
        let bytes = try await data(from: url)
        guard let image = UIImage(data: bytes) else { throw URLError(.cannotDecodeContentData) }
        images.setObject(image, forKey: url as NSURL, cost: bytes.count)
        return image
    }

    /// Streams a same-origin media path with the bearer credential attached to every range request.
    func playerItem(_ path: String) throws -> AVPlayerItem {
        guard let url = URL(string: path, relativeTo: baseURL)?.absoluteURL,
              url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port else { throw APIError.invalidURL }
        guard let token else { throw APIError.unauthorized }
        let headers = ["Authorization": "Bearer \(token)"]
        return AVPlayerItem(asset: AVURLAsset(url: url, options: ["AVURLAssetHTTPHeaderFieldsKey": headers]))
    }

    func clearImages() { images.removeAllObjects() }
}
