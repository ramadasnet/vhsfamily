import tailwindcss from "@tailwindcss/vite"
import {createRequire} from "node:module"
import {fileURLToPath} from "node:url"
import {adminConfig} from "./admin/config"
import {removeLegacyOverrides} from "./runtime-env"
import {umamiBeforeSendName, umamiBeforeSendScript} from "./shared/umami"
import {loadSettings} from "./server/utils/settings"
import {publishRuntimeSettings, runtimeSettings} from "./server/utils/runtime-settings"

try {
    // Needed below to build vite.server.allowedHosts before Nuxt loads .env itself.
    process.loadEnvFile()
} catch {
    // No .env file (or runtime without loadEnvFile): fall back to real env vars only.
}
removeLegacyOverrides()
const development = process.env.NODE_ENV === "development"
const worker = process.env.VHS_build_target === "worker"
const workerPreview = worker && process.env.VHS_worker_preview === "true"
if (development) publishRuntimeSettings(loadSettings(true, true))

/**
 * Hosts allowed to access the dev server (for example via the Cloudflare Tunnel),
 * taken from VHS_public_site_url.
 */
const getDevAllowedHosts = (): string[] => {
    const hosts = [URL.parse(loadSettings().public.site.url)?.hostname]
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
            link: [
                {rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png"},
                {rel: "icon", type: "image/svg+xml", sizes: "any", href: "/favicon.svg"},
                {rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png"}
            ],
            meta: [
                {name: "viewport", content: "width=device-width, initial-scale=1"},
                {name: "description", content: "A little home for your family's memories. Save, share and revisit your family videos together."},
                {name: "theme-color", content: "#f6f1e8"}
            ],
            // Umami analytics (self-hosted), left out of development and local Worker previews so dev visits don't count.
            // Payloads go through the before-send sanitizer, which keeps invite tokens and private titles out.
            script: development || workerPreview ? [] : [
                {innerHTML: umamiBeforeSendScript},
                {
                    defer: true,
                    src: "https://todeolho.ramadas.net/script.js",
                    "data-website-id": "774ff968-cc9f-4033-8bbe-c2477bce6635",
                    "data-before-send": umamiBeforeSendName
                }
            ]
        }
    },

    nitro: {
        preset: worker ? "cloudflare-module" : "bun",
        experimental: {tasks: true},
        ...(worker ? {
            // Awaits queue batches (background imports) instead of handing them to waitUntil.
            entry: fileURLToPath(new URL("./server/worker-entry.ts", import.meta.url)),
            output: {dir: ".output-worker"},
            cloudflare: {deployConfig: true, nodeCompat: true},
            alias: {
                anyhow: fileURLToPath(new URL("./scripts/worker-logger.cjs", import.meta.url)),
                eventemitter3: createRequire(import.meta.url).resolve("eventemitter3")
            },
            scheduledTasks: {"*/5 2-23 * * *": ["billing:storage"], "*/5 * * * *": ["imports:resume", "highlights:sweep"]}
        } : {}),
        replace: {
            "process.env.NITRO_BUN_IDLE_TIMEOUT": JSON.stringify("120"),
            "process.env.VHS_WORKER_PREVIEW": JSON.stringify(String(workerPreview))
        }
    },

    typescript: {
        strict: true,
        typeCheck: false
    }
})

const admin = process.env.VHS_service === "admin"
const config = admin ? adminConfig : webConfig
export default defineNuxtConfig({
    ...config,
    runtimeConfig: runtimeSettings(loadSettings(false, development, admin)),
    modules: [
        ...(config.modules ?? []),
        (_options, nuxt) => {
            // Nuxt already loaded its dotenv file before this config removed legacy overrides.
            nuxt.options._loadOptions.dotenv = false
        }
    ]
})
