# VHS Family

Netflix-style streaming for your own family videos. Nuxt 4 on Cloudflare Workers, videos in R2, metadata in D1.

## Stack

| Concern | Choice |
| --- | --- |
| Runtime / tooling | Bun, TypeScript, Nuxt 4 (Nitro `cloudflare_module` preset) |
| Database | Cloudflare D1 (SQLite) via `@nuxthub/core` + Drizzle ORM |
| Video storage | Cloudflare R2 (multipart uploads, HTTP range streaming) |
| Auth | `nuxt-auth-utils` – Google, Microsoft, X |
| Imports | Google Photos Picker API (provider abstraction in `server/utils/imports/`) |
| AI | OpenRouter – album cover images now, video stories later |
| UI | Vue 3 + Tailwind CSS 4 |

## Local development

```bash
bun install
cp .env.example .env        # fill in NUXT_SESSION_PASSWORD at minimum
bun run dev
```

Locally, D1 is emulated with a SQLite file in `.data/db/` and R2 with files under `.data/blob/`. Migrations run automatically on boot.

Without OAuth credentials you can still sign in at `http://localhost:3003/auth/dev` (dev only). Add `?name=…&email=…` to create additional test users, e.g. to try the invite flow.

## Configuring providers

Everything is read from environment variables – see `.env.example` for the exact names and the redirect URIs to register:

- **Google / Microsoft / X login** – `NUXT_OAUTH_<PROVIDER>_CLIENT_ID` / `_CLIENT_SECRET`.
- **Google Photos import** – enable the *Google Photos Picker API* in the same Google Cloud project; optionally set separate `NUXT_GOOGLE_PHOTOS_*` credentials.
- **AI covers** – `NUXT_OPENROUTER_API_KEY`, plus optional `NUXT_OPENROUTER_IMAGE_MODEL` / `NUXT_OPENROUTER_TEXT_MODEL`.

## Deploying to Cloudflare

```bash
bunx wrangler login
bunx wrangler d1 create vhsfamily-db          # copy database_id into CLOUDFLARE_D1_DATABASE_ID
bunx wrangler r2 bucket create vhsfamily-media

# secrets (repeat for every NUXT_* variable that holds a secret)
bunx wrangler secret put NUXT_SESSION_PASSWORD
bunx wrangler secret put NUXT_OAUTH_GOOGLE_CLIENT_ID
# ...

CLOUDFLARE_D1_DATABASE_ID=<id> bun run deploy
# = nuxt build && wrangler d1 migrations apply DB --remote && wrangler deploy
```

The build emits `.output/server/wrangler.json` with the `DB` (D1) and `BLOB` (R2) bindings and bundles the Drizzle migrations from `server/db/migrations`; `wrangler d1 migrations apply` runs them against the remote database before each deploy. Set `NUXT_PUBLIC_SITE_URL` to the deployed URL (and register the matching `/auth/*` redirect URIs with each OAuth provider) so invite links and sign-in callbacks resolve correctly.

## Project layout

```
app/                 Nuxt app (pages, components, composables, middleware)
server/api/          REST endpoints (albums, videos, upload, imports, family, invites)
server/routes/       OAuth callbacks (/auth/*) and authenticated media streaming (/media/*)
server/db/schema.ts  Drizzle schema (families, users, oauth_accounts, family_invites,
                     albums, videos, watch_progress, ai_jobs)
server/utils/        auth, media streaming, imports/, ai/, billing stub, DTO mappers
shared/              Types and helpers shared by client and server (plan limits, formatting)
```

## Plans

Limits live in `shared/utils/plans.ts`. Free: 3 albums / 20 videos / 2 GB per file. Premium: unlimited. Plan switching goes through `server/utils/billing.ts`, which is a stub until a payment provider is chosen; in development the plan can be toggled instantly from the Family page.

## Roadmap hooks

- **More import providers** – implement `MediaImportProvider` (`server/utils/imports/types.ts`) and register it in `server/utils/imports/index.ts`.
- **AI video stories** – `POST /api/albums/:id/story` and `requestAlbumStory()` in `server/utils/ai/album-cover.ts` are wired up and return 501 today; `ai_jobs` already has a `kind = 'album_story'`.
- **Billing** – implement `BillingProvider` in `server/utils/billing.ts`.
