import AuthenticationServices
import Observation
import SwiftUI

@MainActor @Observable
final class Session: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = Session()
    let api = APIClient()
    var user: SessionUser?
    var family: FamilyDTO?
    var restoring = true
    var signingIn = false
    var error: String?
    private var webSession: ASWebAuthenticationSession?

    override init() {
        super.init()
        api.token = TokenStore.read()
        api.onUnauthorized = { [weak self] in self?.signOut() }
    }

    func restore() async {
        defer { restoring = false }
        guard api.token != nil else { return }
        do {
            let me: MeResponse = try await api.request("/api/me")
            user = me.user
            family = me.family
            HolidayDetector.shared.signedIn()
        } catch { self.error = error.localizedDescription }
    }

    func updateFamily(_ updated: FamilyDTO) {
        family = updated
    }

    func signOut() {
        HolidayDetector.shared.signOut()
        TokenStore.clear()
        api.token = nil
        api.clearImages()
        AlbumMediaStore.shared.clear()
        user = nil
        family = nil
        UploadQueue.shared.credentialsChanged()
    }

    private func accept(_ response: AppTokenResponse) throws {
        try TokenStore.save(response.token)
        api.token = response.token
        user = response.user
        family = response.family
        HolidayDetector.shared.signedIn()
        if HolidayDetector.shared.homeName == nil { HolidayDetector.shared.requestHome() }
        error = nil
        UploadQueue.shared.credentialsChanged()
    }

    func apple(_ result: Result<ASAuthorization, Error>) {
        guard !signingIn else { return }
        switch result {
        case .success(let authorization):
            guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                  let data = credential.identityToken, let token = String(data: data, encoding: .utf8) else {
                error = String(localized: "Apple did not return an identity token.")
                return
            }
            let name = credential.fullName.map { PersonNameComponentsFormatter().string(from: $0) }
            Task {
                signingIn = true
                defer { signingIn = false }
                do {
                    struct Body: Encodable { let identityToken: String; let fullName: String? }
                    let response: AppTokenResponse = try await api.request("/api/auth/apple", method: "POST", body: JSONEncoder().encode(Body(identityToken: token, fullName: name)))
                    try accept(response)
                } catch { self.error = error.localizedDescription }
            }
        case .failure(let error):
            if (error as? ASAuthorizationError)?.code != .canceled { self.error = error.localizedDescription }
        }
    }

    func webSignIn() {
        guard !signingIn else { return }
        signingIn = true
        error = nil
        webSession = ASWebAuthenticationSession(url: api.baseURL.appending(path: "/auth/app"), callbackURLScheme: "vhsfamily") { [weak self] url, error in
            Task { @MainActor in
                guard let self else { return }
                defer { self.signingIn = false; self.webSession = nil }
                if let error {
                    if (error as? ASWebAuthenticationSessionError)?.code != .canceledLogin { self.error = error.localizedDescription }
                    return
                }
                do {
                    guard let url, url.scheme == "vhsfamily", url.host == "auth",
                          let code = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "code" })?.value else {
                        throw APIError.server(String(localized: "The sign-in callback was invalid."))
                    }
                    struct Body: Encodable { let code: String }
                    let response: AppTokenResponse = try await self.api.request("/api/auth/app/token", method: "POST", body: JSONEncoder().encode(Body(code: code)))
                    try self.accept(response)
                } catch { self.error = error.localizedDescription }
            }
        }
        webSession?.presentationContextProvider = self
        if webSession?.start() != true {
            signingIn = false
            error = String(localized: "Could not open sign-in.")
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }) else {
            preconditionFailure("Sign-in requires an active scene")
        }
        return scene.keyWindow ?? ASPresentationAnchor(windowScene: scene)
    }
}
