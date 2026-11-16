import SwiftUI

@main
struct VHSFamilyApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @State private var session = Session.shared
    @State private var uploads = UploadQueue.shared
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
            .environment(uploads)
            .tint(.brand)
            .preferredColorScheme(.dark)
        }
    }
}
