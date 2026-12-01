export default defineNitroPlugin(() => {
    if (import.meta.dev) return
    const config = useRuntimeConfig()
    for (const [key, value] of Object.entries({
        NUXT_ADMIN_ORIGIN: config.adminOrigin,
        NUXT_ADMIN_BACKEND_ORIGIN: config.adminBackendOrigin
    })) {
        const url = URL.parse(value)
        if (!url || url.protocol !== "https:" || url.origin !== value) throw new Error(`${key} must be an HTTPS origin without a trailing slash`)
    }
    if (config.session.password.length < 32) throw new Error("Admin NUXT_SESSION_PASSWORD must have at least 32 characters")
    if (config.adminServiceToken.length < 32) throw new Error("NUXT_ADMIN_SERVICE_TOKEN must have at least 32 characters")
    if (!config.oauth.google.clientId || !config.oauth.google.clientSecret) throw new Error("Admin Google OAuth credentials are required")
})
