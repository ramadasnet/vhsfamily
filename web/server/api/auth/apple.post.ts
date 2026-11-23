import {eq} from "drizzle-orm"
import {z} from "zod"
import type {AppTokenResponse} from "~~/shared/types"

const schema = z.object({identityToken: z.string().min(1).max(16384), fullName: z.string().trim().max(200).optional()})

export default defineEventHandler(async (event): Promise<AppTokenResponse> => {
    const body = await readValidatedBody(event, schema.parse)
    const claims = await verifyAppleIdentityToken(body.identityToken, useRuntimeConfig(event).appleBundleId.trim())
    const email = claims.email_verified === true || claims.email_verified === "true" ? claims.email ?? null : null
    const user = await resolveProviderUser({
        provider: "apple",
        providerAccountId: claims.sub,
        email,
        name: body.fullName || email?.split("@")[0] || "Apple user",
        avatarUrl: null
    })
    const [family] = await db.select().from(tables.families).where(eq(tables.families.id, user.familyId)).limit(1)
    if (!family) throw createError({statusCode: 401, statusMessage: "Family no longer exists"})
    return {token: await issueAppToken(user.id), user: toSessionUser(user), family: toFamilyDTO(family)}
})
