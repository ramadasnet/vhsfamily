import {sanitizeAdminRedirect} from "~~/shared/utils/login-redirect"

const redirectCookie = "vhs_admin_login_redirect"

export default defineEventHandler(event => {
    const query = getQuery(event)
    const cookieOptions = {httpOnly: true, secure: !import.meta.dev, sameSite: "lax" as const, path: "/auth/google"}
    const callback = Boolean(query.code || query.state || query.error)
    const redirect = sanitizeAdminRedirect(callback ? getCookie(event, redirectCookie) : query.redirect)
    if (!callback && redirect) setCookie(event, redirectCookie, redirect, {...cookieOptions, maxAge: 600})
    else deleteCookie(event, redirectCookie, cookieOptions)

    const errorUrl = (error: string) => `/login?${new URLSearchParams(redirect ? {error, redirect} : {error})}`
    if (query.error || (query.code && (!query.state || !getCookie(event, "nuxt-auth-state")))) {
        return sendRedirect(event, errorUrl("signin"))
    }

    return defineOAuthGoogleEventHandler({
        config: {scope: ["openid", "email", "profile"], redirectURL: `${useRuntimeConfig(event).adminOrigin}/auth/google`},
        async onSuccess(event, {user}) {
            if (typeof user.sub !== "string" || typeof user.email !== "string" || user.email_verified !== true) {
                return sendRedirect(event, errorUrl("denied"))
            }
            const adminIdentity = {subject: user.sub, email: user.email}
            try {
                await fetchAdminBackend(event, adminIdentity, "me", "GET")
            } catch (error) {
                const denied = (error as {statusCode?: number}).statusCode === 403
                return sendRedirect(event, errorUrl(denied ? "denied" : "unavailable"))
            }
            await replaceUserSession(event, {secure: {adminIdentity}})
            return sendRedirect(event, redirect ?? "/admin")
        },
        onError: event => sendRedirect(event, errorUrl("signin"))
    })(event)
})
