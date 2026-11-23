import {z} from "zod"

const appleName = z.object({name: z.object({firstName: z.string().optional(), lastName: z.string().optional()})})

function readAppleName(user: unknown) {
    if (typeof user !== "string") return ""
    try {
        const result = appleName.safeParse(JSON.parse(user))
        if (result.success) return [result.data.name.firstName, result.data.name.lastName].filter(Boolean).join(" ").trim().slice(0, 200)
    } catch {
        return ""
    }
    return ""
}

const appleOAuth = defineOAuthAppleEventHandler({
    async onSuccess(event, {user, payload}) {
        const email = String(payload.email_verified) === "true" ? payload.email || null : null
        await signInWithProvider(event, {
            provider: "apple",
            providerAccountId: payload.sub,
            email,
            name: readAppleName(user) || email?.split("@")[0] || "Apple user",
            avatarUrl: null
        })
        return sendRedirect(event, postSignInRedirect(event), 303)
    },
    onError(event) {
        return sendRedirect(event, "/login?error=apple", 303)
    }
})

export default defineEventHandler(async event => {
    if (!configuredLoginProviders(useRuntimeConfig(event)).web.includes("apple")) {
        throw createError({statusCode: 404, statusMessage: "Apple sign-in is not configured"})
    }
    if (event.method === "POST") {
        if ((getRequestHeader(event, "content-type") ?? "").split(";", 1)[0]!.trim().toLowerCase() !== "application/x-www-form-urlencoded") {
            throw createError({statusCode: 415, statusMessage: "Expected an Apple form post"})
        }
        const body = await readBody(event)
        if (typeof body?.code !== "string" || !body.code || typeof body.state !== "string" || !body.state) {
            return sendRedirect(event, "/login?error=apple", 303)
        }
    } else if (event.method !== "GET") {
        throw createError({statusCode: 405, statusMessage: "Method not allowed"})
    }
    return appleOAuth(event)
})
