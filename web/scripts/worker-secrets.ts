import {writeFile} from "node:fs/promises"
import {loadInfisicalSecrets} from "../server/utils/infisical"
import {configuredLoginProviders} from "../server/utils/login-providers"

const bootstrap = [
    "VHS_INFISICAL_CLIENT_ID", "VHS_INFISICAL_CLIENT_SECRET", "VHS_INFISICAL_PROJECT_ID",
    "VHS_INFISICAL_ENVIRONMENT", "VHS_INFISICAL_SECRET_PATH", "VHS_INFISICAL_SITE_URL"
]
const workerKeys = [
    "NUXT_SESSION_PASSWORD", "NUXT_PUBLIC_SITE_URL", "NUXT_APPLE_BUNDLE_ID", "NUXT_GOOGLE_AUDIENCE",
    "NUXT_ADMIN_EMAILS", "NUXT_ADMIN_SERVICE_TOKEN",
    "NUXT_OAUTH_GOOGLE_CLIENT_ID", "NUXT_OAUTH_GOOGLE_CLIENT_SECRET", "NUXT_OAUTH_GOOGLE_REDIRECT_URL",
    "NUXT_OAUTH_APPLE_CLIENT_ID", "NUXT_OAUTH_APPLE_TEAM_ID", "NUXT_OAUTH_APPLE_KEY_ID", "NUXT_OAUTH_APPLE_PRIVATE_KEY", "NUXT_OAUTH_APPLE_REDIRECT_URL",
    "NUXT_OAUTH_MICROSOFT_CLIENT_ID", "NUXT_OAUTH_MICROSOFT_CLIENT_SECRET", "NUXT_OAUTH_MICROSOFT_TENANT", "NUXT_OAUTH_MICROSOFT_REDIRECT_URL",
    "NUXT_GOOGLE_PHOTOS_CLIENT_ID", "NUXT_GOOGLE_PHOTOS_CLIENT_SECRET",
    "NUXT_OPENROUTER_API_KEY", "NUXT_OPENROUTER_IMAGE_MODEL", "NUXT_OPENROUTER_TEXT_MODEL",
    "NUXT_CREEM_API_KEY", "NUXT_CREEM_WEBHOOK_SECRET", "NUXT_CREEM_PREMIUM_PRODUCT_ID", "NUXT_CREEM_CREDITS_PRODUCT_ID",
    "NUXT_CREEM_AI_EVENT_NAME", "NUXT_CREEM_STORAGE_EVENT_NAME", "NUXT_CREEM_CREDITS_ACCOUNT", "NUXT_CREEM_AI_CREDIT_PRICE"
]

const destination = process.argv[2]
if (!destination) throw new Error("Provide a path for the Worker secrets file")
const env = Object.fromEntries(bootstrap.map(key => [key, process.env[key]]))
for (const key of bootstrap.slice(0, 3)) {
    if (!env[key]) throw new Error(`Missing ${key}`)
}
await loadInfisicalSecrets(env)
const value = (key: string) => env[key] ?? ""
if (value("NUXT_SESSION_PASSWORD").length < 32) throw new Error("Infisical NUXT_SESSION_PASSWORD must have at least 32 characters")
if ((value("NUXT_ADMIN_EMAILS") || value("NUXT_ADMIN_SERVICE_TOKEN")) &&
    (!value("NUXT_ADMIN_EMAILS").trim() || value("NUXT_ADMIN_SERVICE_TOKEN").length < 32)) {
    throw new Error("Configure both NUXT_ADMIN_EMAILS and a NUXT_ADMIN_SERVICE_TOKEN of at least 32 characters, or omit both")
}
const providers = configuredLoginProviders({
    appleBundleId: value("NUXT_APPLE_BUNDLE_ID"), googleAudience: value("NUXT_GOOGLE_AUDIENCE"),
    oauth: {
        google: {clientId: value("NUXT_OAUTH_GOOGLE_CLIENT_ID"), clientSecret: value("NUXT_OAUTH_GOOGLE_CLIENT_SECRET")},
        apple: {
            clientId: value("NUXT_OAUTH_APPLE_CLIENT_ID"), teamId: value("NUXT_OAUTH_APPLE_TEAM_ID"),
            keyId: value("NUXT_OAUTH_APPLE_KEY_ID"), privateKey: value("NUXT_OAUTH_APPLE_PRIVATE_KEY"),
            redirectURL: value("NUXT_OAUTH_APPLE_REDIRECT_URL")
        },
        microsoft: {clientId: value("NUXT_OAUTH_MICROSOFT_CLIENT_ID"), clientSecret: value("NUXT_OAUTH_MICROSOFT_CLIENT_SECRET")}
    }
})
if (!providers.web.length) throw new Error("Configure at least one web sign-in provider in Infisical")
const settings = Object.fromEntries(workerKeys.filter(key => env[key] !== undefined).map(key => [key, env[key]]))
// Wrangler keeps omitted secrets; explicitly disable the admin API if its settings were removed.
settings.NUXT_ADMIN_SERVICE_TOKEN ||= "disabled"
await writeFile(destination, JSON.stringify(settings), {
    mode: 0o600, flag: "wx"
})
