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

Open an album and choose **Add videos** to select original videos from Photos. Uploads shows preparation, network progress, retry and cancellation. The cellular preference applies when each new background transfer is created; existing tasks keep their network policy. Jobs and their working files live in Application Support/Uploads, excluded from device backups, and successful or cancelled jobs delete their working files.

Future creation flows can call `UploadQueue.shared.enqueue(assets: [PHAsset], albumId: ...)` or `enqueue(localFileURLs: [URL], newAlbumName: ...)` on the main actor. Local files are copied before returning. Jobs are scoped to the signed-in user and server; sign-out stops scheduling and cancels active transfers without discarding the queue.

Export and initialization use iOS 26 continued processing (`net.ramadas.vhsfamily.upload.*`). If the system declines a request, preparation resumes when the app next launches. File-backed URLSession transfers continue independently. Force-quitting from the app switcher prevents iOS background delivery until reopening the app. Real-device testing is required for iCloud downloads, cellular policy and continued-processing system UI.

Create makes movies locally with Vision, an optional on-device Foundation Models story (six-second timeout with a chronological fallback), and AVFoundation/Core Image rendering. Keep the app foregrounded during creation. Original video audio is retained; no music or server AI is used. Short video-only selections can produce shorter films. Photos access is required; location metadata is reverse-geocoded through MapKit for story context.

The future trip sheet can present `CreateMovieView(preselectedAssetIdentifiers: identifiers, suggestedAlbumName: name)`. The preview title can be edited before uploading; `enqueue(localFileURLs: ..., title: ...)` preserves that title. Holiday reminders remain a placeholder.
