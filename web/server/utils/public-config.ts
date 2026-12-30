import {useRuntimeConfig} from "nitropack/runtime"
import {adminApiEnabled} from "./admin"
import {configuredLoginProviders} from "./login-providers"
import {runtimeSettings} from "./runtime-settings"
import {getSettings, loadSettings, readInfisicalSettings, type Settings} from "./settings"

let workerConfig: ReturnType<typeof runtimeSettings> | undefined
let workerSettings: Settings | undefined
let workerStartup: Promise<ReturnType<typeof runtimeSettings>> | undefined

export function validatePublicConfig(
    config: Pick<ReturnType<typeof runtimeSettings>, "adminEmails" | "adminServiceToken" | "oauth" | "appleBundleId" | "googleAudience"> & {
        session: {password: string}
    },
    preview = false
) {
    if (config.session.password.length < 32) throw new Error("VHS_session_password must have at least 32 characters")
    if (!preview && !configuredLoginProviders(config).web.length) throw new Error("Configure at least one web sign-in provider")
    // Admin settings only gate /api/internal/admin/*; an incomplete pair disables that API instead of the public app.
    if ((config.adminEmails || config.adminServiceToken) && !adminApiEnabled(config)) {
        console.warn("[vhs] Admin API disabled: configure both VHS_admin_emails and a VHS_admin_service_token of at least 32 characters, or omit both")
    }
}

export function initWorkerConfig() {
    return (workerStartup ??= (async () => {
        const preview = process.env.VHS_WORKER_PREVIEW === "true"
        const {infisical} = loadSettings(true, preview, false, {})
        const secrets = await readInfisicalSettings({...infisical, required: !preview})
        const settings = loadSettings(true, preview, false, secrets)
        const config = runtimeSettings(settings)
        config.session.cookie.path ??= "/"
        config.session.cookie.httpOnly ??= true
        config.session.cookie.secure ??= !preview
        validatePublicConfig(config, preview)
        workerSettings = settings
        workerConfig = config
        return config
    })().catch((error: unknown) => {
        workerStartup = undefined
        // Workers Logs may show only the stack of the error Nitro logs; a plain string keeps the reason visible.
        // Startup messages name settings and statuses only, never their values.
        console.error(`[vhs] Worker startup failed: ${error instanceof Error ? error.message : String(error)}`)
        throw error
    }))
}

export function publicRuntimeConfig() {
    return workerConfig ?? useRuntimeConfig()
}

/** Returns the active live Settings snapshot (including Infisical and environment overrides). */
export function activeSettings(): Settings {
    return workerSettings ?? getSettings()
}
