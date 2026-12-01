import setmeup from "setmeup"

type Environment = Record<string, string | undefined>

export function isSettingsKey(key: string) {
    return (
        key === "CLOUDFLARE_API_TOKEN" ||
        (key.startsWith("VHS_") && !key.startsWith("VHS_INFISICAL_") && key !== "VHS_SERVICE" && key !== "VHS_REQUIRE_INFISICAL")
    )
}

export function loadSettings(env: Environment = process.env): Readonly<Environment> {
    const store = setmeup.newInstance()
    store.loadJson(Object.fromEntries(Object.entries(env).filter(([key, value]) => value !== undefined && isSettingsKey(key))))
    return Object.freeze(store.settings)
}

let startupSettings: ReturnType<typeof loadSettings> | undefined

export function getSettings() {
    return (startupSettings ??= loadSettings())
}
