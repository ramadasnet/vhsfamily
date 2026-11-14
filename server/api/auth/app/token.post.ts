import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { AppTokenResponse } from '~~/shared/types'

const schema = z.object({ code: z.string().min(1) })

/**
 * Exchanges the one-time code from `/auth/app/done` for a long-lived bearer
 * token the desktop app uses on every API call (`Authorization: Bearer ...`).
 */
export default defineEventHandler(async (event): Promise<AppTokenResponse> => {
  const { code } = await readValidatedBody(event, schema.parse)
  const userId = await exchangeAppCode(code)

  const [row] = await db
    .select({ user: tables.users, family: tables.families })
    .from(tables.users)
    .innerJoin(tables.families, eq(tables.families.id, tables.users.familyId))
    .where(eq(tables.users.id, userId))
    .limit(1)
  if (!row) throw createError({ statusCode: 401, statusMessage: 'User no longer exists' })

  return {
    token: await issueAppToken(row.user.id),
    user: toSessionUser(row.user),
    family: toFamilyDTO(row.family),
  }
})
