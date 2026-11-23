# VHS Family: agent briefing

Private "Netflix for family videos". One backend (Nuxt 4 on Cloudflare Workers, D1 + R2) serves the web app and three native clients.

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

- `/admin` is the English-only dashboard for managing families, users and subscriptions.
- `NUXT_ADMIN_EMAILS` is a comma-separated, trimmed, case-insensitive email allowlist; empty means no admin access.
- APIs live under `web/server/api/admin/` and all use `requireAdmin` from `server/utils/admin.ts` (session cookie or bearer token).
- Login accepts a same-site relative `?redirect=` path. The initial auth request stores it in a short-lived httpOnly cookie; successful login consumes it, with native app-login redirects taking priority.

## Native app contract

- Auth: native clients get a sealed bearer token (`AppTokenResponse`) from `POST /api/auth/apple {identityToken}` (iOS), `POST /api/auth/google {idToken}` (Android) or the web flow `/auth/app` → `vhsfamily://auth?code=…` → `POST /api/auth/app/token`. Every API call sends `Authorization: Bearer <token>`. ID tokens are verified in `server/utils/id-token.ts` (RS256 against the provider JWKS, WebCrypto). Provider accounts link through `resolveProviderUser` in `server/utils/auth.ts`: the native Google endpoint uses provider `google` with the token `sub`, the same key as the web Google login.
- Config: `GET /api/auth/providers` reports enabled web and native providers without their credentials. Native: `NUXT_APPLE_BUNDLE_ID` (Apple audience; required to enable native sign-in), `NUXT_GOOGLE_AUDIENCE` (comma-separated Google Web client IDs; empty falls back to `NUXT_OAUTH_GOOGLE_CLIENT_ID`). Android reads its Web client ID from `android/local.properties` `vhsfamily.googleServerClientId` or `VHSFAMILY_GOOGLE_SERVER_CLIENT_ID` into BuildConfig; never commit client IDs, keystores or keys. See [Apple setup](README.md#sign-in-with-apple) for the separate web credentials.
- Uploads: `POST /api/upload/init` (source `apple_photos` from iOS, `google_photos` from Android) → `PUT /api/upload/part?videoId&partNumber` per part → `POST /api/upload/complete` → `POST /api/upload/poster` (multipart `file`); `POST /api/upload/abort` cancels (404 = gone, 409 = already complete).
- Both mobile apps are feature twins: when changing one, check the other. Strings live in `ios/VHSFamily/Localizable.xcstrings` and `android/app/src/main/res/values*/strings*.xml` (en + pt-BR).

## Android notes

- Packages: `data/` (API client, session, settings, Keystore token), `ui/` (screens; each has a stateless composable for screenshot tests), `upload/` (WorkManager queue), `movie/` (ML Kit + Gemini Nano + Media3 Transformer), `holiday/` (location, MediaStore scan, notifications, trip sheet).
- AGP 9 built-in Kotlin: do not apply `org.jetbrains.kotlin.android`. Versions live in `android/gradle/libs.versions.toml`.
- Screenshots: `./gradlew recordRoborazziDebug` (Robolectric, no emulator) writes `app/build/screenshots`.

## Releases

- `make deploy` (clean, up-to-date `master` only) sets the date version in `web/package.json`, commits, tags `vYY.WD.1HHMM` (ISO week without zero padding) and pushes; the tag runs `.github/workflows/deploy.yml` (in `web/`: typecheck, test, build, remote D1 migrations, `wrangler deploy`). Needs repo secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`. `make deploy-local` deploys from the local machine.
