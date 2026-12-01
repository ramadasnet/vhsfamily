import setmeup from "setmeup"
import type defaults from "../../settings.json"

type Settings = typeof defaults & {
    sharedCloudflareToken?: string
    session: {cookie?: typeof defaults.admin.defaults.session.cookie}
}

export function isSettingsKey(key: string) {
    return key === "CLOUDFLARE_API_TOKEN" || /^VHS_[a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)*$/.test(key) && key !== "VHS_service"
}

export function loadSettings(includeEnv = true, development = process.env.NODE_ENV === "development", admin = process.env.VHS_service === "admin") {
    const store = setmeup.newInstance()
    if (!store.load(development ? ["settings.json", "settings.development.json"] : ["settings.json"])) {
        throw new Error("Could not load settings.json")
    }
    const settings = store.settings as Settings
    if (admin) store.loadJson(settings.admin.defaults)
    if (includeEnv) {
        store.loadFromEnv("VHS_")
        // SetMeUp parses primitives; a session password must remain byte-for-byte unchanged.
        if (process.env.VHS_session_password !== undefined) settings.session.password = process.env.VHS_session_password
        settings.sharedCloudflareToken = process.env.CLOUDFLARE_API_TOKEN
    }
    return settings
}

let startupSettings: ReturnType<typeof loadSettings> | undefined

export function getSettings() {
    return (startupSettings ??= loadSettings())
}
