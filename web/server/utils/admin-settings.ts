import defaults from "../../settings.json"
import type {AdminSettingGroup, AdminSettingItem, AdminSettings} from "../../shared/types/admin"
import {parseHighlights} from "./highlights/settings"
import {configuredLoginProviders} from "./login-providers"
import {runtimeSettings} from "./runtime-settings"
import type {Settings} from "./settings"

type SettingType = AdminSettingItem["type"]

interface SettingField {
    key: string
    envKey: string
    label: string
    type: SettingType
    secret?: boolean
    read: (settings: Settings) => unknown
    defaultValue?: string | number | boolean
    effective?: (settings: Settings, runtime: ReturnType<typeof runtimeSettings>) => string | null
}

interface SettingGroupDescriptor {
    id: string
    title: string
    description: string
    status?: (settings: Settings, runtime: ReturnType<typeof runtimeSettings>, opts: AdminSettingsOptions) => string | undefined
    fields: SettingField[]
}

export interface AdminSettingsOptions {
    emailBinding?: boolean
    /** The film Worker and its queue are deployed. */
    highlightsBinding?: boolean
    isWorker?: boolean
    isDev?: boolean
    infisicalLoaded?: boolean
}

function isInfisicalActive(settings: Settings, opts: AdminSettingsOptions): boolean {
    if (opts.infisicalLoaded !== undefined) return opts.infisicalLoaded
    return Boolean(
        settings.infisicalLoaded ||
        (isSecretConfigured(settings.infisical.clientId) &&
            isSecretConfigured(settings.infisical.clientSecret) &&
            settings.infisical.projectId.trim())
    )
}

const providerLabels: Record<string, string> = {google: "Google", apple: "Apple", microsoft: "Microsoft"}

/** Removes embedded userinfo credentials from a URL string without altering clean URLs. */
function sanitizeUrl(value: string): string {
    const parsed = URL.parse(value)
    if (parsed) {
        if (!parsed.username && !parsed.password) return value
        parsed.username = ""
        parsed.password = ""
        return parsed.href
    }
    return value
        .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/?#]*@/g, "$1")
        .replace(/^(\s*\/\/)[^/?#]*@/, "$1")
}

/** Checks whether a secret setting holds any non-empty credential value. */
function isSecretConfigured(value: unknown): boolean {
    if (typeof value === "string") return value.trim().length > 0
    if (value && typeof value === "object") return Object.keys(value).length > 0
    return false
}

/** Reads a dot-separated path from bundled settings.json defaults. */
function readDefault(path: string): string | number | boolean {
    let cursor: unknown = defaults
    for (const part of path.split(".")) {
        cursor = cursor && typeof cursor === "object" ? (cursor as Record<string, unknown>)[part] : undefined
    }
    if (typeof cursor === "string" || typeof cursor === "number" || typeof cursor === "boolean") return cursor
    return ""
}

/** A highlights step without a model is still done, by plain rules. */
const modelOff = (model: string) => (["", "off"].includes(model.trim()) ? "off" : null)

/** Explicit allowlist of all settings exposed in the read-only admin Settings view. */
export const ADMIN_SETTING_GROUPS: SettingGroupDescriptor[] = [
    {
        id: "public",
        title: "Public & App",
        description: "Application identity, public site URL, and client download links.",
        fields: [
            {key: "public.app.name", envKey: "VHS_public_app_name", label: "App name", type: "string", read: (s) => s.public.app.name},
            {key: "public.site.url", envKey: "VHS_public_site_url", label: "Site URL", type: "string", read: (s) => s.public.site.url},
            {key: "public.ios.testflight.url", envKey: "VHS_public_ios_testflight_url", label: "iOS TestFlight URL", type: "string", read: (s) => s.public.ios.testflight.url},
            {key: "public.android.apk.url", envKey: "VHS_public_android_apk_url", label: "Android APK URL", type: "string", read: (s) => s.public.android.apk.url},
            {key: "public.windows.installer.url", envKey: "VHS_public_windows_installer_url", label: "Windows installer URL", type: "string", read: (s) => s.public.windows.installer.url}
        ]
    },
    {
        id: "auth",
        title: "Sign-in & OAuth",
        description: "Web and native sign-in providers plus Google Photos import credentials.",
        status: (_s, runtime) => {
            const providers = configuredLoginProviders(runtime)
            const active = new Set(providers.web)
            if (providers.nativeGoogle) active.add("google")
            if (providers.nativeApple) active.add("apple")
            const labels = Array.from(active).map((p) => providerLabels[p] ?? p)
            return labels.length ? labels.join(", ") : "None active"
        },
        fields: [
            {key: "oauth.google.client.id", envKey: "VHS_oauth_google_client_id", label: "Google client ID", type: "string", read: (s) => s.oauth.google.client.id},
            {key: "oauth.google.client.secret", envKey: "VHS_oauth_google_client_secret", label: "Google client secret", type: "string", secret: true, read: (s) => s.oauth.google.client.secret},
            {key: "oauth.google.redirect.url", envKey: "VHS_oauth_google_redirect_url", label: "Google redirect URL", type: "string", read: (s) => s.oauth.google.redirect.url},
            {
                key: "google.audience",
                envKey: "VHS_google_audience",
                label: "Native Google audience",
                type: "string",
                read: (s) => s.google.audience,
                effective: (s) => (!s.google.audience && s.oauth.google.client.id ? s.oauth.google.client.id : null)
            },
            {key: "oauth.apple.client.id", envKey: "VHS_oauth_apple_client_id", label: "Apple services ID", type: "string", read: (s) => s.oauth.apple.client.id},
            {key: "oauth.apple.team.id", envKey: "VHS_oauth_apple_team_id", label: "Apple team ID", type: "string", read: (s) => s.oauth.apple.team.id},
            {key: "oauth.apple.key.id", envKey: "VHS_oauth_apple_key_id", label: "Apple key ID", type: "string", read: (s) => s.oauth.apple.key.id},
            {key: "oauth.apple.private.key", envKey: "VHS_oauth_apple_private_key", label: "Apple private key", type: "string", secret: true, read: (s) => s.oauth.apple.private.key},
            {
                key: "oauth.apple.redirect.url",
                envKey: "VHS_oauth_apple_redirect_url",
                label: "Apple redirect URL",
                type: "string",
                read: (s) => s.oauth.apple.redirect.url,
                effective: (s, runtime) => (!s.oauth.apple.redirect.url && runtime.oauth.apple.redirectURL ? runtime.oauth.apple.redirectURL : null)
            },
            {key: "apple.bundle.id", envKey: "VHS_apple_bundle_id", label: "Native Apple bundle ID", type: "string", read: (s) => s.apple.bundle.id},
            {key: "oauth.microsoft.client.id", envKey: "VHS_oauth_microsoft_client_id", label: "Microsoft client ID", type: "string", read: (s) => s.oauth.microsoft.client.id},
            {key: "oauth.microsoft.client.secret", envKey: "VHS_oauth_microsoft_client_secret", label: "Microsoft client secret", type: "string", secret: true, read: (s) => s.oauth.microsoft.client.secret},
            {key: "oauth.microsoft.tenant", envKey: "VHS_oauth_microsoft_tenant", label: "Microsoft tenant", type: "string", read: (s) => s.oauth.microsoft.tenant},
            {key: "oauth.microsoft.redirect.url", envKey: "VHS_oauth_microsoft_redirect_url", label: "Microsoft redirect URL", type: "string", read: (s) => s.oauth.microsoft.redirect.url},
            {key: "google.photos.client.id", envKey: "VHS_google_photos_client_id", label: "Google Photos client ID", type: "string", read: (s) => s.google.photos.client.id},
            {key: "google.photos.client.secret", envKey: "VHS_google_photos_client_secret", label: "Google Photos client secret", type: "string", secret: true, read: (s) => s.google.photos.client.secret}
        ]
    },
    {
        id: "ai",
        title: "AI",
        description: "OpenAI-compatible text and image endpoints, with OpenRouter fallback defaults.",
        status: (_s, runtime) => {
            const textReady = Boolean(runtime.ai.text.baseUrl && runtime.ai.text.apiKey && runtime.ai.text.model)
            const imageReady = Boolean(runtime.ai.image.baseUrl && runtime.ai.image.apiKey && runtime.ai.image.model)
            if (!textReady && !imageReady) return "Not configured"
            return runtime.ai.text.provider === runtime.ai.image.provider
                ? runtime.ai.text.provider
                : `${runtime.ai.text.provider} / ${runtime.ai.image.provider}`
        },
        fields: [
            {
                key: "ai.provider",
                envKey: "VHS_ai_provider",
                label: "Provider",
                type: "string",
                read: (s) => s.ai.provider,
                effective: (s, runtime) => (!s.ai.provider ? runtime.ai.text.provider : null)
            },
            {
                key: "ai.base.url",
                envKey: "VHS_ai_base_url",
                label: "Base URL",
                type: "string",
                read: (s) => s.ai.base.url,
                effective: (s, runtime) => (!s.ai.base.url && runtime.ai.text.baseUrl ? runtime.ai.text.baseUrl : null)
            },
            {key: "ai.api.key", envKey: "VHS_ai_api_key", label: "API key", type: "string", secret: true, read: (s) => s.ai.api.key},
            {key: "ai.headers", envKey: "VHS_ai_headers", label: "Extra headers", type: "string", secret: true, read: (s) => s.ai.headers},
            {
                key: "ai.text.model",
                envKey: "VHS_ai_text_model",
                label: "Text model",
                type: "string",
                read: (s) => s.ai.text.model,
                effective: (s, runtime) => (!s.ai.text.model && runtime.ai.text.model ? runtime.ai.text.model : null)
            },
            {
                key: "ai.image.provider",
                envKey: "VHS_ai_image_provider",
                label: "Image provider",
                type: "string",
                read: (s) => s.ai.image.provider,
                effective: (s, runtime) => (!s.ai.image.provider ? runtime.ai.image.provider : null)
            },
            {
                key: "ai.image.base.url",
                envKey: "VHS_ai_image_base_url",
                label: "Image base URL",
                type: "string",
                read: (s) => s.ai.image.base.url,
                effective: (s, runtime) => (!s.ai.image.base.url && runtime.ai.image.baseUrl ? runtime.ai.image.baseUrl : null)
            },
            {key: "ai.image.api.key", envKey: "VHS_ai_image_api_key", label: "Image API key", type: "string", secret: true, read: (s) => s.ai.image.api.key},
            {key: "ai.image.headers", envKey: "VHS_ai_image_headers", label: "Image extra headers", type: "string", secret: true, read: (s) => s.ai.image.headers},
            {
                key: "ai.image.model",
                envKey: "VHS_ai_image_model",
                label: "Image model",
                type: "string",
                read: (s) => s.ai.image.model,
                effective: (s, runtime) => (!s.ai.image.model && runtime.ai.image.model ? runtime.ai.image.model : null)
            },
            {key: "openrouter.api.key", envKey: "VHS_openrouter_api_key", label: "OpenRouter API key (fallback)", type: "string", secret: true, read: (s) => s.openrouter.api.key},
            {key: "openrouter.text.model", envKey: "VHS_openrouter_text_model", label: "OpenRouter text model", type: "string", read: (s) => s.openrouter.text.model},
            {key: "openrouter.image.model", envKey: "VHS_openrouter_image_model", label: "OpenRouter image model", type: "string", read: (s) => s.openrouter.image.model}
        ]
    },
    {
        id: "highlights",
        title: "Cloud highlights",
        description: "Album films made on Cloudflare: limits, spending caps, and the model for each step.",
        status: (s, _r, opts) => {
            const parsed = parseHighlights(s.highlights)
            if (!parsed.success) return "Off: invalid settings"
            if (!parsed.data.enabled) return "Disabled"
            return opts.highlightsBinding ? "Enabled" : "Off: film service not deployed"
        },
        fields: [
            {key: "highlights.enabled", envKey: "VHS_highlights_enabled", label: "Cloud films", type: "boolean", read: (s) => String(s.highlights.enabled) === "true"},
            {key: "highlights.limit.films", envKey: "VHS_highlights_limit_films", label: "Films per album and member, per month", type: "number", read: (s) => s.highlights.limit.films},
            {key: "highlights.limit.edits", envKey: "VHS_highlights_limit_edits", label: "Re-edits per film", type: "number", read: (s) => s.highlights.limit.edits},
            {key: "highlights.limit.concurrent", envKey: "VHS_highlights_limit_concurrent", label: "Films made at once", type: "number", read: (s) => s.highlights.limit.concurrent},
            {key: "highlights.limit.items", envKey: "VHS_highlights_limit_items", label: "Photos and videos looked at per film", type: "number", read: (s) => s.highlights.limit.items},
            {key: "highlights.budget.film", envKey: "VHS_highlights_budget_film", label: "Spending cap per film, for its container and AI (USD)", type: "number", read: (s) => s.highlights.budget.film},
            {key: "highlights.budget.family", envKey: "VHS_highlights_budget_family", label: "Spending cap per family for making films, per month (USD)", type: "number", read: (s) => s.highlights.budget.family},
            {key: "highlights.budget.monthly", envKey: "VHS_highlights_budget_monthly", label: "Spending cap for making films, everyone together, per month (USD)", type: "number", read: (s) => s.highlights.budget.monthly},
            {key: "highlights.title.model", envKey: "VHS_highlights_title_model", label: "Title model", type: "string", read: (s) => s.highlights.title.model, effective: (s) => modelOff(s.highlights.title.model)},
            {key: "highlights.title.price.input", envKey: "VHS_highlights_title_price_input", label: "Title model input price (USD per million tokens)", type: "number", read: (s) => s.highlights.title.price.input},
            {key: "highlights.title.price.output", envKey: "VHS_highlights_title_price_output", label: "Title model output price (USD per million tokens)", type: "number", read: (s) => s.highlights.title.price.output},
            {key: "highlights.caption.model", envKey: "VHS_highlights_caption_model", label: "Caption model", type: "string", read: (s) => s.highlights.caption.model, effective: (s) => modelOff(s.highlights.caption.model)},
            {key: "highlights.caption.price.input", envKey: "VHS_highlights_caption_price_input", label: "Caption model input price (USD per million tokens)", type: "number", read: (s) => s.highlights.caption.price.input},
            {key: "highlights.caption.price.output", envKey: "VHS_highlights_caption_price_output", label: "Caption model output price (USD per million tokens)", type: "number", read: (s) => s.highlights.caption.price.output},
            {key: "highlights.judge.model", envKey: "VHS_highlights_judge_model", label: "Moment choice model", type: "string", read: (s) => s.highlights.judge.model, effective: (s) => modelOff(s.highlights.judge.model)},
            {key: "highlights.judge.weight", envKey: "VHS_highlights_judge_weight", label: "Moment choice model weight (0 to 1)", type: "number", read: (s) => s.highlights.judge.weight},
            {key: "highlights.judge.limit", envKey: "VHS_highlights_judge_limit", label: "Moments shown to the model", type: "number", read: (s) => s.highlights.judge.limit},
            {key: "highlights.judge.price.input", envKey: "VHS_highlights_judge_price_input", label: "Moment choice model input price (USD per million tokens)", type: "number", read: (s) => s.highlights.judge.price.input},
            {key: "highlights.judge.price.output", envKey: "VHS_highlights_judge_price_output", label: "Moment choice model output price (USD per million tokens)", type: "number", read: (s) => s.highlights.judge.price.output},
            {key: "highlights.container.size", envKey: "VHS_highlights_container_size", label: "Container size", type: "string", read: (s) => s.highlights.container.size},
            {key: "highlights.container.cores", envKey: "VHS_highlights_container_cores", label: "Container CPU cores", type: "number", read: (s) => s.highlights.container.cores},
            {key: "highlights.container.price.second", envKey: "VHS_highlights_container_price_second", label: "Container price (USD per second)", type: "number", read: (s) => s.highlights.container.price.second},
            {key: "highlights.container.price.cpu", envKey: "VHS_highlights_container_price_cpu", label: "CPU price (USD per core-second)", type: "number", read: (s) => s.highlights.container.price.cpu},
            {key: "highlights.draft.days", envKey: "VHS_highlights_draft_days", label: "Days an unsaved film is kept", type: "number", read: (s) => s.highlights.draft.days},
            {key: "highlights.music.files", envKey: "VHS_highlights_music_files", label: "Own music tracks kept per member", type: "number", read: (s) => s.highlights.music.files},
            {key: "highlights.music.megabytes", envKey: "VHS_highlights_music_megabytes", label: "Largest own music file (MB)", type: "number", read: (s) => s.highlights.music.megabytes},
            {key: "highlights.music.seconds.min", envKey: "VHS_highlights_music_seconds_min", label: "Shortest own music (seconds)", type: "number", read: (s) => s.highlights.music.seconds.min},
            {key: "highlights.music.seconds.max", envKey: "VHS_highlights_music_seconds_max", label: "Longest own music (seconds)", type: "number", read: (s) => s.highlights.music.seconds.max},
            {key: "highlights.consent.version", envKey: "VHS_highlights_consent_version", label: "Consent wording version", type: "string", read: (s) => s.highlights.consent.version}
        ]
    },
    {
        id: "billing",
        title: "Billing (Creem)",
        description: "Subscription products, prepaid AI credits, and metered usage events.",
        status: (s) => (s.creem.api.key.trim() ? "Enabled" : "Disabled"),
        fields: [
            {key: "creem.api.key", envKey: "VHS_creem_api_key", label: "Creem API key", type: "string", secret: true, read: (s) => s.creem.api.key},
            {key: "creem.webhook.secret", envKey: "VHS_creem_webhook_secret", label: "Creem webhook secret", type: "string", secret: true, read: (s) => s.creem.webhook.secret},
            {key: "creem.premium.product.id", envKey: "VHS_creem_premium_product_id", label: "Premium product ID", type: "string", read: (s) => s.creem.premium.product.id},
            {key: "creem.credits.product.id", envKey: "VHS_creem_credits_product_id", label: "AI credits product ID", type: "string", read: (s) => s.creem.credits.product.id},
            {key: "creem.credits.account", envKey: "VHS_creem_credits_account", label: "Credits account bucket", type: "string", read: (s) => s.creem.credits.account},
            {key: "creem.ai.event.name", envKey: "VHS_creem_ai_event_name", label: "AI meter event name", type: "string", read: (s) => s.creem.ai.event.name},
            {key: "creem.ai.credit.price", envKey: "VHS_creem_ai_credit_price", label: "AI credit price (minor units)", type: "number", read: (s) => s.creem.ai.credit.price},
            {key: "creem.storage.event.name", envKey: "VHS_creem_storage_event_name", label: "Storage meter event name", type: "string", read: (s) => s.creem.storage.event.name}
        ]
    },
    {
        id: "mail",
        title: "Email & SMTP",
        description: "Invitation sender address and SMTP relay settings for Bun/VPS deployments.",
        status: (s, _r, opts) => {
            if (!s.mail.from.trim()) return "Disabled"
            if (opts.emailBinding) return "Worker binding"
            if (opts.isWorker) return "Not configured"
            const smtpAuth = Boolean(s.smtp.password || (!opts.isDev && s.smtp.host === defaults.smtp.host && s.smtp.user === defaults.smtp.user && s.sharedCloudflareToken))
            return smtpAuth ? "SMTP ready" : "Not configured"
        },
        fields: [
            {key: "mail.from", envKey: "VHS_mail_from", label: "Sender address", type: "string", read: (s) => s.mail.from},
            {key: "smtp.host", envKey: "VHS_smtp_host", label: "SMTP host", type: "string", read: (s) => s.smtp.host},
            {key: "smtp.port", envKey: "VHS_smtp_port", label: "SMTP port", type: "number", read: (s) => s.smtp.port},
            {key: "smtp.secure", envKey: "VHS_smtp_secure", label: "SMTP TLS (secure)", type: "boolean", read: (s) => s.smtp.secure},
            {key: "smtp.user", envKey: "VHS_smtp_user", label: "SMTP user", type: "string", read: (s) => s.smtp.user},
            {key: "smtp.password", envKey: "VHS_smtp_password", label: "SMTP password", type: "string", secret: true, read: (s) => s.smtp.password}
        ]
    },
    {
        id: "geocoding",
        title: "Geocoding",
        description: "City lookup and reverse geocoding providers for media locations.",
        status: (s) => {
            const active = [
                s.geocoding.locationiq.key.trim() ? "LocationIQ" : null,
                s.geocoding.geoapify.key.trim() ? "Geoapify" : null
            ].filter(Boolean)
            return active.length ? active.join(", ") : "Disabled"
        },
        fields: [
            {key: "geocoding.locationiq.key", envKey: "VHS_geocoding_locationiq_key", label: "LocationIQ API key", type: "string", secret: true, read: (s) => s.geocoding.locationiq.key},
            {key: "geocoding.geoapify.key", envKey: "VHS_geocoding_geoapify_key", label: "Geoapify API key", type: "string", secret: true, read: (s) => s.geocoding.geoapify.key}
        ]
    },
    {
        id: "storage",
        title: "Cloudflare & Storage",
        description: "Cloudflare account, D1 database, and R2 media bucket identifiers and tokens.",
        fields: [
            {key: "cloudflare.account.id", envKey: "VHS_cloudflare_account_id", label: "Cloudflare account ID", type: "string", read: (s) => s.cloudflare.account.id},
            {key: "cloudflare.api.token.id", envKey: "VHS_cloudflare_api_token_id", label: "Shared API token ID", type: "string", secret: true, read: (s) => s.cloudflare.api.token.id},
            {key: "sharedCloudflareToken", envKey: "CLOUDFLARE_API_TOKEN", label: "Shared Cloudflare API token", type: "string", secret: true, defaultValue: "", read: (s) => s.sharedCloudflareToken ?? ""},
            {key: "d1.database.id", envKey: "VHS_d1_database_id", label: "D1 database ID", type: "string", read: (s) => s.d1.database.id},
            {key: "d1.api.token", envKey: "VHS_d1_api_token", label: "D1 API token", type: "string", secret: true, read: (s) => s.d1.api.token},
            {key: "r2.bucket", envKey: "VHS_r2_bucket", label: "R2 media bucket", type: "string", read: (s) => s.r2.bucket},
            {key: "r2.api.token.id", envKey: "VHS_r2_api_token_id", label: "R2 API token ID", type: "string", secret: true, read: (s) => s.r2.api.token.id},
            {key: "r2.api.token.value", envKey: "VHS_r2_api_token_value", label: "R2 API token value", type: "string", secret: true, read: (s) => s.r2.api.token.value}
        ]
    },
    {
        id: "admin",
        title: "Admin & Session",
        description: "Admin allowlist, service boundary, and browser session settings.",
        fields: [
            {key: "admin.emails", envKey: "VHS_admin_emails", label: "Admin emails", type: "string", read: (s) => s.admin.emails},
            {key: "admin.origin", envKey: "VHS_admin_origin", label: "Admin origin", type: "string", read: (s) => s.admin.origin},
            {key: "admin.backend.origin", envKey: "VHS_admin_backend_origin", label: "Admin backend origin", type: "string", read: (s) => s.admin.backend.origin},
            {key: "admin.service.token", envKey: "VHS_admin_service_token", label: "Admin service token", type: "string", secret: true, read: (s) => s.admin.service.token},
            {key: "session.name", envKey: "VHS_session_name", label: "Session cookie name", type: "string", read: (s) => s.session.name},
            {key: "session.password", envKey: "VHS_session_password", label: "Session password", type: "string", secret: true, read: (s) => s.session.password},
            {key: "session.max.age", envKey: "VHS_session_max_age", label: "Session max age (seconds)", type: "number", read: (s) => s.session.max.age}
        ]
    },
    {
        id: "infisical",
        title: "Infisical",
        description: "Bootstrap configuration used to load secrets and overrides at startup.",
        status: (s, _r, opts) => (isInfisicalActive(s, opts) ? "Connected" : "Inactive"),
        fields: [
            {key: "infisical.siteUrl", envKey: "VHS_infisical_siteUrl", label: "Infisical site URL", type: "string", read: (s) => s.infisical.siteUrl},
            {key: "infisical.environment", envKey: "VHS_infisical_environment", label: "Environment", type: "string", read: (s) => s.infisical.environment},
            {key: "infisical.secretPath", envKey: "VHS_infisical_secretPath", label: "Secret path", type: "string", read: (s) => s.infisical.secretPath},
            {key: "infisical.projectId", envKey: "VHS_infisical_projectId", label: "Project ID", type: "string", read: (s) => s.infisical.projectId},
            {key: "infisical.clientId", envKey: "VHS_infisical_clientId", label: "Machine identity client ID", type: "string", secret: true, read: (s) => s.infisical.clientId},
            {key: "infisical.clientSecret", envKey: "VHS_infisical_clientSecret", label: "Machine identity client secret", type: "string", secret: true, read: (s) => s.infisical.clientSecret || (s.infisicalLoaded ? "configured" : "")},
            {key: "infisical.required", envKey: "VHS_infisical_required", label: "Require Infisical at startup", type: "boolean", read: (s) => s.infisical.required}
        ]
    }
]

/** Builds the read-only, secret-redacted settings payload for the admin dashboard. */
export function buildAdminSettings(settings: Settings, opts: AdminSettingsOptions = {}): AdminSettings {
    const runtime = runtimeSettings(settings)
    const infisicalConfigured = isInfisicalActive(settings, opts)

    let total = 0
    let customized = 0
    let secretsTotal = 0
    let secretsConfigured = 0

    const groups: AdminSettingGroup[] = ADMIN_SETTING_GROUPS.map((group) => {
        const items: AdminSettingItem[] = group.fields.map((field) => {
            total++
            const raw = field.read(settings)
            if (field.secret) {
                secretsTotal++
                const configured = isSecretConfigured(raw)
                if (configured) {
                    secretsConfigured++
                    customized++
                }
                return {
                    key: field.key,
                    envKey: field.envKey,
                    label: field.label,
                    type: field.type,
                    secret: true,
                    configured,
                    value: null,
                    defaultValue: null,
                    isDefault: !configured
                }
            }

            const defaultVal = field.defaultValue ?? readDefault(field.key)
            let value: string | number | boolean
            if (field.type === "boolean") {
                value = Boolean(raw)
            } else if (field.type === "number") {
                // An empty override is a mistake, not a zero.
                const parsed = typeof raw === "string" && !raw.trim() ? Number.NaN : Number(raw)
                value = Number.isFinite(parsed) ? parsed : Number(defaultVal)
            } else {
                value = sanitizeUrl(String(raw ?? ""))
            }

            const configured = field.type === "string" ? String(value).trim().length > 0 : true
            const isDefault = value === defaultVal
            if (!isDefault) customized++

            const rawEffective = field.effective?.(settings, runtime) ?? null
            const effectiveValue = rawEffective ? sanitizeUrl(rawEffective) : undefined

            return {
                key: field.key,
                envKey: field.envKey,
                label: field.label,
                type: field.type,
                secret: false,
                configured,
                value,
                defaultValue: defaultVal,
                ...(effectiveValue ? {effectiveValue} : {}),
                isDefault
            }
        })

        const status = group.status?.(settings, runtime, opts)
        return {
            id: group.id,
            title: group.title,
            description: group.description,
            ...(status ? {status} : {}),
            items
        }
    })

    return {
        readOnly: true,
        source: infisicalConfigured ? "infisical" : "environment",
        infisical: {
            configured: infisicalConfigured,
            environment: settings.infisical.environment,
            secretPath: settings.infisical.secretPath,
            siteUrl: sanitizeUrl(settings.infisical.siteUrl)
        },
        summary: {total, customized, secretsTotal, secretsConfigured},
        groups
    }
}
