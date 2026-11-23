import type {H3Event} from "h3"

const LOGIN_REDIRECT_COOKIE = "vhs_login_redirect"

export function sanitizeLoginRedirect(value: unknown): string | null {
    if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u0020\u007f]/.test(value)) return null
    return value
}

/** Apple posts back cross-site; keep short-lived login context available over HTTPS. */
export function loginFlowCookieOptions(event: H3Event) {
    const secure = !import.meta.dev || getRequestProtocol(event) === "https"
    return {httpOnly: true, secure, sameSite: secure ? "none" as const : "lax" as const, path: "/"}
}

export function rememberLoginRedirect(event: H3Event) {
    const query = getQuery(event)
    if (query.code || query.state || query.error) return
    const path = sanitizeLoginRedirect(query.redirect)
    event.context.loginRedirect = path
    if (path) setCookie(event, LOGIN_REDIRECT_COOKIE, path, {...loginFlowCookieOptions(event), maxAge: 15 * 60})
    else deleteCookie(event, LOGIN_REDIRECT_COOKIE, {path: "/"})
}

export function consumeLoginRedirect(event: H3Event): string | null {
    const path = sanitizeLoginRedirect(event.context.loginRedirect !== undefined ? event.context.loginRedirect : getCookie(event, LOGIN_REDIRECT_COOKIE))
    deleteCookie(event, LOGIN_REDIRECT_COOKIE, {path: "/"})
    return path
}
