import setmeup from "setmeup"
import {flattenSettings} from "setmeup/lib/utils.js"
import type defaults from "../../settings.json"

type Settings = typeof defaults & {
    sharedCloudflareToken?: string
    session: {cookie?: typeof defaults.admin.defaults.session.cookie}
}

type InfisicalSettings = {VHS?: Record<string, unknown>; CLOUDFLARE?: {API?: {TOKEN?: string}}}

export async function loadStartupSecrets() {
    // The bundled preload and the Nuxt dev child share this snapshot without another Infisical request.
    if (process.env.__VHS_INFISICAL_SETTINGS !== undefined) return
    if (process.env.VHS_REQUIRE_INFISICAL === "1" && !process.env.SMU_INFISICAL_CLIENT_ID) {
        throw new Error("SMU_INFISICAL_CLIENT_ID is required")
    }
    const loaded: InfisicalSettings | null = await setmeup
        .newInstance()
        .loadFromInfisical()
        .catch(() => {
            throw new Error("Could not load settings from Infisical; check the SMU_INFISICAL_* configuration and machine identity access")
        })
    const token = loaded?.CLOUDFLARE?.API?.TOKEN
    process.env.__VHS_INFISICAL_SETTINGS = JSON.stringify({VHS: loaded?.VHS, CLOUDFLARE: {API: {TOKEN: token}}})
}

export function loadSettings(includeEnv = true, development = process.env.NODE_ENV === "development", admin = process.env.VHS_service === "admin") {
    const store = setmeup.newInstance()
    if (!store.load(development ? ["settings.json", "settings.development.json"] : ["settings.json"])) {
        throw new Error("Could not load settings.json")
    }
    const settings = store.settings as Settings
    if (admin) store.loadJson(settings.admin.defaults)
    if (includeEnv) {
        const infisical: InfisicalSettings = JSON.parse(process.env.__VHS_INFISICAL_SETTINGS ?? "{}")
        // SetMeUp parses the unchanged VHS_ secret prefix as a namespace.
        store.loadJson(infisical, {rootKey: "VHS"})
        const emptyOverrides = flattenSettings(infisical.VHS, "VHS_")
            .map(([key]) => key)
            .filter((key) => process.env[key] === "")
        for (const key of emptyOverrides) delete process.env[key]
        try {
            store.loadFromEnv("VHS_")
            // SetMeUp parses primitives; an environment session password must remain byte-for-byte unchanged.
            if (process.env.VHS_session_password !== undefined) settings.session.password = process.env.VHS_session_password
        } finally {
            for (const key of emptyOverrides) process.env[key] = ""
        }
        settings.sharedCloudflareToken = process.env.CLOUDFLARE_API_TOKEN || infisical.CLOUDFLARE?.API?.TOKEN
    }
    return settings
}

let startupSettings: ReturnType<typeof loadSettings> | undefined

export function getSettings() {
    return (startupSettings ??= loadSettings())
}
