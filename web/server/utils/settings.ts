import setmeup from "setmeup"
import {extend, flattenSettings} from "setmeup/lib/utils.js"
import defaults from "../../settings.json"
import devDefaults from "../../settings.development.json"

export type Settings = typeof defaults & {
    sharedCloudflareToken?: string
    infisicalLoaded?: boolean
    session: {cookie?: typeof defaults.admin.defaults.session.cookie}
}

type InfisicalSettings = {loaded?: boolean; VHS?: Record<string, unknown>; CLOUDFLARE?: {API?: {TOKEN?: string}}}

export async function loadStartupSecrets() {
    // The bundled preload and the Nuxt dev child share this snapshot without another Infisical request.
    if (process.env.__VHS_INFISICAL_SETTINGS !== undefined) return
    const secrets = await readInfisicalSettings(loadSettings().infisical)
    process.env.__VHS_INFISICAL_SETTINGS = JSON.stringify(secrets)
}

export async function readInfisicalSettings({required, ...options}: Settings["infisical"]): Promise<InfisicalSettings> {
    if (!options.clientId) {
        if (required) throw new Error("VHS_infisical_clientId is required")
        return {}
    }
    // Pass every connection option so SetMeUp cannot fall back to its own environment variables.
    for (const [key, value] of Object.entries(options)) {
        if (typeof value !== "string" || !value) throw new Error(`VHS_infisical_${key} must be a nonempty string`)
    }
    const loaded: InfisicalSettings | null = await setmeup
        .newInstance()
        .loadFromInfisical(options)
        .catch((error: unknown) => {
            // Keep the reason (for example a login status) for the logs; SetMeUp messages never include credentials.
            const reason = error instanceof Error ? error.message.slice(0, 300) : String(error)
            throw new Error(`Could not load settings from Infisical (${reason}); check the VHS_infisical_* configuration and machine identity access`, {cause: error})
        })
    const settings = Object.fromEntries(Object.entries(loaded ?? {}).filter(([key]) => Object.hasOwn(defaults, key)))
    extend(loaded?.VHS, settings, true)
    delete settings.infisical
    return {loaded: true, VHS: settings, CLOUDFLARE: {API: {TOKEN: loaded?.CLOUDFLARE?.API?.TOKEN}}}
}

export function loadSettings(
    includeEnv = true,
    development = process.env.NODE_ENV === "development",
    admin = process.env.VHS_service === "admin",
    infisical?: InfisicalSettings
) {
    const store = setmeup.newInstance()
    store.loadJson(defaults)
    if (development) store.loadJson(devDefaults)
    const settings = store.settings as Settings
    if (admin) store.loadJson(settings.admin.defaults)
    if (includeEnv) {
        infisical ??= JSON.parse(process.env.__VHS_INFISICAL_SETTINGS ?? "{}") as InfisicalSettings
        settings.infisicalLoaded = Boolean(infisical.loaded)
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
