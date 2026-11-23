import {createError, defineEventHandler, getRequestHeader, getRequestURL, getRouterParam, readBody, sendRedirect} from "h3"

/** Starts an invite-scoped sign-in only after a same-origin form submission. */
export default defineEventHandler(async (event) => {
    if (getRequestHeader(event, "origin") !== getRequestURL(event).origin) {
        throw createError({statusCode: 403, statusMessage: "Same-origin invite sign-in required"})
    }

    const body = await readBody(event)
    const provider = configuredLoginProviders(useRuntimeConfig(event)).web.find(provider => provider === body?.provider)
    if (!provider) throw createError({statusCode: 400, statusMessage: "Sign-in provider unavailable"})

    const token = getRouterParam(event, "token")!
    if (!(await findValidInvite(token))) {
        throw createError({statusCode: 404, statusMessage: "This invite link is invalid or has expired"})
    }

    rememberPendingInvite(event, token)
    return sendRedirect(event, `/auth/${provider}`, 303)
})
