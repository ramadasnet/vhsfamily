import tailwindcss from "@tailwindcss/vite"
import type {ModuleOptions as HubOptions} from "@nuxthub/core"
import {adminConfig} from "./admin/config"

try {
    // Needed below to build vite.server.allowedHosts before Nuxt loads .env itself.
    process.loadEnvFile()
} catch {
    // No .env file (or runtime without loadEnvFile): fall back to real env vars only.
}

/**
 * Hosts allowed to access the dev server (for example via the Cloudflare Tunnel),
 * taken from NUXT_PUBLIC_SITE_URL.
 */
const getDevAllowedHosts = (): string[] => {
    const hosts = ["videos.ramadasraposo.com", URL.parse(process.env.NUXT_PUBLIC_SITE_URL || "")?.hostname]
    return [...new Set(hosts.filter((host): host is string => !!host && host !== "localhost"))]
}

const workerConfig = {
    compatibilityDate: "2025-07-15",
    devtools: {enabled: true},

    devServer: {
        port: 3003
    },

    modules: ["@nuxthub/core", "nuxt-auth-utils"],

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

    // Cloudflare: D1 (SQLite) for relational data, R2 for video/image storage.
    // In local dev NuxtHub emulates both (SQLite file + filesystem blob) under `.data/`.
    hub: {
        db: {
            dialect: "sqlite",
            casing: "snake_case"
        },
        // Local dev: files on disk under `.data/blob` (overridden with R2 in production below).
        blob: {
            driver: "fs",
            dir: ".data/blob"
        }
    },

    $development: {
        runtimeConfig: {public: {siteUrl: "http://localhost:3003"}}
    },

    // Production bindings. Environment overrides can target another account's resources.
    $production: {
        hub: {
            db: {
                dialect: "sqlite",
                driver: "d1",
                casing: "snake_case",
                connection: {
                    databaseId: process.env.CLOUDFLARE_D1_DATABASE_ID || "3dab4684-c4b9-4ddd-9f71-fb3e941a2314"
                }
            },
            blob: {
                driver: "cloudflare-r2",
                binding: "BLOB",
                bucketName: process.env.CLOUDFLARE_R2_BUCKET || "vhsfamily-media"
            }
        }
    },

    nitro: {
        preset: "cloudflare_module",
        cloudflare: {
            deployConfig: true,
            nodeCompat: true,
            wrangler: {
                name: "vhsfamily",
                workers_dev: false,
                preview_urls: false,
                routes: [{pattern: "vhsfamily.com", custom_domain: true}],
                triggers: {crons: ["0 2 * * *"]}
            }
        },
        experimental: {tasks: true},
        scheduledTasks: {"0 2 * * *": ["billing:storage"]}
    },

    runtimeConfig: {
        adminEmails: "",
        adminServiceToken: "",
        appleBundleId: "",
        // Accepted audiences (comma-separated OAuth client IDs) of native Google ID tokens; empty uses oauth.google.clientId.
        googleAudience: "",
        // Sealed-cookie session password (>= 32 chars). Set NUXT_SESSION_PASSWORD in production.
        session: {
            name: "vhs-session",
            password: "",
            maxAge: 60 * 60 * 24 * 30
        },
        // nuxt-auth-utils reads NUXT_OAUTH_<PROVIDER>_*.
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
        // Creem billing (NUXT_CREEM_*). Empty apiKey = billing disabled.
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
            iosTestflightUrl: process.env.NUXT_PUBLIC_IOS_TESTFLIGHT_URL || "",
            androidApkUrl: process.env.NUXT_PUBLIC_ANDROID_APK_URL || "",
            windowsInstallerUrl: process.env.NUXT_PUBLIC_WINDOWS_INSTALLER_URL || ""
        }
    },

    typescript: {
        strict: true,
        typeCheck: false
    }
} satisfies Parameters<typeof defineNuxtConfig>[0] & {hub: HubOptions, $production: {hub: HubOptions}}

export default process.env.VHS_SERVICE === "admin" ? adminConfig : workerConfig
