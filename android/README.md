# VHS Family for Android

Native Kotlin + Jetpack Compose (Material 3) app with the same features as the iOS app in `ios/`: Sign in with Google, family albums, persistent background uploads, on-device AI movies and holiday reminders. English and pt-BR.

Requires JDK 21 and the Android SDK (platform 37, build-tools 37.0.0). minSdk 33 (Android 13), targetSdk 37.

```sh
cd android
./gradlew assembleDebug          # app/build/outputs/apk/debug/app-debug.apk
./gradlew lintDebug testDebugUnitTest
./gradlew recordRoborazziDebug   # screenshot tests → app/build/screenshots/*.png
python3 store/render.py          # Play listing assets → store/build/ (run after recordRoborazziDebug)
```

## Play Store listing

`app/src/test/java/com/vhsfamily/app/store/` renders each screen with the sample photos in `app/src/test/resources/store/` for phone, 7" and 10" tablets in English and pt-BR. `store/render.py` frames those captures with the captions in `store/captions.json` (headless Chrome + ImageMagick) and writes a shared 512×512 icon to `store/build/icon.png`, plus per-locale folders with the 1024×500 feature graphic and 9:16 screenshots for each device type. Edit `captions.json` to change copy, `frame.html` / `feature.html` for layout. Listing text (title, short and full description) lives in `store/listing/<locale>/` in the fastlane `supply` layout.

## Configuration

Nothing secret is committed. Values are read from `android/local.properties` (git-ignored) or the environment and compiled into `BuildConfig`:

| local.properties                 | Environment                          | Purpose                                                                                   | Default                  |
| -------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------- | ------------------------ |
| `vhsfamily.googleServerClientId` | `VHSFAMILY_GOOGLE_SERVER_CLIENT_ID`  | Google OAuth **Web** client ID passed to Credential Manager; it becomes the ID token's `aud`. | Empty: the Google button explains it is not configured |
| `vhsfamily.serverUrl`            | `VHSFAMILY_SERVER_URL`               | API server.                                                                               | `https://vhsfamily.com`  |
| `vhsfamily.releaseProperties`    | `VHSFAMILY_RELEASE_PROPERTIES`       | Path to the shared Ramadas.net keystore properties file (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), the Play upload key also used by Caldash and Saidatela. A relative `storeFile` is relative to that file. | Empty: unsigned release |

Release builds: `./gradlew bundleRelease` (Play) writes `app/build/outputs/bundle/release/app-release.aab`. If Gradle can't find JDK 21 (Homebrew `openjdk@21` isn't auto-detected), add `org.gradle.java.installations.paths=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home` to `~/.gradle/gradle.properties`.

The backend accepts the token when its audience is in `NUXT_GOOGLE_AUDIENCE` (comma-separated), which defaults to `NUXT_OAUTH_GOOGLE_CLIENT_ID`. Using the existing web login client therefore needs no backend change, and native and web Google sign-ins resolve to the same account (same `google` provider id, the Google `sub`).

Debug builds expose a Server URL field in Settings (also before sign-in). Use `http://10.0.2.2:3003` from the emulator. Changing servers signs out. Release builds cannot override the server.

### Google Cloud Console

1. In the Google Cloud project that holds the web OAuth client, create an OAuth client of type **Android** for package `com.vhsfamily.app` with the SHA-1 of each signing certificate: the debug keystore (`keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`), the upload key, and the Play App Signing key from Play Console → Setup → App signing. The Android client ID is not used in code; it authorizes the package + certificate.
2. Put the **Web** client ID in `vhsfamily.googleServerClientId`.

The package name is the one the Android client is bound to; the OAuth consent screen's authorised domain (currently ramadas.net) only governs the consent-screen homepage and privacy links. Add vhsfamily.com there if the consent screen should describe the app under its own domain.

### Play Console

- Declare background location (holiday reminders) with the in-app explanation and a short video, READ_MEDIA_IMAGES / READ_MEDIA_VIDEO under the Photo and Video Permissions policy (holiday detection scans photo locations without user interaction), and the `dataSync` foreground service type (uploads).
- Data safety: trip detection, photos and movie making stay on device; VHS Family only uploads the videos the user picks (titled with place and date). Place names use the platform `Geocoder`, which may send coordinates to the device's geocoding provider (Google on most phones), so fill in the Data safety form's location answers and the listing wording with that in mind.

## How it works

- **Sign-in:** Credential Manager `GetSignInWithGoogleOption` → `POST /api/auth/google {idToken}`. "Other sign-in options" opens `/auth/app` in an Auth Tab (Custom Tab fallback); the `vhsfamily://auth?code=…` redirect is exchanged at `/api/auth/app/token`. The bearer token is encrypted with an Android Keystore AES key.
- **Media:** "Add videos" and "Choose memories" use the system Photo Picker, which includes Google Photos cloud media and needs no permission. Since 2025 the Google Photos Library API only returns app-created items, so it is not used.
- **Uploads:** jobs are persisted in no-backup storage and run as unique WorkManager work (foreground `dataSync` when allowed) with a Wi-Fi only (unmetered) or any-network constraint from Settings. The worker copies the original, reads metadata, uploads each multipart range directly from the file, then completes and uploads the poster. Jobs survive app close and reboot, retry transient failures three times, and can be cancelled (server abort) or retried.
- **AI movies, holiday reminders:** see `movie/` and `holiday/`.
