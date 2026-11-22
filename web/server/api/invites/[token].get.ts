import { count, eq } from 'drizzle-orm'
import type { InvitePreviewDTO } from '~~/shared/types'

/** Public preview of an invite, shown before the user signs in. */
export default defineEventHandler(async (event): Promise<InvitePreviewDTO> => {
  const token = getRouterParam(event, 'token')!
  const invite = await findValidInvite(token)
  if (!invite) {
    throw createError({ statusCode: 404, statusMessage: 'This invite link is invalid or has expired' })
  }

  const [[family], [inviter], [members]] = await Promise.all([
    db.select().from(tables.families).where(eq(tables.families.id, invite.familyId)).limit(1),
    db.select({ name: tables.users.name }).from(tables.users).where(eq(tables.users.id, invite.invitedById)).limit(1),
    db.select({ n: count() }).from(tables.users).where(eq(tables.users.familyId, invite.familyId)),
  ])

  // Remember the token so the OAuth callback can attach the new user to this family.
  rememberPendingInvite(event, token)

  return {
    familyName: family?.name ?? 'a family',
    invitedByName: inviter?.name ?? 'A family member',
    memberCount: members?.n ?? 0,
    expiresAt: invite.expiresAt.getTime(),
    valid: true,
  }
})
