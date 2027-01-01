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
| `vhsfamily.playServiceAccountFile` | `VHS_PLAY_SERVICE_ACCOUNT_FILE`    | Path to the Play Console service-account JSON used by Gradle Play Publisher. | Empty: publish tasks need credentials |
| `vhsfamily.playTrack`            | `PLAY_TRACK` or `VHSFAMILY_PLAY_TRACK` | Play track for `publishReleaseBundle`.                                 | `beta` (open testing)    |

`versionCode` is the first-parent commit count (`git rev-list --first-parent --count HEAD`). `versionName` is `1.<YY>.<WWD>` from the HEAD commit's ISO week-based year, week and weekday (for example `1.26.522`). `./gradlew :app:printAppVersion` prints both values and the `android-v<versionName>-<versionCode>` tag. Release builds need full Git history.

Release builds: `./gradlew bundleRelease` (Play) writes `app/build/outputs/bundle/release/app-release.aab`. If Gradle can't find JDK 21 (Homebrew `openjdk@21` isn't auto-detected), add `org.gradle.java.installations.paths=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home` to `~/.gradle/gradle.properties`.

Pushes to `master` that change `android/**` run `.github/workflows/publish.yml`: unit tests, then a signed `publishReleaseBundle` to Play open testing (`beta`), then the annotated tag `android-v<versionName>-<versionCode>`. **Run workflow** on `master` can publish to `internal`, `alpha`, `beta` or `production`. Android-only pushes do not deploy the website.

| [GitHub Actions secret](https://github.com/ramadasnet/vhsfamily/settings/secrets/actions) | What to set |
| --- | --- |
| `VHS_UPLOAD_KEYSTORE_BASE64` | Base64 of the shared Ramadas.net upload keystore. |
| `VHS_UPLOAD_STORE_PASSWORD` | Upload keystore password. |
| `VHS_UPLOAD_KEY_PASSWORD` | Password for key alias `upload`. |
| `VHS_PLAY_SERVICE_ACCOUNT_JSON` | Play Console service-account JSON with permission to publish `com.vhsfamily.app`. |
| `VHS_INFISICAL_CLIENT_ID`, `VHS_INFISICAL_CLIENT_SECRET`, `VHS_INFISICAL_PROJECT_ID` | Same Infisical Universal Auth credentials as the website deploy. The publish job reads `oauth_google_client_id` (or `VHS_oauth_google_client_id`) and compiles it in as `VHSFAMILY_GOOGLE_SERVER_CLIENT_ID`. |

Optional Actions variables: `VHS_INFISICAL_ENVIRONMENT` (default `prod`), `VHS_INFISICAL_SECRET_PATH` (default `/`), and `VHS_INFISICAL_SITE_URL` (default `https://app.infisical.com`).

The backend accepts the token when its audience is in `NUXT_GOOGLE_AUDIENCE` (comma-separated), which defaults to `NUXT_OAUTH_GOOGLE_CLIENT_ID`. Using the existing web login client therefore needs no backend change, and native and web Google sign-ins resolve to the same account (same `google` provider id, the Google `sub`).

Debug builds expose a Server URL field in Settings (also before sign-in). Use `http://10.0.2.2:3003` from the emulator. Changing servers signs out. Release builds cannot override the server.

### Google Cloud Console

1. In the Google Cloud project that holds the web OAuth client, create an OAuth client of type **Android** for package `com.vhsfamily.app` with the SHA-1 of each signing certificate: the debug keystore (`keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey -storepass android`), the upload key, and the Play App Signing key from Play Console → Protected with Play → Play Store protection → Manage Play app signing. The Android client ID is not used in code; it authorizes the package + certificate.
2. Put the **Web** client ID in `vhsfamily.googleServerClientId`.

An Android client holds one SHA-1, so each signing certificate needs its own client. Installs from Play are signed with the Play App Signing key, not the upload key. With quantum-ready signing Play lists three app signing keys, and all three have to be registered.

If the Google button returns to the sign-in screen with "Google sign-in didn't complete", check the certificate first: Play Services can report an unregistered package or SHA-1 as a user cancellation. `adb logcat -s Session:W` shows the exception, and `adb logcat | grep UNREGISTERED_ON_API_CONSOLE` the Play Services reason.

The package name is the one the Android client is bound to; the OAuth consent screen's authorised domain (currently ramadas.net) only governs the consent-screen homepage and privacy links. Add vhsfamily.com there if the consent screen should describe the app under its own domain.

### Play Console

- Declare background location (holiday reminders) with the in-app explanation and a short video, READ_MEDIA_IMAGES / READ_MEDIA_VIDEO under the Photo and Video Permissions policy (holiday detection scans photo locations without user interaction), and the `dataSync` foreground service type (uploads).
- Data safety: trip detection, photos and movies made on the phone stay on device; cloud highlights (once switched on) also process the album's uploaded photos and videos, and music the user uploads, so update the form before switching them on. VHS Family only uploads the photos and videos the user picks (titled with place and date). Place names use the platform `Geocoder`, which may send coordinates to the device's geocoding provider (Google on most phones), so fill in the Data safety form's location answers and the listing wording with that in mind.

## How it works

- **Sign-in:** Credential Manager `GetSignInWithGoogleOption` → `POST /api/auth/google {idToken}`. "Other sign-in options" opens `/auth/app` in an Auth Tab (Custom Tab fallback); the `vhsfamily://auth?code=…` redirect is exchanged at `/api/auth/app/token`. The bearer token is encrypted with an Android Keystore AES key.
- **Media:** "Add media" uses the system Photo Picker for photos and videos, which includes Google Photos cloud media and needs no permission. Since 2025 the Google Photos Library API only returns app-created items, so it is not used.
- **Uploads:** jobs are persisted in no-backup storage and run as unique WorkManager work (foreground `dataSync` when allowed) with a Wi-Fi only (unmetered) or any-network constraint from Settings. The worker copies the original, reads metadata, uploads each multipart range directly from the file, then completes and uploads the poster. Jobs survive app close and reboot, retry transient failures three times, and can be cancelled (server abort) or retried.
- **AI movies, holiday reminders:** see `movie/` and `holiday/`.
- **Cloud highlights:** `movie/CloudHighlights*.kt`. The album's highlights screen offers "In the cloud" next to "On this phone" (the default) while `GET /api/albums/:id/highlights` says it is available. When it no longer is, new films can't be made, but earlier films and withdrawing the consent stay within reach. The server makes and keeps the film, so the app only asks how far it is. The consent text comes from `GET /api/highlights/consent`, and its `version` goes back unchanged: never bundle the wording, the version or the limits.
