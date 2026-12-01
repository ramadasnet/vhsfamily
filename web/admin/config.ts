import tailwindcss from "@tailwindcss/vite"
import {defineNuxtConfig} from "nuxt/config"

export const adminConfig = defineNuxtConfig({
    compatibilityDate: "2025-07-15",
    srcDir: "admin/app",
    serverDir: "admin/server",
    buildDir: ".nuxt-admin",
    modules: ["nuxt-auth-utils"],
    vite: {plugins: [tailwindcss()]},
    css: ["~~/app/assets/css/main.css"],
    dir: {public: "admin/public"},
    devServer: {port: 3004},
    nitro: {preset: "node-server", output: {dir: ".output-admin"}},
    app: {
        head: {
            title: "VHS Family Admin",
            htmlAttrs: {lang: "en"},
            meta: [{name: "robots", content: "noindex, nofollow"}]
        }
    },
    routeRules: {
        "/**": {headers: {"Cache-Control": "private, no-store", "Content-Security-Policy": "frame-ancestors 'none'", "Referrer-Policy": "no-referrer"}}
    },
    typescript: {strict: true}
})
