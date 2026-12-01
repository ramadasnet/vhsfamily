export default defineNitroPlugin(() => {
    if (import.meta.dev) return
    const config = useRuntimeConfig()
    for (const [key, value] of Object.entries({
        VHS_admin_origin: config.adminOrigin,
        VHS_admin_backend_origin: config.adminBackendOrigin
    })) {
        const url = URL.parse(value)
        if (!url || url.protocol !== "https:" || url.origin !== value) throw new Error(`${key} must be an HTTPS origin without a trailing slash`)
    }
    if (config.session.password.length < 32) throw new Error("Admin VHS_session_password must have at least 32 characters")
    if (config.adminServiceToken.length < 32) throw new Error("VHS_admin_service_token must have at least 32 characters")
    if (!config.oauth.google.clientId || !config.oauth.google.clientSecret) throw new Error("Admin Google OAuth credentials are required")
})
