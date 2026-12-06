import {getSettings} from "./settings"

const bridgePrefix = "__VHS_RUNTIME_"

export function runtimeSettings(settings = getSettings()) {
    const {admin, apple, creem, google, oauth, openrouter, session} = settings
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
        openrouter: {apiKey: openrouter.api.key, imageModel: openrouter.image.model, textModel: openrouter.text.model},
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
