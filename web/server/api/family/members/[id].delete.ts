import { and, eq } from 'drizzle-orm'

/**
 * Removes a member from the family. The removed member gets a fresh empty
 * family of their own so their account keeps working. Videos they uploaded
 * stay with the family.
 */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireOwner(event)
  const memberId = getRouterParam(event, 'id')!
  if (memberId === user.id) {
    throw createError({ statusCode: 400, statusMessage: 'The owner cannot remove themselves' })
  }

  const [member] = await db
    .select()
    .from(tables.users)
    .where(and(eq(tables.users.id, memberId), eq(tables.users.familyId, family.id)))
    .limit(1)
  if (!member) throw createError({ statusCode: 404, statusMessage: 'Member not found' })

  const newFamilyId = newId()
  await db.insert(tables.families).values({ id: newFamilyId, name: defaultFamilyName(member.name) })
  await db
    .update(tables.users)
    .set({ familyId: newFamilyId, role: 'owner' })
    .where(eq(tables.users.id, member.id))

  return sendNoContent(event)
})
