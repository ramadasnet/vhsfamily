# VHS Family

Netflix-style streaming for your own family videos. The public Nuxt app runs on Cloudflare Workers or Bun, with videos in Cloudflare R2 and metadata in Cloudflare D1.

The Nuxt project (web app + the API used by every client) lives in `web/`; the native clients live in `ios/`, `android/` and `ripper/`. Unless stated otherwise, the commands and paths in this README are relative to `web/`. The root `Makefile` wraps the common commands (`make dev`, `make test`, `make deploy`, …) and can be run from the repository root.

## Stack

| Concern           | Choice                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Runtime / tooling | Nuxt 4 on Cloudflare Workers or Bun, TypeScript, SetMeUp                                       |
| Database          | Cloudflare D1 with Drizzle ORM (Worker binding or Bun REST API)                                |
| Media storage     | Cloudflare R2 (videos and photos, multipart uploads, range streaming)                          |
| Auth              | `nuxt-auth-utils` – Google, Microsoft, Apple                                                   |
| Imports           | Google Photos Picker API, background jobs on Cloudflare Queues (`server/utils/imports/`)       |
| AI                | OpenAI-compatible providers (OpenRouter default) – album cover images now, video stories later |
| UI                | Vue 3 + Tailwind CSS 4                                                                         |

## Local development

```bash
cd web
bun install
cp .env.example .env        # fill in VHS_session_password at minimum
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

Then copy the credentials file the `create` command wrote to `~/.cloudflared/<TUNNEL-ID>.json` into `.cloudflared/credentials.json` (git-ignored) and set the site URL to the tunnel hostname, either as `VHS_public_site_url` in `.env` or as `public_site_url` in the Infisical environment chosen by `VHS_infisical_environment`. Both override `web/settings.development.json` (localhost), and `.env` wins over Infisical. The site URL also sets the dev server's allowed host and the default Apple return URL. For example, with `https://example.com`, register these OAuth redirect URIs:

- `https://example.com/auth/google` and `https://example.com/auth/google-photos` (Google client)
- `https://example.com/auth/apple` (Apple Services ID, with domain `example.com`)
- `https://example.com/auth/microsoft` (Microsoft app registration)

Leave the `VHS_oauth_*_redirect_url` settings empty in dev unless you need to pin one. `bun run dev` generates `.cloudflared/config.yml` automatically and starts both processes; if the site URL is `localhost` or the credentials are missing it runs the dev server alone (`bun run dev:local` always skips the tunnel).

## Configuring providers

SetMeUp loads production defaults from `web/settings.json` and dev-only overrides from `web/settings.development.json`. SetMeUp reads nested settings from `VHS_` environment variables (for example, `VHS_creem_api_key` sets `creem.api.key`). `CLOUDFLARE_API_TOKEN` remains unprefixed. See [`web/.env.example`](web/.env.example) for settings and redirect URIs. The web sign-in screen only shows configured providers, in Google, Apple, Microsoft order.

- **Google / Microsoft login** – `VHS_oauth_<PROVIDER>_CLIENT_ID` / `_CLIENT_SECRET`.
- **Redirect URIs** – Register `<site>/auth/google`, `<site>/auth/google-photos`, `<site>/auth/apple` and `<site>/auth/microsoft`, where `<site>` is `VHS_public_site_url`. Apple uses that URL by default. Google and Microsoft use the host of the incoming request unless `VHS_oauth_<provider>_redirect_url` is set. Do not set the Google one, because it would also redirect the Google Photos consent to `/auth/google`.
- **Native Sign in with Google** – `POST /api/auth/google` accepts `{ idToken }` from Android Credential Manager and returns the same bearer-token response. The token is verified against Google's public keys; its audience must be one of `VHS_google_audience` (comma-separated Web client IDs, default `VHS_oauth_google_client_id`). It links to the same `google` account as the web login.
- **Google Photos import** – enable the _Google Photos Picker API_ in the same Google Cloud project; optionally set separate `VHS_google_photos_*` credentials.
- **AI covers** – any OpenAI-compatible provider; see [AI providers](#ai-providers).

### AI providers

AI features are enabled when the provider has a base URL, an API key and a model: album covers need the image model, text helpers need the text model. OpenRouter is the default, so existing `VHS_openrouter_api_key`, `VHS_openrouter_image_model` and `VHS_openrouter_text_model` settings keep working unchanged. The `VHS_ai_*` settings win over them; an OpenRouter provider still falls back to the `openrouter_*` key and models.

| Setting                                                                                          | Purpose                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VHS_ai_provider`                                                                                | `openrouter` (default), `openai`, `together`, `groq`, `mistral`, `deepseek`, `ollama` or `custom`. A preset sets the base URL.                                                                            |
| `VHS_ai_base_url`                                                                                | Any OpenAI-compatible base URL including the version, e.g. `https://api.openai.com/v1`. Overrides the preset; with no provider it means `custom`.                                                         |
| `VHS_ai_api_key`                                                                                 | Sent as `Authorization: Bearer <key>`. Keyless local servers still need a placeholder such as `ollama`.                                                                                                   |
| `VHS_ai_text_model` / `VHS_ai_image_model`                                                       | Model IDs as the provider names them.                                                                                                                                                                     |
| `VHS_ai_headers`                                                                                 | Optional extra headers as a JSON object, e.g. `{"cf-aig-authorization":"Bearer <token>"}`.                                                                                                                |
| `VHS_ai_image_provider`, `VHS_ai_image_base_url`, `VHS_ai_image_api_key`, `VHS_ai_image_headers` | Optional separate image provider. Without them images use the text provider. The key and headers are reused when the base URL matches; an OpenRouter image provider falls back to the `openrouter_*` key. |

Covers are created through one of two image APIs, chosen from the image provider:

- **OpenRouter** (`openrouter` provider or an `openrouter.ai` URL): `POST /images` with the aspect ratio and up to four video frames as reference images. Only these requests send OpenRouter's `HTTP-Referer` and `X-Title` headers.
- **Everyone else**: the OpenAI `POST /images/generations` with the prompt and a `1536x1024` size; reference frames are not sent. Results may be base64 or a URL. Groq, Mistral, DeepSeek and Ollama have no image endpoint, so pair them with an image provider that does (OpenAI, Together, OpenRouter or a vLLM/LiteLLM server). Providers that only return images from chat completions are not supported. A gateway URL in front of OpenRouter needs the provider name `openrouter` to keep the OpenRouter image API.

Provider errors are logged as `[ai] <provider> <action> failed: <status> <reason>` without keys; users see a generic message.

```sh
# OpenAI for text and images
VHS_ai_provider=openai
VHS_ai_api_key=sk-...
VHS_ai_text_model=gpt-4o-mini
VHS_ai_image_model=gpt-image-1

# Groq for text, the existing OpenRouter settings for covers
VHS_ai_provider=groq
VHS_ai_api_key=gsk_...
VHS_ai_text_model=llama-3.3-70b-versatile
VHS_ai_image_provider=openrouter

# Local Ollama for text, Together FLUX for covers
VHS_ai_provider=ollama
VHS_ai_base_url=http://ollama:11434/v1
VHS_ai_api_key=ollama
VHS_ai_text_model=llama3.2
VHS_ai_image_provider=together
VHS_ai_image_api_key=...
VHS_ai_image_model=black-forest-labs/FLUX.1-schnell

# OpenRouter through Cloudflare AI Gateway
VHS_ai_provider=openrouter
VHS_ai_base_url=https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/openrouter
VHS_ai_api_key=sk-or-...
VHS_ai_headers={"cf-aig-authorization":"Bearer <gateway token>"}
```

In Infisical drop the `VHS_` prefix if you like (`ai_api_key`).

### Sign in with Apple

In Apple Developer, enable **Sign in with Apple** on the primary App ID. For web sign-in (also used by the apps' browser sign-in), create a **Services ID** associated with that App ID and register your site's domain and exact HTTPS return URL, e.g. `https://vhsfamily.com/auth/apple`. Create a Sign in with Apple key for that App ID and download its `.p8` file. HTTPS on a registered domain is required; use a tunnel for local testing, not a localhost return URL.

| Server environment variable    | Value                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VHS_oauth_apple_client_id`    | The Services ID, not the iOS bundle identifier.                                                                                                                                                                  |
| `VHS_oauth_apple_team_id`      | The Apple Developer Team ID.                                                                                                                                                                                     |
| `VHS_oauth_apple_key_id`       | The ID of the Sign in with Apple key.                                                                                                                                                                            |
| `VHS_oauth_apple_private_key`  | The complete `.p8` PEM, including its header and footer. Use literal `\n` for line breaks in a single-line secret. Never commit it or include it in an app build.                                                |
| `VHS_oauth_apple_redirect_url` | Optional. Defaults to `VHS_public_site_url` + `/auth/apple` (never the request host). Set it only if the registered HTTPS return URL differs. Apple POSTs to this URL; keep it reachable without authentication. |
| `VHS_apple_bundle_id`          | The iOS app's bundle identifier, normally `com.vhsfamily.app`. Required for native Sign in with Apple only.                                                                                                      |

Set the shared web session secret `VHS_session_password` (at least 32 characters) and point `VHS_public_site_url` at the HTTPS site. The four Apple credentials above plus the site URL enable the browser option. Native iOS sign-in needs only `VHS_apple_bundle_id` and the Sign in with Apple capability on the signed app; the server verifies the identity token and its bundle ID audience at `POST /api/auth/apple`. See [iOS setup](ios/README.md) for signing the app.

### Secrets from Infisical

Create a machine identity with Universal Auth and read access to the project environment, then inject the case-sensitive `VHS_infisical_*` bootstrap settings into the container or local `.env`. These override the `infisical` block in `web/settings.json` before SetMeUp connects; bootstrap settings are not read from Infisical. The `VHS_` prefix is optional for app settings in Infisical: both `session_password` and `VHS_session_password` work, and the prefixed name wins if both exist. Keep `CLOUDFLARE_API_TOKEN` unprefixed. SetMeUp applies Infisical settings over the JSON defaults; nonempty environment values win over Infisical and still require `VHS_` for app settings. Secrets in the selected folder win over imported ones with the same name.

| Old variable                  | New variable                 | Purpose and default                                                                          |
| ----------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------- |
| `VHS_INFISICAL_CLIENT_ID`     | `VHS_infisical_clientId`     | Universal Auth client ID. Unset disables Infisical unless required.                          |
| `VHS_INFISICAL_CLIENT_SECRET` | `VHS_infisical_clientSecret` | Universal Auth secret. Required when a client ID is set.                                     |
| `VHS_INFISICAL_PROJECT_ID`    | `VHS_infisical_projectId`    | Project ID. Required when a client ID is set.                                                |
| `VHS_INFISICAL_ENVIRONMENT`   | `VHS_infisical_environment`  | Environment slug; defaults to `prod`.                                                        |
| `VHS_INFISICAL_SECRET_PATH`   | `VHS_infisical_secretPath`   | Secret folder; defaults to `/`.                                                              |
| `VHS_INFISICAL_SITE_URL`      | `VHS_infisical_siteUrl`      | Instance URL; defaults to `https://app.infisical.com`. HTTPS is required except on loopback. |
| `VHS_REQUIRE_INFISICAL`       | `VHS_infisical_required`     | Set to `true` to require a client ID. Defaults to `false`, except in the admin image.        |

`bun run dev`, `bun run dev:local`, `bun run dev:admin` and both production container entrypoints use SetMeUp to read Infisical once at startup. The production Worker requires Infisical and reads it once per isolate on its first application request or scheduled run. Builds and release workflows do not fetch runtime settings. Restart the container or deploy a new Worker version after changing a setting.

### Renaming settings at deployment

For both services, replace `NUXT_` with `VHS_` and lowercase the suffix for each environment key below. In Infisical, drop `NUXT_` and use the lowercase name with or without `VHS_`. Old uppercase `VHS_` app settings are not read. Startup discards old `NUXT_` and `NITRO_` overrides. Keep the existing session password **value** to keep cookies and native bearer tokens valid.

| Prefix change                              | Suffixes (expand braces for individual keys)                                                                                                                                              |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `ADMIN_{EMAILS,SERVICE_TOKEN,ORIGIN,BACKEND_ORIGIN}`, `APPLE_BUNDLE_ID`, `GOOGLE_AUDIENCE`                                                                                                |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `SESSION_{NAME,PASSWORD,MAX_AGE,COOKIE_PATH,COOKIE_HTTP_ONLY,COOKIE_SECURE,COOKIE_SAME_SITE}`                                                                                             |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `OAUTH_GOOGLE_{CLIENT_ID,CLIENT_SECRET,REDIRECT_URL}`, `OAUTH_APPLE_{CLIENT_ID,TEAM_ID,KEY_ID,PRIVATE_KEY,REDIRECT_URL}`, `OAUTH_MICROSOFT_{CLIENT_ID,CLIENT_SECRET,TENANT,REDIRECT_URL}` |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `GOOGLE_PHOTOS_{CLIENT_ID,CLIENT_SECRET}`, `OPENROUTER_{API_KEY,IMAGE_MODEL,TEXT_MODEL}`                                                                                                  |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `CREEM_{API_KEY,WEBHOOK_SECRET,PREMIUM_PRODUCT_ID,CREDITS_PRODUCT_ID,AI_EVENT_NAME,STORAGE_EVENT_NAME,CREDITS_ACCOUNT,AI_CREDIT_PRICE}`                                                   |
| `NUXT_<SUFFIX>` → `VHS_<lowercase suffix>` | `PUBLIC_{APP_NAME,SITE_URL,IOS_TESTFLIGHT_URL,ANDROID_APK_URL,WINDOWS_INSTALLER_URL}`                                                                                                     |

Rename `CLOUDFLARE_ACCOUNT_ID` → `VHS_cloudflare_account_id`, `CLOUDFLARE_D1_DATABASE_ID` → `VHS_d1_database_id`, and `CLOUDFLARE_R2_BUCKET` → `VHS_r2_bucket`. Use the [Infisical bootstrap table](#secrets-from-infisical) to rename the startup variables. `CLOUDFLARE_API_TOKEN` does not change. Move any download URL values from GitHub Actions variables to the runtime environment/Infisical.

### Outbound email

VHS Family emails family invitations. When someone enters an address on the Family page or in the mobile apps, `POST /api/family/invites` saves the invite, sends the email and returns the link with an `emailStatus`: `sent` (accepted by the mail service, not yet proof of delivery), `failed`, `limited` or `unavailable`. The link works in every case, and an invite without an address sends nothing.

- **Sender:** `VHS_mail_from` (default `invites@vhsfamily.com`). Replies go to the contact address in `web/shared/legal/index.ts`.
- **Worker:** uses the `EMAIL` [send binding](https://developers.cloudflare.com/email-service/configuration/send-bindings/) in `wrangler.toml`; it needs no token. Onboard the sender's domain under **Compute > Email Service > Email Sending**. The [Workers Paid plan](https://developers.cloudflare.com/email-service/platform/pricing/) is required to email any address: on Workers Free only verified destination addresses are accepted, and other invitations fail with `E_RECIPIENT_PLAN_RESTRICTED` in the Worker logs.
- **Bun:** uses SMTP, by default Cloudflare's (`smtp.mx.cloudflare.net:465`, implicit TLS, user `api_token`). Set `VHS_smtp_password` or use `CLOUDFLARE_API_TOKEN` with **Email Sending: Edit**. A custom `VHS_smtp_host` or `VHS_smtp_user` never receives the shared token. Use `VHS_smtp_port` and `VHS_smtp_secure` to configure the relay; when implicit TLS is disabled the transport requires STARTTLS.
- **Development:** sends only with an explicit `VHS_smtp_password`, because anyone who reaches a dev server can sign in as a dummy user. `wrangler dev --local` writes the emails to local files instead of sending them.
- **Limits** (`web/server/utils/invite-email.ts`): 20 emails a day per user, 40 per family and 3 per address, and 10 minutes before a family can email the same address again. The `invite_emails` table counts them with hashed addresses and drops rows after a day, at the next email.

Migration `0009_invite_emails` adds that table and the nullable `family_invites.emailed_at`, without a backfill. To roll it back in development or testing, stop the app, switch back to the previous revision, and drop the table and the column.

## Deploying the public app to Cloudflare Workers

Add the `vhsfamily.com` zone to the Cloudflare account. Reuse the production D1 database `vhsfamily` and the existing private R2 bucket. If setting up a new account, create any missing resources from `web/`:

```bash
bunx --no-install wrangler d1 create vhsfamily
bunx --no-install wrangler r2 bucket create vhsfamily-media
bunx --no-install wrangler queues create vhsfamily-imports
```

The `vhsfamily-imports` queue must exist before the first deploy that includes it, or `wrangler deploy` fails.

`wrangler.toml` configures the custom domain, `DB` and `BLOB` bindings, the `IMPORTS` queue (producer and consumer), Workers Logs (observability), the billing trigger (every five minutes from 02:00 UTC through the end of the day, with one successful run per UTC day) and the import resume trigger (every five minutes). The build writes the runnable config to `.output-worker/server/wrangler.json`, replacing the placeholder database ID from the environment. Resolve conflicting DNS records or routes before attaching the custom domain.

Create a public Infisical Universal Auth identity with read access to the public folder. Set `VHS_session_password` (at least 32 characters), at least one complete web OAuth provider, and [optional app settings](#configuring-providers) there. Register callbacks for enabled providers (e.g. `https://vhsfamily.com/auth/google`, `/auth/microsoft`, or `/auth/apple`); for billing, register `https://vhsfamily.com/api/webhooks/creem`. The Worker needs no D1 REST token or R2 S3 credentials.

Every push to `master`, including a PR merge, triggers `.github/workflows/deploy.yml`, except Android-only pushes (`android/**`), which publish the Android app instead. You can also use **Run workflow** on `master`. It checks both apps, builds the Worker, applies D1 migrations once, and deploys with Wrangler before publishing the separate admin image. From clean, up-to-date local `master`, `make deploy` pushes committed changes without tagging. Android Play publishing is described in [android/README.md](android/README.md).

| [GitHub Actions secret](https://github.com/ramadasnet/vhsfamily/settings/secrets/actions) | What to set                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`                                                                    | Account: **Workers Scripts: Edit**, **D1: Edit**, **Queues: Edit**, and **Workers R2 Storage: Edit** (for the [music](#cloud-highlights)); zone: **Workers Routes: Edit** for `vhsfamily.com`. |
| `VHS_CLOUDFLARE_ACCOUNT_ID` or `CLOUDFLARE_ACCOUNT_ID`                                    | Cloudflare account ID. If both are set, the `VHS_` secret wins.                                                                                                                                                                         |
| `VHS_D1_DATABASE_ID` or `CLOUDFLARE_D1_DATABASE_ID`                                       | Production D1 UUID. If both are set, the `VHS_` secret wins.                                                                                                                                                                            |
| `VHS_INFISICAL_CLIENT_ID`, `VHS_INFISICAL_CLIENT_SECRET`, `VHS_INFISICAL_PROJECT_ID`      | Public Infisical bootstrap, installed as the matching case-sensitive `VHS_infisical_*` Worker secrets.                                                                                                                                  |

Optional Actions variables: `CLOUDFLARE_R2_BUCKET` (default `vhsfamily-media`), `VHS_INFISICAL_ENVIRONMENT` (default `prod`), `VHS_INFISICAL_SECRET_PATH` (default `/`), and `VHS_INFISICAL_SITE_URL` (default `https://app.infisical.com`). The workflow writes the Infisical values or their defaults as Worker secrets on every deploy.

For a manual deploy, export `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, and `CLOUDFLARE_API_TOKEN` (and `CLOUDFLARE_R2_BUCKET` if needed). Put the case-sensitive [Infisical bootstrap settings](#secrets-from-infisical) in a private JSON file, then run:

```bash
bun run build:worker
bunx --no-install wrangler d1 migrations apply DB --config .output-worker/server/wrangler.json --remote
bunx --no-install wrangler deploy --config .output-worker/server/wrangler.json --secrets-file /secure/path/worker-secrets.json
```

Verify `/api/auth/providers`, sign-in, upload, and seeking during playback. For a local-only test build, use `VHS_worker_preview=true bun run build:worker`, apply migrations with `--local`, and run `wrangler dev --local --test-scheduled` with the same config and persistence directory. Supply a test `VHS_session_password` with `--var`. Only this preview build allows `/auth/dev`; do not deploy it.

Migration `0008_family_deletion` adds a nullable deletion marker and does not backfill existing families. To roll it back in development or testing, stop the app, switch back to the previous revision, and restore the pre-migration SQLite backup (or recreate a disposable local database using the previous migrations). Do not clear a deletion marker to recover data: completed billing or media cleanup cannot be reversed by rolling back the schema.

## Public Bun/VPS alternative

Set `VHS_cloudflare_account_id` and `VHS_d1_database_id` for the existing database, and `VHS_r2_bucket` for the existing private media bucket (default: `vhsfamily-media`). D1 REST uses `VHS_d1_api_token` or falls back to `CLOUDFLARE_API_TOKEN` with **D1: Edit**. R2 uses `VHS_r2_api_token_value` and `VHS_r2_api_token_id`, or falls back to `CLOUDFLARE_API_TOKEN` and `VHS_cloudflare_api_token_id`. The token must have R2 object read/write access to the bucket; its ID is the S3 access key and SHA-256 of the token value is the S3 secret key. Prefer separately scoped tokens.

To run migrations independently from `web/`, run `bun run db:migrate:remote` with `VHS_cloudflare_account_id`, `VHS_d1_database_id` and either `VHS_d1_api_token` or `CLOUDFLARE_API_TOKEN`.

### Manual deployment

Use `bun run build` and `bun run start`, or build the image with `docker build -t vhsfamily .` from `web/`. Run it behind an HTTPS proxy. Provide production settings or the Infisical bootstrap, a session password of at least 32 characters, and one complete web OAuth provider. `VHS_public_site_url` defaults to `https://vhsfamily.com`.

```bash
docker run -d --name vhsfamily --restart unless-stopped \
  --env-file /secure/path/vhsfamily.env -p 127.0.0.1:3003:3003 vhsfamily
```

Stage the container against the existing resources first. Verify sign-in, media seeking and multipart uploads, then switch the domain from the Worker to the proxy without changing hostnames or OAuth callback URLs. Stop scheduling the Worker's billing cron before running the new scheduler with billing enabled. In-flight uploads from the old Worker binding may need to be restarted.

## Admin settings in Dokploy

Create a Docker application on the same Dokploy VPS as RAGPulse using `ghcr.io/ramadasnet/vhsfamily-admin:latest` (port `3004`). CI publishes AMD64/ARM64 images tagged with the full SHA and `latest`. If the package is private, configure `ghcr.io` with a GitHub username and a classic PAT with `read:packages`.

| GitHub Actions secret  | What to set                                                                   |
| ---------------------- | ----------------------------------------------------------------------------- |
| `DOKPLOY_URL`          | Dokploy base URL, reachable from GitHub Actions and without a trailing slash. |
| `DOKPLOY_API_KEY`      | Dokploy API key (Settings → Profile → API/CLI).                               |
| `DOKPLOY_ADMIN_APP_ID` | Admin's `applicationId` (the last segment of its Dokploy URL).                |

If either URL or API key is unset, CI publishes the image but skips redeployment. When both are set, the app ID is required.

1. Use a dedicated HTTPS hostname, such as `portal.example.com`. The public app does not serve the admin site or `/api/admin/*`. Create a separate Google Web OAuth client with the exact callback `https://<admin-host>/auth/google`. Every admin must have signed into VHS Family with Google, and the verified Google email must match the app account and the backend's comma-separated `VHS_admin_emails`.
2. In the backend's settings, set `VHS_admin_emails` and `VHS_admin_service_token` (use a random token, e.g. `openssl rand -hex 32`). In a **separate admin Infisical folder**, set the same `VHS_admin_service_token`, a **different** `VHS_session_password`, and the admin client's `VHS_oauth_google_client_id` and `VHS_oauth_google_client_secret`. Give the admin application its own Universal Auth identity with access only to the admin folder. It does not need D1/R2 credentials. If the backend has only one of the two settings, blank emails or a token under 32 characters, the public app still starts, logs `[vhs] Admin API disabled` and answers its admin API with 503.
3. In the admin application's Dokploy environment, set `VHS_infisical_clientId`, `VHS_infisical_clientSecret`, `VHS_infisical_projectId`, the admin `VHS_infisical_secretPath`, and `VHS_admin_origin=https://<admin-host>` (no trailing slash). `VHS_admin_backend_origin` defaults to `https://vhsfamily.com`; override it with the public app's HTTPS origin if different. Restart the application to pick up Infisical changes; rotate the shared token on both services together.
4. Verify the public site returns 404 for `/admin`; then sign into the admin hostname with an allowlisted account and check the dashboard. Verify a non-allowlisted Google account gets denied.

For local admin development, run `bun run dev:local` on port 3003 and `bun run dev:admin` on port 3004. Use a development Google client with `http://localhost:3004/auth/google`, a local admin allowlist, and the same local service token in both processes.

### Publishing native app downloads

The public `/downloads` page shows each link only once it's configured with an HTTPS URL. Set these in the runtime environment or Infisical, or in `web/.env` for local development. These are public URLs, not secrets.

| Variable                           | Release URL                                                            |
| ---------------------------------- | ---------------------------------------------------------------------- |
| `VHS_public_ios_testflight_url`    | Public `https://testflight.apple.com/join/…` invite for the beta.      |
| `VHS_public_android_apk_url`       | Cloudflare R2 URL for the signed Android release APK.                  |
| `VHS_public_windows_installer_url` | Cloudflare R2 URL for the Windows Ripper installer (`.exe` or `.msi`). |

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

4. Verify both object URLs return `200` with `Content-Disposition: attachment`, then set the variables to those URLs. For updates, publish at new object keys before changing the settings and restarting the container. Leave the variable empty for any app that isn't released yet.

## Project layout

```
web/                     Nuxt project (web app + API), deployed on Workers or Bun
web/app/                 Nuxt app (pages, components, composables, middleware)
web/admin/               Separate Nuxt admin app and container
web/server/api/          REST endpoints (albums, videos, upload, imports, family, invites)
web/server/routes/       OAuth callbacks (/auth/*) and authenticated media streaming (/media/*)
web/server/db/schema.ts  Drizzle schema (families, users, oauth_accounts, family_invites,
                         albums, videos, watch_progress, ai_jobs)
web/server/utils/        auth, media streaming, imports/, ai/, billing + Creem client, DTO mappers
web/server/tasks/        Scheduled Nitro tasks (daily storage usage report)
web/shared/              Types and helpers shared by client and server (plan limits, formatting)
web/tests/               Backend unit tests (bun test)
highlights/              Cloud highlights Worker (FilmContainer DO, StorageGateway, Workers AI) and Python/ffmpeg engine
ios/                     SwiftUI app
android/                 Kotlin + Compose app
ripper/                  Tauri desktop VHS capture app
```

## Media locations and Timeline

The web Timeline groups each family's albums by the capture month of their media, falling back to the date added when a capture date isn't available. Media details and Timeline entries show city-level place names when available and coordinates otherwise, with links to OpenStreetMap. VHS Family reads EXIF from JPEG, PNG and TIFF photos and location metadata from QuickTime/MP4 on ingest. The [Google Photos Picker and Library APIs](https://developers.google.com/photos/picker/guides/media-items) don't return GPS coordinates in the item metadata. Google strips EXIF location from photo downloads and delivers transcoded videos, which may not retain GPS. Upload the unmodified original directly to preserve available GPS. For a web upload or Google Photos import, you can search for and choose a fallback city; its center is used only for items with no usable GPS. Existing media without coordinates isn't changed automatically.

Set the server-only `VHS_geocoding_locationiq_key` for [LocationIQ](https://locationiq.com/pricing) and optionally `VHS_geocoding_geoapify_key` for [Geoapify](https://www.geoapify.com/pricing/), which also works on its own. Geoapify is used if LocationIQ is unavailable, rate-limited, or finds no city. No Google Geocoding API is used. Without either key, the city picker is hidden and GPS coordinates still work. City searches and rounded GPS coordinates are sent to the configured providers; the media itself isn't sent. GPS place names are resolved after ingest or in the background when viewers open the Timeline or media details, so missing names may appear on a later visit. Reusable reverse lookup results expire after 48 hours; matched city labels stay on the media.

## Background imports

Google Photos imports run on the server, so they keep going when the user leaves the page or closes the browser. `POST /api/imports/:provider/jobs` stores an `import_jobs` row and one `import_items` row per picked video or photo in D1, then sends one `IMPORTS` queue message per item. The consumer (one message at a time, up to four in parallel) claims the item with a 20-minute lease, refreshes the Google token with the stored refresh token, streams the file into R2 in equal 8 MiB multipart parts and marks the item done. Transient failures (network, 5xx, 429) are attempted up to three times in total; others (lost Google access, plan limits) fail the item, and the import page offers to retry failed items. Google media URLs expire after an hour, so older items are re-listed from the picking session first. The `imports:resume` task re-sends items whose message was lost or whose lease ran out. The import page polls `GET /api/imports/:provider/jobs` for progress.

Without the queue binding (Bun, or the local Worker preview), items run in-process and the resume task continues them every minute (Bun) or every five minutes (Worker cron). Each queue invocation has 15 minutes of wall time; the CPU used to copy a file is small, but very large videos on slow Google downloads can exceed that and fail after three attempts. File size follows the plan limit (2 GB Free, 10 GB Premium).

## Cloud highlights

Cloud album highlights render highlight films on Cloudflare instead of on the user's phone. The feature is **off by default** (`VHS_highlights_enabled=false`) and is only available on Cloudflare Workers (Bun/VPS builds leave it disabled).

- **Architecture:** the public Worker owns the job state machine in D1 (`highlight_jobs`, `highlight_usage`, `media_analysis`, `highlight_consents`) and drives each step through the `vhsfamily-highlights` queue (`HIGHLIGHT_STEPS`) plus the `highlights:sweep` cron (every five minutes). A separate private Worker (`highlights/`, bound via service binding `HIGHLIGHTS`, no public route) owns the `FilmContainer` Durable Object, `StorageGateway` (scoped R2 access with no internet or credentials in the container) and Workers AI calls.
- **Settings:** defaults live under `highlights` in `web/settings.json` and can be overridden with `VHS_highlights_*` (see `web/.env.example`): feature toggle, monthly per-album/member film limit, per-film edit limit, service-wide concurrency limit and per-run item sample limit, per-film/per-family/monthly USD caps ($0.50, $2 and $15), limits for uploaded music (tracks per member, size, length), model names and token prices for `title`, `caption` and `judge` (empty or `off` disables a model step), container instance size/pricing, draft retention days, and consent version. Invalid settings fail safe by disabling the feature.
- **What the caps count:** only what making films costs: the film container's time and processor use, and Workers AI calls, at the prices in the settings. The Cloudflare bill for storage, egress, the website and everything else is not in them. At the family or monthly cap, new films are refused until the next UTC month.
- **Music:** `GET /api/music` lists the app's ten CC0 tracks (also while cloud films are off, so apps can use them in films made on the phone), the member's own uploads, and the upload limits. Each item has a `url` that streams it. A film or re-edit takes `music: {kind: "track" | "upload", id}` or `null`.
    - **Built-in tracks** are in `highlights/music/`; see [Music](highlights/README.md#music) to change them. The deploy workflow's `music` job copies them to `music/` in the media bucket. Run `cd web && bun run music` once to have them in local development.
    - **Uploads:** `POST /api/music?title=<name>&rights=true` with the file as the body and its `Content-Length`. `rights=true` is the member's confirmation that they may use the music. MP3, M4A, WAV and FLAC are accepted, judged by content. An upload belongs to the member: nobody else in the family can see, play or use it. It counts towards the family's storage, and is deleted by `DELETE /api/music/upload/:id`, with the account or family, or when the member leaves the family.
- **On the website:** the album page shows the "Highlights film" section (`web/app/components/highlights/`) while films can be made, while Premium is needed, or while the member still has films or a consent to withdraw. Otherwise it shows nothing. `GET /api/albums/:id/highlights` returns the member's films, what is left this month, the limits and the consent state. `GET /api/highlights` is public and says only whether the feature is available; the draft highlights sections in the privacy policy and terms (`web/shared/legal/`, marked `feature: "highlights"`) appear only when it is. Refusals carry a `data.code`, which clients turn into their own text.
- **Consent:** members agree before their first film, and separately (optional) to AI models seeing still pictures. The version they agree to is `VHS_highlights_consent_version` plus the AI steps that are switched on (`draft-1+title`), so everyone is asked again when the version changes or another AI step is switched on. The consent text, privacy policy and terms say that the models run at Cloudflare: change those texts before you configure a model that runs elsewhere. The text also names how long an unsaved film is kept, so raise `VHS_highlights_consent_version` whenever you change `VHS_highlights_draft_days`.
- **Ready email:** the member gets an email each time a film or a change to it is ready, if email is configured.
- **Enabling in production:** `web/wrangler.toml` does not declare the `HIGHLIGHTS` binding or `vhsfamily-highlights` queue by default so merges stay safe while off. Set the GitHub Actions repository variable `VHS_BUILD_HIGHLIGHTS=true` to create the queue (if missing), build and deploy `vhsfamily-highlights` with its container image, and wire the bindings into the public Worker. The feature remains dormant until `VHS_highlights_enabled=true` is also set in runtime settings / Infisical.
    1. Have a lawyer check the consent text (`highlights.consent` in `web/shared/i18n/`) and the draft sections in `web/shared/legal/`, then set `VHS_highlights_consent_version` to a version that isn't a draft.
    2. Check that the deploy's `music` job has copied the built-in tracks.
    3. Set the repository variable `VHS_BUILD_HIGHLIGHTS=true` and run the deploy workflow.
    4. Set `VHS_highlights_enabled=true` in Infisical, deploy a new Worker version so it is read, and make one film as a test.
- **Monitoring:** `GET /api/internal/admin/highlights` (`requireAdmin`) reports aggregate counts by state/error and the current UTC month's spend and caps, with no private identifiers.
- **Migration rollback:** migration `0010_early_inertia` only adds four new tables (`highlight_consents`, `highlight_jobs`, `highlight_usage`, `media_analysis`) with no backfill or changes to existing tables. To roll back permanently, stop the app, switch back to the previous revision, and drop those four tables; returning to this revision later also requires restoring the tables or applying a new migration because D1 still records `0010_early_inertia` as applied. Migration `0011_music_uploads` only adds the table `music_uploads`; roll it back the same way, and delete `families/*/music/` from the bucket.

## Account and family deletion

Open **Account settings → Danger zone** from your profile menu. Deleting your account removes your sign-in, personal data and the music you uploaded. If you are the only member of your family, it also removes your family library and cancels any subscription. If you are a member of a shared family, media you added stays with that family.

The owner of a shared family must delete that family before deleting their own account. **Delete family** permanently removes the shared library, invitations, and imports and cancels any subscription. Each member keeps their account and gets a new, empty family. The owner is signed out and can sign back in to delete their own account.

## Plans

Limits live in `shared/utils/plans.ts`. Free: 3 albums / 20 videos / 2 GB per file and 2 lifetime AI creations (extra creations can be bought as AI credits). Premium: unlimited albums and videos, 10 GB per file, 100 GB of included storage (overage is metered, never blocked) and 2 AI creations per UTC month (extras are metered against the credit wallet). Plan state and the AI gate live in `server/utils/billing.ts`; in development the plan can be toggled instantly from the Family page.

## Billing (Creem)

Billing is handled by Creem (https://creem.io), no SDK: `server/utils/creem.ts` calls the REST API with `$fetch`, webhooks arrive at `POST /api/webhooks/creem` (HMAC-SHA256 signature in `creem-signature`). Dashboard setup:

- **Premium product** – recurring subscription with two prepaid usage prices (`target_account: shared`):
  - _Storage meter_: event `storage_used`, aggregation `average` over property `gb`, unit GB, `free_allowance` 100. The in-process scheduler starts the `billing:storage` task at or after 02:00 UTC, using a unique D1 claim per date across replicas. If the task throws, the scheduler releases the claim and retries on the next tick. Creem deduplicates the per-family daily event IDs. The scheduler does not replay previous days or recover a claim if the container stops mid-run.
  - _AI meter_: event `ai_creation`, aggregation `count`, `free_allowance` 2 (the included creations per UTC month).
- **AI credits product** – one-time top-up with a `customerCredits` feature crediting the `default` bucket (`VHS_creem_credits_account`). Free families spend these credits on extra AI creations; Premium metered usage is settled from the same prepaid wallet.
- `VHS_creem_ai_credit_price` must equal the AI usage price's `unit_price` (minor units per creation) so the app can soft-block when the wallet can't cover an extra creation.
- Webhook: `<site>/api/webhooks/creem`, events `checkout.completed` + all `subscription.*`.

All variables are `VHS_creem_*` – see `.env.example`. Without `VHS_creem_api_key` billing is disabled: upgrades return 501 and usage reporting is skipped.

## Roadmap hooks

- **More import providers** – implement `MediaImportProvider` (`server/utils/imports/types.ts`) and register it in `server/utils/imports/index.ts`.
