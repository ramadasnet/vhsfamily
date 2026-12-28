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
}

/// Answers the /stub/ paths inside the app, so nothing goes over the network.
private final class StubServer: URLProtocol {
    private static let me = """
    {"user":{"id":"u1","name":"Ana","email":null,"avatarUrl":null,"familyId":"f1","role":"owner","locale":"pt-BR"},
    "family":{"id":"f1","name":"Silva","plan":"premium","promoEndsAt":null,"createdAt":1780000000000},
    "limits":{"plan":"premium","maxAlbums":null,"maxVideos":null,"maxVideoBytes":5368709120,"includedStorageBytes":null,"includedAiCreations":10,"aiCreationsPeriod":"month"},
    "usage":{"albums":2,"videos":3,"storageBytes":1024,"aiCreations":0},"connectedProviders":["apple"]}
    """

    override class func canInit(with request: URLRequest) -> Bool { request.url?.path.hasPrefix("/stub/") == true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
        let (status, body) = if request.value(forHTTPHeaderField: "Authorization") != "Bearer secret" { (401, "{}") }
            else if request.url?.path == "/stub/me" { (200, Self.me) }
            else { (409, #"{"statusMessage":"Album limit reached"}"#) }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}
