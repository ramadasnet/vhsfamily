import tailwindcss from "@tailwindcss/vite"
import {adminConfig} from "./admin/config"
import {removeLegacyOverrides} from "./runtime-env"

try {
    // Needed below to build vite.server.allowedHosts before Nuxt loads .env itself.
    process.loadEnvFile()
} catch {
    // No .env file (or runtime without loadEnvFile): fall back to real env vars only.
}
removeLegacyOverrides()

/**
 * Hosts allowed to access the dev server (for example via the Cloudflare Tunnel),
 * taken from VHS_PUBLIC_SITE_URL.
 */
const getDevAllowedHosts = (): string[] => {
    const hosts = ["videos.ramadasraposo.com", URL.parse(process.env.VHS_PUBLIC_SITE_URL || "")?.hostname]
    return [...new Set(hosts.filter((host): host is string => !!host && host !== "localhost"))]
}

const webConfig = defineNuxtConfig({
    compatibilityDate: "2025-07-15",
    devtools: {enabled: true},

    devServer: {
        port: 3003
    },

    modules: ["nuxt-auth-utils"],

    css: ["~/assets/css/main.css"],

    vite: {
        plugins: [
            tailwindcss(),
            {
                // Cloudflare revalidates its cached copies with conditional requests, and a 304 from Vite
                // would keep serving a stale (and possibly wrong) variant through the tunnel.
                name: "vhsfamily-dev-tunnel-nocache",
                apply: "serve",
                configureServer(server) {
                    server.middlewares.use((req, _res, next) => {
                        if (req.headers["cf-ray"]) {
                            delete req.headers["if-none-match"]
                            delete req.headers["if-modified-since"]
                        }
                        next()
                    })
                }
            }
        ],
        server: {
            allowedHosts: getDevAllowedHosts(),
            // Dev responses must never be cached by browsers or proxies (Cloudflare): Vite serves
            // the same CSS URL either as CSS or as a JS module depending on the request headers.
            headers: {"Cache-Control": "no-store"}
        }
    },

    app: {
        head: {
            title: "VHS Family",
            htmlAttrs: {lang: "en"},
            meta: [
                {name: "viewport", content: "width=device-width, initial-scale=1"},
                {name: "description", content: "A little home for your family's memories. Save, share and revisit your family videos together."},
                {name: "theme-color", content: "#f6f1e8"}
            ]
        }
    },

    $development: {
        runtimeConfig: {public: {siteUrl: "http://localhost:3003"}}
    },

    nitro: {
        preset: "bun",
        experimental: {tasks: true},
        replace: {"process.env.NITRO_BUN_IDLE_TIMEOUT": JSON.stringify("120")}
    },

    runtimeConfig: {
        nitro: {envPrefix: "VHS_"},
        adminEmails: "",
        adminServiceToken: "",
        appleBundleId: "",
        // Accepted audiences (comma-separated OAuth client IDs) of native Google ID tokens; empty uses oauth.google.clientId.
        googleAudience: "",
        // Sealed-cookie session password (>= 32 chars).
        session: {
            name: "vhs-session",
            password: "",
            maxAge: 60 * 60 * 24 * 30
        },
        oauth: {
            google: {clientId: "", clientSecret: "", redirectURL: ""},
            apple: {clientId: "", teamId: "", keyId: "", privateKey: "", redirectURL: ""},
            microsoft: {clientId: "", clientSecret: "", tenant: "common", redirectURL: ""}
        },
        // Google Photos Picker import (separate consent from login, uses same Google OAuth client)
        googlePhotos: {
            clientId: "",
            clientSecret: ""
        },
        openrouter: {
            apiKey: "",
            imageModel: "google/gemini-2.5-flash-image",
            textModel: "google/gemini-2.5-flash"
        },
        // Empty apiKey = billing disabled.
        creem: {
            apiKey: "",
            webhookSecret: "",
            premiumProductId: "",
            creditsProductId: "",
            aiEventName: "ai_creation",
            storageEventName: "storage_used",
            creditsAccount: "default",
            // Minor units charged per AI creation beyond the included ones.
            aiCreditPrice: 0
        },
        public: {
            appName: "VHS Family",
            siteUrl: "https://vhsfamily.com",
            iosTestflightUrl: "",
            androidApkUrl: "",
            windowsInstallerUrl: ""
        }
    },

    typescript: {
        strict: true,
        typeCheck: false
    }
})

const config = process.env.VHS_SERVICE === "admin" ? adminConfig : webConfig
export default defineNuxtConfig({
    ...config,
    modules: [
        ...(config.modules ?? []),
        (_options, nuxt) => {
            // Nuxt already loaded its dotenv file before this config removed legacy overrides.
            nuxt.options._loadOptions.dotenv = false
        }
    ]
})
