import {createHash, timingSafeEqual} from "node:crypto"
import {and, eq} from "drizzle-orm"
import type {H3Event} from "h3"

export function isAdminEmail(email: string | null | undefined, list: string): boolean {
    return !!email?.trim() && list.split(",").some((item) => item.trim().toLowerCase() === email.trim().toLowerCase())
}

export function adminApiEnabled(config: {adminEmails: string; adminServiceToken: string}) {
    return config.adminEmails.split(",").some((email) => email.trim()) && config.adminServiceToken.length >= 32
}

/** Only the VPS service may assert a Google identity; resolve it to the app's current user and family. */
export async function requireAdmin(event: H3Event) {
    setResponseHeader(event, "Cache-Control", "private, no-store")
    const {adminServiceToken, adminEmails} = useRuntimeConfig(event)
    if (!adminApiEnabled({adminEmails, adminServiceToken})) {
        throw createError({statusCode: 503, statusMessage: "Admin API is not configured"})
    }
    const authorization = getRequestHeader(event, "authorization") ?? ""
    const subject = getRequestHeader(event, "x-vhs-admin-subject")
    const email = getRequestHeader(event, "x-vhs-admin-email")
    if (!adminServiceAuthorized(adminServiceToken, authorization) || !subject || subject.length > 255) {
        throw createError({statusCode: 401, statusMessage: "Admin service authentication required"})
    }
    const {users, families, oauthAccounts} = tables
    const [ctx] = await db.select({user: users, family: families}).from(oauthAccounts)
        .innerJoin(users, eq(users.id, oauthAccounts.userId))
        .innerJoin(families, eq(families.id, users.familyId))
        .where(and(eq(oauthAccounts.provider, "google"), eq(oauthAccounts.providerAccountId, subject))).limit(1)
    if (!ctx || !isAdminEmail(email, adminEmails) || ctx.user.email?.toLowerCase() !== email?.toLowerCase()) {
        throw createError({statusCode: 403, statusMessage: "Admin access required"})
    }
    return ctx
}

export function adminServiceAuthorized(token: string, authorization: string) {
    if (token.length < 32 || !authorization.startsWith("Bearer ")) return false
    const digest = (value: string) => createHash("sha256").update(value).digest()
    return timingSafeEqual(digest(token), digest(authorization.slice(7)))
}
