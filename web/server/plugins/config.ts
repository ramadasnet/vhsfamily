export default defineNitroPlugin(() => {
    if (import.meta.dev) return
    const config = useRuntimeConfig()
    if (config.session.password.length < 32) throw new Error("VHS_session_password must have at least 32 characters")
    if ((config.adminEmails || config.adminServiceToken) && (!config.adminEmails.trim() || config.adminServiceToken.length < 32)) {
        throw new Error("Configure both VHS_admin_emails and a VHS_admin_service_token of at least 32 characters, or omit both")
    }
    if (!configuredLoginProviders(config).web.length) throw new Error("Configure at least one web sign-in provider")
})
