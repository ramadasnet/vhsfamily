# VHS Family: agent briefing

Private "Netflix for family videos". One backend (Nuxt 4 on Workers or Bun, Cloudflare D1 + R2) serves the web app and three native clients.

## Layout

| Path          | What                                                                                                   | Check                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `web/`        | Nuxt project root: `package.json`, `nuxt.config.ts`, `.env`, local `.data/`                            | Run `bun` commands from here (or use the root `Makefile`)                |
| `web/app/`    | Nuxt web app (Vue 3, Tailwind 4)                                                                       | `bun run typecheck`                                                      |
| `web/server/` | Nitro API (`server/api`), OAuth + media routes (`server/routes`), Drizzle schema, utils (auto-imported) | `bun run typecheck`, `bun run test` (bun test, `web/tests/`)             |
| `web/shared/` | Types, i18n (en, pt-BR), plan limits shared by client and server                                       |                                                                          |
| `ios/`        | SwiftUI app, iOS 26, no dependencies                                                                   | Xcode 26, or push a branch: `ios.yml` tests on a Mac (`ios/README.md`)   |
| `android/`    | Kotlin + Compose app, minSdk 33, targetSdk 37                                                          | `cd android && ./gradlew assembleDebug lintDebug testDebugUnitTest`      |
| `ripper/`     | Tauri 2 desktop VHS capture app (Windows)                                                              | `ripper/README.md`                                                       |
| `highlights/` | Cloud highlights Worker (`FilmContainer` DO, `StorageGateway`, Workers AI) and Python/ffmpeg engine | `highlights/README.md` |

Paths like `server/utils/…` below are relative to `web/`. `bun run lint` calls ESLint, which is not installed in this repo; typecheck and tests are the working backend checks.

## Admin area

- `web/admin/` builds a separate Nuxt server (`bun run build:admin`) for Dokploy; the public app does not serve its pages or browser API.
- The admin uses its own Google OAuth client and session cookie. Its server calls the backend's `/api/internal/admin/*`; `requireAdmin` checks the service token, linked Google subject, and verified email against `VHS_admin_emails`. Admin settings never block public startup: an incomplete pair only logs a warning and makes the admin API return 503. Only the public backend connects to D1 and R2.

## Native app contract

- Auth: native clients get a sealed bearer token (`AppTokenResponse`) from `POST /api/auth/apple {identityToken}` (iOS), `POST /api/auth/google {idToken}` (Android) or the web flow `/auth/app` → `vhsfamily://auth?code=…` → `POST /api/auth/app/token`. Every API call sends `Authorization: Bearer <token>`. ID tokens are verified in `server/utils/id-token.ts` (RS256 against the provider JWKS, WebCrypto). Provider accounts link through `resolveProviderUser` in `server/utils/auth.ts`: the native Google endpoint uses provider `google` with the token `sub`, the same key as the web Google login.
- Config: `GET /api/auth/providers` reports enabled web and native providers without their credentials. Native: `VHS_apple_bundle_id` (Apple audience; required to enable native sign-in), `VHS_google_audience` (comma-separated Google Web client IDs; empty falls back to `VHS_oauth_google_client_id`). Android reads its Web client ID from `android/local.properties` `vhsfamily.googleServerClientId` or `VHSFAMILY_GOOGLE_SERVER_CLIENT_ID` into BuildConfig; never commit client IDs, keystores or keys. See [Apple setup](README.md#sign-in-with-apple) for the separate web credentials.
- Uploads: videos and photos (`image/*`) share the flow; photos are rows of `videos` with `media_type = 'photo'`, stored under `families/<id>/photos/`, and don't count toward the video limit. `POST /api/upload/init` (source `apple_photos` from iOS, `google_photos` from Android) → `PUT /api/upload/part?videoId&partNumber` per part → `POST /api/upload/complete` (optional `location {latitude, longitude}`, used when the server finds no GPS in the file: it does not parse HEIC) → `POST /api/upload/poster` (multipart `file`); `POST /api/upload/abort` cancels (404 = gone, 409 = already complete).
- Both mobile apps are feature twins: when changing one, check the other. Strings live in `ios/VHSFamily/Localizable.xcstrings` and `android/app/src/main/res/values*/strings*.xml` (en + pt-BR).

## Android notes

- Packages: `data/` (API client, session, settings, Keystore token), `ui/` (screens; each has a stateless composable for screenshot tests), `upload/` (WorkManager queue), `movie/` (ML Kit + Gemini Nano + Media3 Transformer), `holiday/` (location, MediaStore scan, notifications, trip sheet).
- AGP 9 built-in Kotlin: do not apply `org.jetbrains.kotlin.android`. Versions live in `android/gradle/libs.versions.toml`.
- Screenshots: `./gradlew recordRoborazziDebug` (Robolectric, no emulator) writes `app/build/screenshots`, and Play listing captures to `app/build/store/<device>/<locale>`. Play listing tests live in `app/src/test/java/com/vhsfamily/app/store/` (`LocalPreviewImages` maps sample photos to server paths or content URIs); `android/store/render.py` frames `app/build/store` captures into `android/store/build/`.

## Releases

- Pushes to `master` check both apps, migrate D1 once, and deploy the public Worker. Android-only pushes (`android/**`) skip the website deployment workflow entirely. CI separately publishes the AMD64/ARM64 admin image and can redeploy it on the Dokploy VPS. Android pushes to `master` publish a signed bundle to Play open testing (`beta`) and tag `android-v<versionName>-<versionCode>`. `make deploy` pushes committed changes from clean local `master` without tagging. See [Workers setup and Actions secrets](README.md#deploying-the-public-app-to-cloudflare-workers), [admin setup](README.md#admin-settings-in-dokploy) and [Android Play publishing](android/README.md).
- `cd web && bun run build:worker` builds the public Worker. `bun run build` and `bun run start` remain available for Bun/VPS. The Worker requires Infisical at first request or cron invocation; Bun uses a preload at startup. The `VHS_` prefix is optional in Infisical (prefixed names win), but required for app environment variables. See [deploy settings and renames](README.md#renaming-settings-at-deployment).
- Development uses SQLite and filesystem blobs. The Worker uses native D1 and R2 bindings; Bun production uses D1 REST and R2 S3. Cloudflare Cron runs the Worker's storage billing task every five minutes from 02:00 UTC through the end of the day; Bun uses its process timer. Both share the unique daily D1 claim.
- Invitation emails (`server/utils/invite-email.ts`, `mail.ts`) go through the Worker's `EMAIL` binding or SMTP on Bun. A problem never fails the invite: the API returns `emailStatus`, and clients must say when nothing was sent. See [Outbound email](README.md#outbound-email).
- Google Photos imports are background jobs (`import_jobs`, `import_items`) consumed from the `IMPORTS` queue; `server/worker-entry.ts` awaits queue batches, which Nitro would otherwise hand to `waitUntil`. The `imports:resume` task (Worker cron every five minutes, Bun every minute) re-dispatches lost or stalled items. See [Background imports](README.md#background-imports).
- Cloud album highlights (`server/utils/highlights/`, `highlights/src/`) are off by default (`VHS_highlights_enabled=false`). The public Worker owns the D1 state machine (`highlight_jobs`, `highlight_usage`, `media_analysis`, `highlight_consents`) and steps jobs over the `vhsfamily-highlights` queue (`HIGHLIGHT_STEPS`) with a 5-minute `highlights:sweep` cron; the separate `vhsfamily-highlights` Worker (`HIGHLIGHTS` service binding) owns the `FilmContainer` Durable Object, `StorageGateway` and Workers AI calls. `web/scripts/configure-worker.ts` and `.github/workflows/deploy.yml` only wire and deploy that Worker/queue when `VHS_BUILD_HIGHLIGHTS=true` (`VHS_build_highlights=true` locally). Built-in music is listed in `server/utils/highlights/tracks.ts` with its files in `highlights/music/` (copied to R2 by the deploy's `music` job); members' own uploads are in `music_uploads` and private to them. The website's part is `web/app/components/highlights/`; the consent version gets the switched-on AI steps as a suffix (`draft-1+title`), and legal sections marked `feature: "highlights"` only show while the feature is available. See [Cloud highlights](README.md#cloud-highlights).
