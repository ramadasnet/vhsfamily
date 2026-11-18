import {eq} from "drizzle-orm"
import {z} from "zod"
import type {AppTokenResponse} from "~~/shared/types"

const schema = z.object({idToken: z.string().min(1).max(16384)})

/**
 * Native Sign in with Google (Android Credential Manager): exchanges a Google ID token for an app bearer token.
 * Uses the same "google" provider account as the web OAuth flow, so both sign-ins reach the same user.
 */
export default defineEventHandler(async (event): Promise<AppTokenResponse> => {
    const body = await readValidatedBody(event, schema.parse)
    const config = useRuntimeConfig(event)
    const audiences = (config.googleAudience || config.oauth.google.clientId)
        .split(",")
        .map(value => value.trim())
        .filter(Boolean)
    const claims = await verifyGoogleIdToken(body.idToken, audiences)
    const email = claims.email_verified === true || claims.email_verified === "true" ? (claims.email ?? null) : null
    const user = await resolveProviderUser({
        provider: "google",
        providerAccountId: claims.sub,
        email,
        name: claims.name || email?.split("@")[0] || "Google user",
        avatarUrl: claims.picture ?? null
    })
    const [family] = await db.select().from(tables.families).where(eq(tables.families.id, user.familyId)).limit(1)
    if (!family) throw createError({statusCode: 401, statusMessage: "Family no longer exists"})
    return {token: await issueAppToken(user.id), user: toSessionUser(user), family: toFamilyDTO(family)}
})
