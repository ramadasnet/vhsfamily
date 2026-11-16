# VHS Family for iOS

Requires Xcode 26+, Swift 6 and iOS 26.0+. No dependencies or project generator.

Open `VHSFamily.xcodeproj`, select VHSFamily and a simulator, then Run. For a device, select your signing team and enable Sign in with Apple on the App ID.

From the repository root:

```sh
xcodebuild -project ios/VHSFamily.xcodeproj -scheme VHSFamily -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.5' build
```

The server defaults to https://vhsfamily.com. Debug builds expose a Server URL field in Settings (also available before sign-in); use http://localhost:3003 for the simulator. Changing servers signs out. Release builds cannot override the server.

The Apple bundle ID `net.ramadas.vhsfamily` must match the backend's `NUXT_APPLE_BUNDLE_ID`.

For local HTTP web authentication in Safari, run `NUXT_SESSION_COOKIE='{"secure":false}' bun run dev:local`. Never use this override in production. The backend's development-only `/auth/dev` route can be used within the authentication session when OAuth credentials are unavailable.

Cellular upload and holiday reminder settings are persisted preferences only in this foundation. Create and Uploads are placeholders.
