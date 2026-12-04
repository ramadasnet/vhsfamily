# VHS Family: agent briefing

Private "Netflix for family videos". One backend (Nuxt 4 on Bun, Cloudflare D1 + R2) serves the web app and three native clients.

## Layout

| Path          | What                                                                                                   | Check                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `web/`        | Nuxt project root: `package.json`, `nuxt.config.ts`, `.env`, local `.data/`                            | Run `bun` commands from here (or use the root `Makefile`)                |
| `web/app/`    | Nuxt web app (Vue 3, Tailwind 4)                                                                       | `bun run typecheck`                                                      |
| `web/server/` | Nitro API (`server/api`), OAuth + media routes (`server/routes`), Drizzle schema, utils (auto-imported) | `bun run typecheck`, `bun run test` (bun test, `web/tests/`)             |
| `web/shared/` | Types, i18n (en, pt-BR), plan limits shared by client and server                                       |                                                                          |
| `ios/`        | SwiftUI app, iOS 26, no dependencies                                                                   | Xcode 26 (`ios/README.md`)                                               |
| `android/`    | Kotlin + Compose app, minSdk 33, targetSdk 37                                                          | `cd android && ./gradlew assembleDebug lintDebug testDebugUnitTest`      |
| `ripper/`     | Tauri 2 desktop VHS capture app (Windows)                                                              | `ripper/README.md`                                                       |

Paths like `server/utils/…` below are relative to `web/`. `bun run lint` calls ESLint, which is not installed in this repo; typecheck and tests are the working backend checks.

## Admin area

- `web/admin/` builds a separate Nuxt server (`bun run build:admin`) for the VPS; the public container does not serve its pages or browser API.
- The admin uses its own Google OAuth client and session cookie. Its server calls the backend's `/api/internal/admin/*`; `requireAdmin` checks the service token, linked Google subject, and verified email against `VHS_admin_emails`. Only the public backend connects to D1 and R2.

## Native app contract

- Auth: native clients get a sealed bearer token (`AppTokenResponse`) from `POST /api/auth/apple {identityToken}` (iOS), `POST /api/auth/google {idToken}` (Android) or the web flow `/auth/app` → `vhsfamily://auth?code=…` → `POST /api/auth/app/token`. Every API call sends `Authorization: Bearer <token>`. ID tokens are verified in `server/utils/id-token.ts` (RS256 against the provider JWKS, WebCrypto). Provider accounts link through `resolveProviderUser` in `server/utils/auth.ts`: the native Google endpoint uses provider `google` with the token `sub`, the same key as the web Google login.
- Config: `GET /api/auth/providers` reports enabled web and native providers without their credentials. Native: `VHS_apple_bundle_id` (Apple audience; required to enable native sign-in), `VHS_google_audience` (comma-separated Google Web client IDs; empty falls back to `VHS_oauth_google_client_id`). Android reads its Web client ID from `android/local.properties` `vhsfamily.googleServerClientId` or `VHSFAMILY_GOOGLE_SERVER_CLIENT_ID` into BuildConfig; never commit client IDs, keystores or keys. See [Apple setup](README.md#sign-in-with-apple) for the separate web credentials.
- Uploads: `POST /api/upload/init` (source `apple_photos` from iOS, `google_photos` from Android) → `PUT /api/upload/part?videoId&partNumber` per part → `POST /api/upload/complete` → `POST /api/upload/poster` (multipart `file`); `POST /api/upload/abort` cancels (404 = gone, 409 = already complete).
- Both mobile apps are feature twins: when changing one, check the other. Strings live in `ios/VHSFamily/Localizable.xcstrings` and `android/app/src/main/res/values*/strings*.xml` (en + pt-BR).

## Android notes

- Packages: `data/` (API client, session, settings, Keystore token), `ui/` (screens; each has a stateless composable for screenshot tests), `upload/` (WorkManager queue), `movie/` (ML Kit + Gemini Nano + Media3 Transformer), `holiday/` (location, MediaStore scan, notifications, trip sheet).
- AGP 9 built-in Kotlin: do not apply `org.jetbrains.kotlin.android`. Versions live in `android/gradle/libs.versions.toml`.
- Screenshots: `./gradlew recordRoborazziDebug` (Robolectric, no emulator) writes `app/build/screenshots`.

## Releases

- Every push to `master` queues a public deployment: CI checks both apps, builds `web/Dockerfile`, migrates D1, publishes short-SHA and `latest` GHCR images, then rolls out the SHA image to the VPS over SSH. `make deploy` pushes committed changes from clean local `master` without tagging. See [VPS setup and Actions secrets](README.md#deploy-on-pushes-to-master); the admin deploy is separate.
- `cd web && bun run start` starts the production build with the Infisical preload. Both containers use SetMeUp to load `web/settings.json`, layer `web/settings.development.json` only in development, and read settings once at startup. The `infisical` block and its `VHS_infisical_*` overrides are passed to SetMeUp's built-in loader. Stored app secrets keep the same nested `VHS_*` names as the environment (for example, `VHS_session_password`), with `CLOUDFLARE_API_TOKEN` as the unprefixed fallback. Nonempty environment values override Infisical. See [deploy settings and renames](README.md#renaming-settings-at-deployment).
- Development uses local Bun SQLite and filesystem blobs; production uses D1 REST and R2 S3. `cd web && bun run db:migrate:remote` applies migrations explicitly. A unique D1 claim prevents replicas from running the daily 02:00 UTC storage billing task twice.
