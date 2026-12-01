export default defineEventHandler(event => {
    const query = getQuery(event)
    if (query.error || (query.code && (!query.state || !getCookie(event, "nuxt-auth-state")))) {
        return sendRedirect(event, "/login?error=signin")
    }

    return defineOAuthGoogleEventHandler({
        config: {scope: ["openid", "email", "profile"], redirectURL: `${useRuntimeConfig(event).adminOrigin}/auth/google`},
        async onSuccess(event, {user}) {
            if (typeof user.sub !== "string" || typeof user.email !== "string" || user.email_verified !== true) {
                return sendRedirect(event, "/login?error=denied")
            }
            const adminIdentity = {subject: user.sub, email: user.email}
            try {
                await fetchAdminBackend(event, adminIdentity, "me", "GET")
            } catch (error) {
                const denied = (error as {statusCode?: number}).statusCode === 403
                return sendRedirect(event, `/login?error=${denied ? "denied" : "unavailable"}`)
            }
            await replaceUserSession(event, {secure: {adminIdentity}})
            return sendRedirect(event, "/admin")
        },
        onError: event => sendRedirect(event, "/login?error=signin")
    })(event)
})
