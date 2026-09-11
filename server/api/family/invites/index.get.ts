import { and, desc, eq, gt, isNull } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const siteUrl = useRuntimeConfig(event).public.siteUrl

  const rows = await db
    .select({ invite: tables.familyInvites, invitedByName: tables.users.name })
    .from(tables.familyInvites)
    .innerJoin(tables.users, eq(tables.users.id, tables.familyInvites.invitedById))
    .where(
      and(
        eq(tables.familyInvites.familyId, family.id),
        isNull(tables.familyInvites.acceptedAt),
        gt(tables.familyInvites.expiresAt, now()),
      ),
    )
    .orderBy(desc(tables.familyInvites.createdAt))

  return rows.map(r => toInviteDTO(r.invite, r.invitedByName, siteUrl))
})
