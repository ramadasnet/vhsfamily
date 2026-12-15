import { and, eq } from 'drizzle-orm'

/**
 * Accept an invite as an already signed-in user: the user moves to the
 * inviting family. If they were the only member of their previous family and
 * it holds no videos, that empty family is cleaned up.
 */
export default defineEventHandler(async (event) => {
  const { user, family: currentFamily } = await requireUser(event)
  const token = getRouterParam(event, 'token')!
  const invite = await findValidInvite(token)
  if (!invite) throw createError({ statusCode: 404, statusMessage: 'This invite link is invalid or has expired' })

  if (invite.familyId === user.familyId) {
    await db.update(tables.familyInvites).set({ acceptedAt: now(), acceptedById: user.id }).where(eq(tables.familyInvites.id, invite.id))
    return { joined: false, familyId: invite.familyId }
  }

  // Neither family may be claimed by a deletion: it decided who to keep (or that nobody is left) and must not see members join or leave.
  const [moved] = await db
    .update(tables.users)
    .set({ familyId: invite.familyId, role: 'member' })
    .where(and(eq(tables.users.id, user.id), eq(tables.users.familyId, currentFamily.id), familyActive(invite.familyId), familyActive(currentFamily.id)))
    .returning({ id: tables.users.id })
  if (!moved) throw createError({ statusCode: 409, statusMessage: 'Your family membership changed, or this family is being deleted. Try again.' })
  await db.update(tables.familyInvites).set({ acceptedAt: now(), acceptedById: user.id }).where(eq(tables.familyInvites.id, invite.id))

  // The deletion protocol claims the family only if it is still empty and cancels its subscription first.
  // The user has already moved, so a refused or failed cleanup leaves the empty family in place instead of failing the accept.
  await deleteFamily(currentFamily, { empty: true }).catch((error) => {
    if (error?.statusCode !== 409) console.warn(`Could not delete empty family ${currentFamily.id}`, error)
  })

  const [fresh] = await db.select().from(tables.users).where(eq(tables.users.id, user.id)).limit(1)
  await setUserSession(event, { user: toSessionUser(fresh!) })
  event.context.auth = undefined

  return { joined: true, familyId: invite.familyId }
})
