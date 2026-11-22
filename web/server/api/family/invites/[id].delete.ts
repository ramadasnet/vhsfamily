import { and, eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  await db
    .delete(tables.familyInvites)
    .where(and(eq(tables.familyInvites.id, id), eq(tables.familyInvites.familyId, family.id)))
  return sendNoContent(event)
})
