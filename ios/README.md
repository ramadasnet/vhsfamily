# VHS Family for iOS

Requires Xcode 26+, Swift 6 and iOS 26.0+. No dependencies or project generator.

Open `VHSFamily.xcodeproj`, select VHSFamily and a simulator, then Run. For a device, select your signing team and enable Sign in with Apple on the App ID.

From the repository root:

```sh
xcodebuild -project ios/VHSFamily.xcodeproj -scheme VHSFamily -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.5' build
```

## Tests

```sh
xcodebuild test -project ios/VHSFamily.xcodeproj -scheme VHSFamily -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
```

`VHSFamilyTests` (Swift Testing, inside the app) covers trip detection, the API client, cloud highlights and upload preparation. `VHSFamilyUITests` covers cold launch and returning from the background. Tests need no account: the scheme and the UI tests pass `-serverURL http://127.0.0.1:9`, an address with no server behind it, and Debug builds read it as the server setting. Keep that argument in new tests, so they never reach production.

The [iOS workflow](../.github/workflows/ios.yml) runs these tests and an unsigned Release build on a GitHub Mac for non-`master` pushes that change non-Markdown files under `ios/` (or the workflow itself), and it can also be triggered manually. It publishes nothing.

## Server

The server defaults to https://vhsfamily.com. Debug builds expose a Server URL field in Settings (also available before sign-in); use http://localhost:3003 for the simulator. Changing servers signs out. Release builds cannot override the server.

Set `NUXT_APPLE_BUNDLE_ID=com.vhsfamily.app` in the backend environment (or use your build's bundle identifier). The value must match the signed app; the native Apple button is hidden when it is unset. The native flow does not require a Services ID or private key. To enable Apple under **Other sign-in options**, configure the separate [web Sign in with Apple settings](../README.md#sign-in-with-apple).

For local HTTP web authentication in Safari, run `NUXT_SESSION_COOKIE='{"secure":false}' bun run dev:local` from `web/`. Never use this override in production. The backend's development-only `/auth/dev` route can be used within the authentication session when OAuth credentials are unavailable.

Open an album and choose **Add media** to select original photos and videos from Photos. An inline upload banner and sheet show preparation, network progress, retry and cancellation. The cellular preference applies when each new background transfer is created; existing tasks keep their network policy. Jobs and their working files live in Application Support/Uploads, excluded from device backups, and successful or cancelled jobs delete their working files.

Future creation flows can call `UploadQueue.shared.enqueue(assets: [PHAsset], albumId: ...)` or `enqueue(localFileURLs: [URL], newAlbumName: ...)` on the main actor. Local files are copied before returning. Jobs are scoped to the signed-in user and server; sign-out stops scheduling and cancels active transfers without discarding the queue.

Export and initialization use iOS 26 continued processing (`com.vhsfamily.app.upload.*`). If the system declines a request, preparation resumes when the app next launches. File-backed URLSession transfers continue independently. Force-quitting from the app switcher prevents iOS background delivery until reopening the app. Real-device testing is required for iCloud downloads, cellular policy and continued-processing system UI.

Album highlights (`CreateMovieView(album:media:)`) build movies locally from that album's on-device media by default (with an option to download missing items first) using Vision, an optional on-device Foundation Models story (six-second timeout with a chronological fallback), and AVFoundation/Core Image rendering. Keep the app foregrounded during creation. Original video audio is retained; no music or server AI is used. Short video-only selections can produce shorter films. Location metadata is reverse-geocoded through MapKit for story context.

The same screen offers **In the cloud** when `GET /api/albums/:id/highlights` says films can be made there, or while the member still has a cloud film or a stored consent (`CloudHighlights.swift`, `CloudHighlightsView.swift`). On the device stays the default. The server makes the film, so the app only looks how far it is every five seconds while the screen is open, and finds it again after a restart. The consent wording and its version come from `GET /api/highlights/consent` in the app's language, and that version is sent back: never bundle this text. Limits, accepted music types and tracks come from the API too. Refusals are explained by their `data.code` (`APIError.refused`), never with the server's text. Music is only for cloud films.

The trip sheet uploads selected photos and videos to an existing or new album; highlights can then be created from inside that album. The preview title can be edited before uploading; `enqueue(localFileURLs: ..., title: ...)` preserves that title.

## Capabilities and permissions

- **Home city:** completing an interactive sign-in requests When In Use access and automatically saves City, Country and its coordinate. Launch/session restoration never prompts; an Albums home-base card offers setup if still needed. Settings can update it with **Use current location**. If location is denied, Photos locations from the last 90 days provide the most frequent home cluster (no additional prompt beyond Photos access).
- **Holiday reminders:** enabling the toggle requests notifications and Always location access. Visits and significant-change monitoring wake/relaunch the app without continuous GPS; iOS controls delivery. With only When In Use access, foreground location fixes still detect returns. Turning reminders off stops monitoring, cancels refresh requests and removes holiday notifications.
- **Photos:** read access (including limited access) finds holidays and preselects trip media; add-only access saves rendered movies. A six-hour `BGAppRefreshTask` request (`com.vhsfamily.app.refresh`) and foreground scans complement location detection. Scheduling is discretionary. Scans revisit 90 days of metadata plus known trips/newly modified assets for backdated imports, and deduplicate overlapping location/Photos trips. A return needs a home location fix or a later home-tagged photo; being away alone never sends a welcome-back reminder.
- **Privacy:** home/trip state is local, account/server-scoped, stored in Application Support/Holidays and excluded from backups. Sign-out clears it and stops monitoring. Reverse-geocoding uses Apple's MapKit service; no media or trip analysis goes to server AI.
- **Existing capabilities:** Sign in with Apple, background file-backed URLSession uploads, fetch/processing, and iOS 26 continued processing remain enabled. Real-device testing is required for visits, significant-change relaunches, Always escalation, iCloud and background refresh delivery.

For simulator travel tests, DEBUG builds accept launch arguments `-holidayTimeOffset <seconds>` to offset the detector's location clock only. Start with `-holidayTimeOffset -259200` for home/departure, then relaunch with `-holidayTimeOffset 0` before returning. Photo EXIF dates remain real dates. The hook is absent from Release builds.
