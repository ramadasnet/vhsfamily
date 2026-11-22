import type {H3Event} from "h3"

export function isAdminEmail(email: string | null | undefined, list: string): boolean {
    return !!email?.trim() && list.split(",").some((item) => item.trim().toLowerCase() === email.trim().toLowerCase())
}

export async function requireAdmin(event: H3Event) {
    const ctx = await requireUser(event)
    if (!isAdminEmail(ctx.user.email, useRuntimeConfig(event).adminEmails)) {
        throw createError({statusCode: 403, statusMessage: "Admin access required"})
    }
    return ctx
}
