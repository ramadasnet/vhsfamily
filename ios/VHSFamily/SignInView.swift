import AuthenticationServices
import SwiftUI

struct SignInView: View {
    @Environment(Session.self) private var session
    @State private var settings = false
    @State private var nativeApple = false
    var body: some View {
        NavigationStack {
            ZStack {
                CinemaBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 26) {
                        HStack(spacing: 7) {
                            Circle().fill(Color.brand).frame(width: 7, height: 7)
                            Text("FAMILY ARCHIVE").font(.system(.caption2, design: .monospaced).bold()).tracking(3).foregroundStyle(Color.tape)
                            Spacer()
                            Text("EST. ALWAYS").font(.system(.caption2, design: .monospaced)).foregroundStyle(.secondary)
                        }
                        TapeArtwork(large: true)
                            .frame(height: 224).clipShape(RoundedRectangle(cornerRadius: 26))
                            .rotationEffect(.degrees(-4)).padding(.vertical, 24)
                            .overlay(alignment: .bottomTrailing) {
                                Text("PLAY IT BACK.").font(.system(.caption, design: .monospaced).bold()).tracking(2)
                                    .padding(12).foregroundStyle(.black).background(Color.tape).rotationEffect(.degrees(3))
                            }
                        VStack(alignment: .leading, spacing: 12) {
                            HStack(alignment: .firstTextBaseline, spacing: 0) {
                                Text("VHS").font(.system(size: 46, weight: .black, design: .rounded)).foregroundStyle(Color.brand)
                                Text(verbatim: " family").font(.system(size: 38, weight: .light, design: .rounded)).foregroundStyle(.white)
                            }
                            Text("Some things\nare worth rewinding.").font(.system(size: 34, weight: .bold)).tracking(-1)
                            Text("Your people. Your stories. A front-row seat to the moments that made you.")
                                .font(.subheadline).foregroundStyle(.secondary).lineSpacing(4)
                        }
                        GlassEffectContainer(spacing: 12) {
                            VStack(spacing: 12) {
                                if nativeApple {
                                    SignInWithAppleButton(.signIn, onRequest: { $0.requestedScopes = [.fullName, .email] }, onCompletion: session.apple)
                                        .signInWithAppleButtonStyle(.white).frame(height: 54).clipShape(Capsule())
                                        .disabled(session.signingIn)
                                }
                                Button(action: session.webSignIn) {
                                    HStack { if session.signingIn { ProgressView() }; Text("Other sign-in options").frame(maxWidth: .infinity) }.padding(.vertical, 9)
                                }.buttonStyle(.glass).disabled(session.signingIn)
                            }
                        }
                        if let error = session.error { ErrorBanner(message: error) }
                        Text("A private home for your family films.").font(.caption).foregroundStyle(.tertiary).frame(maxWidth: .infinity)
                    }.padding(.horizontal, 28).padding(.bottom, 24)
                }
            }
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "gearshape") { settings = true } } }
            .sheet(isPresented: $settings) { SettingsView() }
            .task(id: settings) {
                guard !settings else { return }
                nativeApple = false
                struct Providers: Decodable { let nativeApple: Bool }
                let providers: Providers? = try? await session.api.request("/api/auth/providers")
                if !Task.isCancelled { nativeApple = providers?.nativeApple == true }
            }
        }
    }
}
