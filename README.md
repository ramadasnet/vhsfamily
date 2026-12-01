# VHS Family

Netflix-style streaming for your own family videos. Nuxt 4 on Cloudflare Workers, videos in R2, metadata in D1.

The Nuxt project (web app + the API used by every client) lives in `web/`; the native clients live in `ios/`, `android/` and `ripper/`. Unless stated otherwise, the commands and paths in this README are relative to `web/`. The root `Makefile` wraps the common commands (`make dev`, `make test`, `make deploy`, …) and can be run from the repository root.

## Stack

| Concern           | Choice                                                                     |
| ----------------- | -------------------------------------------------------------------------- |
| Runtime / tooling | Bun, TypeScript, Nuxt 4 (Nitro `cloudflare_module` preset)                 |
| Database          | Cloudflare D1 (SQLite) via `@nuxthub/core` + Drizzle ORM                   |
| Video storage     | Cloudflare R2 (multipart uploads, HTTP range streaming)                    |
| Auth              | `nuxt-auth-utils` – Google, Microsoft, Apple                               |
| Imports           | Google Photos Picker API (provider abstraction in `server/utils/imports/`) |
| AI                | OpenRouter – album cover images now, video stories later                   |
| UI                | Vue 3 + Tailwind CSS 4                                                     |

## Local development

```bash
cd web
bun install
cp .env.example .env        # fill in NUXT_SESSION_PASSWORD at minimum
bun run dev
```

Locally, D1 is emulated with a SQLite file in `.data/db/` and R2 with files under `.data/blob/`. Migrations run automatically on boot.

Without OAuth credentials you can sign in as a dummy user by adding `?test=1` to an app URL, e.g. `http://localhost:3003/?test=1` (dev only). You can also use `http://localhost:3003/auth/dev` and add `?name=…&email=…` to create additional test users, e.g. to try the invite flow.

### Cloudflare Tunnel

`bun run dev` also starts a named Cloudflare Tunnel when configured, giving the dev server a stable HTTPS URL for testing OAuth callbacks and sharing links. One-time setup:

```bash
brew install cloudflared            # or your platform's package manager
cloudflared tunnel login            # authorizes a zone in your Cloudflare account
cloudflared tunnel create <name>
cloudflared tunnel route dns <name> dev.<your-domain>
```

Then copy the credentials file the `create` command wrote to `~/.cloudflared/<TUNNEL-ID>.json` into `.cloudflared/credentials.json` (git-ignored) and set `NUXT_PUBLIC_SITE_URL` in `.env` to the tunnel hostname. `bun run dev` generates `.cloudflared/config.yml` automatically and starts both processes; if the site URL is `localhost` or the credentials are missing it runs the dev server alone (`bun run dev:local` always skips the tunnel).

## Configuring providers

Everything is read from environment variables. See [`web/.env.example`](web/.env.example) for the settings and redirect URIs. The web sign-in screen only shows configured providers, in Google, Apple, Microsoft order.

- **Google / Microsoft login** – `NUXT_OAUTH_<PROVIDER>_CLIENT_ID` / `_CLIENT_SECRET`.
- **Native Sign in with Google** – `POST /api/auth/google` accepts `{ idToken }` from Android Credential Manager and returns the same bearer-token response. The token is verified against Google's public keys; its audience must be one of `NUXT_GOOGLE_AUDIENCE` (comma-separated Web client IDs, default `NUXT_OAUTH_GOOGLE_CLIENT_ID`). It links to the same `google` account as the web login.
- **Google Photos import** – enable the _Google Photos Picker API_ in the same Google Cloud project; optionally set separate `NUXT_GOOGLE_PHOTOS_*` credentials.
- **AI covers** – `NUXT_OPENROUTER_API_KEY`, plus optional `NUXT_OPENROUTER_IMAGE_MODEL` / `NUXT_OPENROUTER_TEXT_MODEL`.

### Sign in with Apple

In Apple Developer, enable **Sign in with Apple** on the primary App ID. For web sign-in (also used by the apps' browser sign-in), create a **Services ID** associated with that App ID and register your site's domain and exact HTTPS return URL, e.g. `https://vhsfamily.com/auth/apple`. Create a Sign in with Apple key for that App ID and download its `.p8` file. HTTPS on a registered domain is required; use a tunnel for local testing, not a localhost return URL.

| Server environment variable | Value |
| --- | --- |
| `NUXT_OAUTH_APPLE_CLIENT_ID` | The Services ID, not the iOS bundle identifier. |
| `NUXT_OAUTH_APPLE_TEAM_ID` | The Apple Developer Team ID. |
| `NUXT_OAUTH_APPLE_KEY_ID` | The ID of the Sign in with Apple key. |
| `NUXT_OAUTH_APPLE_PRIVATE_KEY` | The complete `.p8` PEM, including its header and footer. Use literal `\n` for line breaks in a single-line secret. Never commit it or include it in an app build. |
| `NUXT_OAUTH_APPLE_REDIRECT_URL` | The exact registered HTTPS return URL ending in `/auth/apple`. Apple POSTs to this URL; keep it reachable without authentication. |
| `NUXT_APPLE_BUNDLE_ID` | The iOS app's bundle identifier, normally `com.vhsfamily.app`. Required for native Sign in with Apple only. |

Set the shared web session secret `NUXT_SESSION_PASSWORD` (at least 32 characters) and point `NUXT_PUBLIC_SITE_URL` at the HTTPS site. All five `NUXT_OAUTH_APPLE_*` values are required for the browser option. Native iOS sign-in needs only `NUXT_APPLE_BUNDLE_ID` and the Sign in with Apple capability on the signed app; the server verifies the identity token and its bundle ID audience at `POST /api/auth/apple`. See [iOS setup](ios/README.md) for signing the app.

### Secrets from Infisical

Instead of putting every secret in `.env`, the dev processes can load them from Infisical when they start. Create a machine identity with Universal Auth and read access to the project environment, then set only `VHS_INFISICAL_CLIENT_ID`, `VHS_INFISICAL_CLIENT_SECRET` and `VHS_INFISICAL_PROJECT_ID` (plus `VHS_INFISICAL_ENVIRONMENT` if it is not `prod`) in `.env`. Store the other variables in Infisical with the same names.

| Variable                      | Purpose                                                                                         | Default                                        |
| ----------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `VHS_INFISICAL_CLIENT_ID`     | Infisical Universal Auth client ID; when set, startup loads the other variables from Infisical. | Unset; Infisical is not used                   |
| `VHS_INFISICAL_CLIENT_SECRET` | Infisical Universal Auth client secret.                                                         | Unset; required with `VHS_INFISICAL_CLIENT_ID` |
| `VHS_INFISICAL_PROJECT_ID`    | Infisical project ID.                                                                           | Unset; required with `VHS_INFISICAL_CLIENT_ID` |
| `VHS_INFISICAL_ENVIRONMENT`   | Infisical environment slug.                                                                     | `prod`                                         |
| `VHS_INFISICAL_SECRET_PATH`   | Infisical folder path that holds the secrets.                                                   | `/`                                            |
| `VHS_INFISICAL_SITE_URL`      | Infisical instance URL, for the EU cloud or a self-hosted instance.                             | `https://app.infisical.com`                    |

`bun run dev` and `bun run dev:local` load Infisical once at startup. Values already set in the environment win; if the configured Infisical instance cannot be reached, startup fails. In production, GitHub Actions loads the Worker secrets at release time, and the admin container loads its own secrets once at startup.

## Deploying to Cloudflare

The Worker `vhsfamily` uses the existing `vhsfamily` D1 database (`3dab4684-c4b9-4ddd-9f71-fb3e941a2314`, bound as `DB`) and private `vhsfamily-media` R2 bucket (bound as `BLOB`). The build emits the bindings and migration paths in `.output/server/wrangler.json`. Keep `vhsfamily.com` in the same Cloudflare account with no conflicting DNS record for the Worker custom domain. Production `NUXT_PUBLIC_SITE_URL` defaults to `https://vhsfamily.com`; if overridden, register the matching `/auth/*` callback URLs with the providers. Changing the serving domain also requires updating the Worker route.

### Automatic deploys from Git tags

Production deploys run from GitHub Actions (`.github/workflows/deploy.yml`) when a `v*` tag is pushed. The workflow rejects tags whose commit is not in `master`. Pushes to branches and pull requests never deploy. To release, run from an up-to-date, clean `master`:

```bash
make deploy
# sets the date-based version in web/package.json, commits "Release vX", tags vX and pushes both
```

The workflow checks both apps, builds the Worker, validates the app secrets from Infisical, applies the D1 migrations using the generated Wrangler config, then deploys. Set these in [GitHub Actions secrets](https://github.com/ramadasnet/vhsfamily/settings/secrets/actions) and [variables](https://github.com/ramadasnet/vhsfamily/settings/variables/actions):

| Name                        | Type     | Value                                                                                      |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------ |
| `CLOUDFLARE_API_TOKEN`      | Secret   | "Edit Cloudflare Workers" token with **Account > D1 > Edit**, scoped to the account and `vhsfamily.com` zone. |
| `CLOUDFLARE_ACCOUNT_ID`     | Secret   | Cloudflare account ID (dashboard > Workers & Pages > Account details).                     |
| `VHS_INFISICAL_CLIENT_ID`, `VHS_INFISICAL_CLIENT_SECRET`, `VHS_INFISICAL_PROJECT_ID` | Secrets | Universal Auth identity with read access to the Worker secrets folder. |
| `VHS_INFISICAL_ENVIRONMENT`, `VHS_INFISICAL_SECRET_PATH`, `VHS_INFISICAL_SITE_URL` | Variables | Optional overrides; see [defaults](#secrets-from-infisical). |

In Infisical, set `NUXT_SESSION_PASSWORD` (at least 32 characters) and configure at least one complete web OAuth provider. Store optional billing, AI, native authentication and Google Photos settings in that same folder. The workflow sends only the supported Worker settings to Wrangler via a temporary secrets file that is deleted on exit; the Infisical credentials do not go to Cloudflare. Release a new tag to apply Worker secret changes. To retire an old Worker binding, delete it in Cloudflare as well; Wrangler can preserve secret bindings omitted from an upload.

## Deploying the admin service to a VPS

1. Choose a dedicated HTTPS hostname (for example, `admin.vhsfamily.com`). Point it at the VPS and terminate TLS at a reverse proxy. The public Worker no longer serves the admin site or `/api/admin/*`.
2. Create a separate Google Web OAuth client with the exact callback `https://<admin-host>/auth/google`. Every admin must have signed into VHS Family with Google, and the verified Google email must match the app account and the Worker’s comma-separated `NUXT_ADMIN_EMAILS`.
3. In the Worker's Infisical folder, set `NUXT_ADMIN_EMAILS` and `NUXT_ADMIN_SERVICE_TOKEN` (use a random token, e.g. `openssl rand -hex 32`). In a **separate admin Infisical folder**, set the same `NUXT_ADMIN_SERVICE_TOKEN`, a **different** `NUXT_SESSION_PASSWORD`, and the admin client's `NUXT_OAUTH_GOOGLE_CLIENT_ID` and `NUXT_OAUTH_GOOGLE_CLIENT_SECRET`. Give the VPS its own Universal Auth identity with access only to the admin folder. The admin does not need D1/R2 credentials.
4. Release the Worker, then build and run the admin image from the same checkout. From `web/`:

   ```bash
   docker build -f admin/Dockerfile -t vhsfamily-admin .
   docker run -d --name vhsfamily-admin --restart unless-stopped \
     --env-file /secure/path/vhsfamily-admin.env -p 127.0.0.1:3004:3004 vhsfamily-admin
   ```

   The VPS env file holds the three `VHS_INFISICAL_*` bootstrap credentials, the admin `VHS_INFISICAL_SECRET_PATH`, and `NUXT_ADMIN_ORIGIN=https://<admin-host>` (no trailing slash). `NUXT_ADMIN_BACKEND_ORIGIN` defaults to `https://vhsfamily.com`. Proxy the admin hostname to the loopback port; do not expose it directly. Restart the container to pick up Infisical changes; rotate the shared token on both services together.
5. Verify the public site returns 404 for `/admin`; then sign into the admin hostname with an allowlisted account and check the dashboard. Verify a non-allowlisted Google account gets denied.

For local admin development, run `bun run dev:local` on port 3003 and `bun run dev:admin` on port 3004. Use a development Google client with `http://localhost:3004/auth/google`, a local admin allowlist, and the same local service token in both processes.

### Publishing native app downloads

The public `/downloads` page shows each link only once it's configured with an HTTPS URL. Add the following as [GitHub Actions repository variables](https://github.com/ramadasnet/vhsfamily/settings/variables/actions) before a tag deploy, or set them in `web/.env` before a local build. These are public URLs, not secrets.

| Variable                            | Release URL                                                        |
| ----------------------------------- | ------------------------------------------------------------------ |
| `NUXT_PUBLIC_IOS_TESTFLIGHT_URL`      | Public `https://testflight.apple.com/join/…` invite for the beta.    |
| `NUXT_PUBLIC_ANDROID_APK_URL`        | Cloudflare R2 URL for the signed Android release APK.                |
| `NUXT_PUBLIC_WINDOWS_INSTALLER_URL`  | Cloudflare R2 URL for the Windows Ripper installer (`.exe` or `.msi`). |

1. For iOS, add the build to an external testing group in [App Store Connect](https://appstoreconnect.apple.com/), then enable its public TestFlight invite after approval.
2. For Android and Windows, create a **separate** R2 bucket (e.g. `vhsfamily-downloads`) and [connect a public custom domain](https://developers.cloudflare.com/r2/buckets/public-buckets/#connect-a-bucket-to-a-custom-domain), such as `downloads.vhsfamily.com`. Keep the family media bucket private; don't enable its public access. Leave the `r2.dev` development URL disabled on the downloads bucket.
3. Upload only release artifacts to versioned object keys. Use the same Android signing key for updates, and register its certificate for Google sign-in as described in `android/README.md`. For example, from `web/`:

   ```bash
   bunx wrangler r2 object put vhsfamily-downloads/1.0.0/vhsfamily.apk --remote \
     --file /path/to/signed-release.apk --content-type application/vnd.android.package-archive \
     --content-disposition 'attachment; filename="vhsfamily.apk"'
   bunx wrangler r2 object put vhsfamily-downloads/1.0.0/vhs-ripper-setup.exe --remote \
     --file /path/to/ripper-setup.exe --content-type application/octet-stream \
     --content-disposition 'attachment; filename="vhs-ripper-setup.exe"'
   ```

4. Verify both object URLs return `200` with `Content-Disposition: attachment`, then set the variables to those URLs. For updates, publish at new object keys before changing the build variables and deploying the web app again. Leave the variable empty for any app that isn't released yet.

## Project layout

```
web/                     Nuxt project (web app + API), deployed to Cloudflare Workers
web/app/                 Nuxt app (pages, components, composables, middleware)
web/admin/               Separate Nuxt admin app and VPS container
web/server/api/          REST endpoints (albums, videos, upload, imports, family, invites)
web/server/routes/       OAuth callbacks (/auth/*) and authenticated media streaming (/media/*)
web/server/db/schema.ts  Drizzle schema (families, users, oauth_accounts, family_invites,
                         albums, videos, watch_progress, ai_jobs)
web/server/utils/        auth, media streaming, imports/, ai/, billing + Creem client, DTO mappers
web/server/tasks/        Scheduled Nitro tasks (daily storage usage report)
web/shared/              Types and helpers shared by client and server (plan limits, formatting)
web/tests/               Backend unit tests (bun test)
ios/                     SwiftUI app
android/                 Kotlin + Compose app
ripper/                  Tauri desktop VHS capture app
```

## Plans

Limits live in `shared/utils/plans.ts`. Free: 3 albums / 20 videos / 2 GB per file and 2 lifetime AI creations (extra creations can be bought as AI credits). Premium: unlimited albums and videos, 10 GB per file, 100 GB of included storage (overage is metered, never blocked) and 2 AI creations per UTC month (extras are metered against the credit wallet). Plan state and the AI gate live in `server/utils/billing.ts`; in development the plan can be toggled instantly from the Family page.

## Billing (Creem)

Billing is handled by Creem (https://creem.io), no SDK: `server/utils/creem.ts` calls the REST API with `$fetch`, webhooks arrive at `POST /api/webhooks/creem` (HMAC-SHA256 signature in `creem-signature`). Dashboard setup:

- **Premium product** – recurring subscription with two prepaid usage prices (`target_account: shared`):
  - _Storage meter_: event `storage_used`, aggregation `average` over property `gb`, unit GB, `free_allowance` 100. The `billing:storage` Nitro task (daily cron `0 2 * * *`, registered in `nuxt.config.ts` via `scheduledTasks` + the wrangler `triggers.crons`) sends one `gb` snapshot per family per UTC day.
  - _AI meter_: event `ai_creation`, aggregation `count`, `free_allowance` 2 (the included creations per UTC month).
- **AI credits product** – one-time top-up with a `customerCredits` feature crediting the `default` bucket (`NUXT_CREEM_CREDITS_ACCOUNT`). Free families spend these credits on extra AI creations; Premium metered usage is settled from the same prepaid wallet.
- `NUXT_CREEM_AI_CREDIT_PRICE` must equal the AI usage price's `unit_price` (minor units per creation) so the app can soft-block when the wallet can't cover an extra creation.
- Webhook: `<site>/api/webhooks/creem`, events `checkout.completed` + all `subscription.*`.

All variables are `NUXT_CREEM_*` – see `.env.example`. Without `NUXT_CREEM_API_KEY` billing is disabled: upgrades return 501 and usage reporting is skipped.

## Roadmap hooks

- **More import providers** – implement `MediaImportProvider` (`server/utils/imports/types.ts`) and register it in `server/utils/imports/index.ts`.
- **AI video stories** – `POST /api/albums/:id/story` and `requestAlbumStory()` in `server/utils/ai/album-cover.ts` are wired up and return 501 today; `ai_jobs` already has a `kind = 'album_story'`.
