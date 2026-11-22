import { eq } from 'drizzle-orm'
import type { MeResponse } from '~~/shared/types'

export default defineEventHandler(async (event): Promise<MeResponse> => {
  const { user, family } = await requireUser(event)
  const [usage, accounts] = await Promise.all([
    familyUsage(family.id, family.plan),
    db
      .select({ provider: tables.oauthAccounts.provider })
      .from(tables.oauthAccounts)
      .where(eq(tables.oauthAccounts.userId, user.id)),
  ])

  return {
    user: toSessionUser(user),
    family: toFamilyDTO(family),
    limits: getPlanLimits(family.plan),
    usage,
    connectedProviders: accounts.map(a => a.provider),
  }
})
