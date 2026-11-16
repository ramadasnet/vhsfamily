import SwiftUI

@main
struct VHSFamilyApp: App {
    @State private var session = Session()
    var body: some Scene {
        WindowGroup {
            Group {
                if session.restoring {
                    ZStack { CinemaBackground(); ProgressView().tint(.white) }
                } else if session.user != nil {
                    LibraryTabs()
                } else {
                    SignInView()
                }
            }
            .environment(session)
            .tint(.brand)
            .preferredColorScheme(.dark)
            .task { await session.restore() }
        }
    }
}
