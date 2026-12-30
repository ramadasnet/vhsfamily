import {getSettings} from "./settings"

const bridgePrefix = "__VHS_RUNTIME_"

/** Base URLs for `VHS_ai_provider` names; `custom` (or any name with `VHS_ai_base_url`) uses the given URL. */
export const aiProviderPresets: Record<string, string> = {
    openrouter: "https://openrouter.ai/api/v1",
    openai: "https://api.openai.com/v1",
    together: "https://api.together.xyz/v1",
    groq: "https://api.groq.com/openai/v1",
    mistral: "https://api.mistral.ai/v1",
    deepseek: "https://api.deepseek.com/v1",
    ollama: "http://localhost:11434/v1"
}

export interface AiEndpoint {
    provider: string
    baseUrl: string
    apiKey: string
    model: string
    headers: Record<string, string>
    /** `openrouter` posts to OpenRouter's `/images`; anything else (`openai`) posts to `/images/generations`. */
    imageApi: string
}

const isOpenRouterUrl = (url: string) => URL.parse(url)?.hostname === "openrouter.ai"

function parseHeaders(value: unknown, setting: string): Record<string, string> {
    let parsed = value
    if (typeof value === "string") {
        if (!value.trim()) return {}
        try {
            parsed = JSON.parse(value)
        } catch {
            parsed = null
        }
    }
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return Object.fromEntries(Object.entries(parsed).map(([name, header]) => [name, String(header)]))
    }
    // Header values are often credentials: name the setting, never its value.
    console.warn(`[vhs] Ignoring ${setting}: expected a JSON object of header names and values`)
    return {}
}

/**
 * Resolves the OpenAI-compatible text and image endpoints. `VHS_ai_*` settings win; with no provider or
 * base URL the legacy `VHS_openrouter_*` settings apply, so OpenRouter stays the default. Images use the
 * text endpoint unless `VHS_ai_image_provider` or `VHS_ai_image_base_url` selects another one.
 */
export function aiSettings({ai, openrouter}: ReturnType<typeof getSettings>) {
    const legacy = {apiKey: openrouter.api.key, text: openrouter.text.model, image: openrouter.image.model}
    const endpoint = (provider: string, baseUrl: string, kind: "text" | "image"): Pick<AiEndpoint, "provider" | "baseUrl" | "imageApi"> & {openrouter: boolean} => {
        provider = String(provider || (baseUrl ? "custom" : "openrouter")).trim().toLowerCase()
        baseUrl = String(baseUrl || aiProviderPresets[provider] || "").replace(/\/+$/, "")
        if (!baseUrl) console.warn(`[vhs] AI ${kind} provider "${provider}" has no preset; set VHS_ai_${kind === "image" ? "image_" : ""}base_url`)
        const openrouter = provider === "openrouter" || isOpenRouterUrl(baseUrl)
        return {provider, baseUrl, imageApi: openrouter ? "openrouter" : "openai", openrouter}
    }

    const t = endpoint(ai.provider, ai.base.url, "text")
    const text: AiEndpoint = {
        provider: t.provider,
        baseUrl: t.baseUrl,
        imageApi: t.imageApi,
        apiKey: String(ai.api.key || (t.openrouter ? legacy.apiKey : "")),
        model: String(ai.text.model || (t.openrouter ? legacy.text : "")),
        headers: parseHeaders(ai.headers, "VHS_ai_headers")
    }

    const separate = !!(ai.image.provider || ai.image.base.url)
    const i = separate ? endpoint(ai.image.provider, ai.image.base.url, "image") : {...t}
    const sameEndpoint = i.baseUrl === text.baseUrl
    const image: AiEndpoint = {
        provider: i.provider,
        baseUrl: i.baseUrl,
        imageApi: i.imageApi,
        apiKey: String(ai.image.api.key || (sameEndpoint ? text.apiKey : i.openrouter ? legacy.apiKey : "")),
        model: String(ai.image.model || (i.openrouter ? legacy.image : "")),
        headers: ai.image.headers ? parseHeaders(ai.image.headers, "VHS_ai_image_headers") : sameEndpoint ? text.headers : {}
    }
    return {text, image}
}

export function runtimeSettings(settings = getSettings()) {
    const {admin, apple, creem, geocoding, google, highlights, mail, oauth, session} = settings
    return {
        nitro: {envPrefix: bridgePrefix},
        adminEmails: admin.emails,
        adminOrigin: admin.origin,
        adminBackendOrigin: admin.backend.origin,
        adminServiceToken: admin.service.token,
        appleBundleId: apple.bundle.id,
        googleAudience: google.audience,
        session: {
            name: session.name,
            password: session.password,
            maxAge: session.max.age,
            cookie: {
                path: session.cookie?.path,
                httpOnly: session.cookie?.http?.only,
                secure: session.cookie?.secure,
                // settings.json widens "lax" to string; the cookie options expect the literal union.
                sameSite: session.cookie?.same?.site as "lax" | "strict" | "none" | undefined
            }
        },
        oauth: {
            google: {clientId: oauth.google.client.id, clientSecret: oauth.google.client.secret, redirectURL: oauth.google.redirect.url},
            apple: {
                clientId: oauth.apple.client.id,
                teamId: oauth.apple.team.id,
                keyId: oauth.apple.key.id,
                privateKey: oauth.apple.private.key,
                // Defaults to <site>/auth/apple: nuxt-auth-utils' Apple token exchange has no request-host fallback.
                redirectURL: oauth.apple.redirect.url || (URL.parse("/auth/apple", settings.public.site.url)?.href ?? "")
            },
            microsoft: {
                clientId: oauth.microsoft.client.id,
                clientSecret: oauth.microsoft.client.secret,
                tenant: oauth.microsoft.tenant,
                redirectURL: oauth.microsoft.redirect.url
            }
        },
        googlePhotos: {clientId: google.photos.client.id, clientSecret: google.photos.client.secret},
        geocoding,
        highlights,
        mailFrom: mail.from,
        ai: aiSettings(settings),
        creem: {
            apiKey: creem.api.key,
            webhookSecret: creem.webhook.secret,
            premiumProductId: creem.premium.product.id,
            creditsProductId: creem.credits.product.id,
            aiEventName: creem.ai.event.name,
            storageEventName: creem.storage.event.name,
            creditsAccount: creem.credits.account,
            aiCreditPrice: creem.ai.credit.price
        },
        public: {
            appName: settings.public.app.name,
            siteUrl: settings.public.site.url,
            iosTestflightUrl: settings.public.ios.testflight.url,
            androidApkUrl: settings.public.android.apk.url,
            windowsInstallerUrl: settings.public.windows.installer.url
        }
    }
}

export function publishRuntimeSettings(settings = getSettings()) {
    for (const key of Object.keys(process.env)) {
        if (key.startsWith(bridgePrefix)) delete process.env[key]
    }
    // Nitro builds with public defaults only; these private overrides carry the startup snapshot to the server.
    for (const [key, value] of Object.entries(runtimeSettings(settings))) {
        if (key === "nitro") continue
        const envKey = key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()
        process.env[bridgePrefix + envKey] = JSON.stringify(value)
    }
}
