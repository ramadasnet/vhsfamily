import {eq, desc} from "drizzle-orm"

export default defineEventHandler(async (event) => {
    const {family} = await requireUser(event)
    const members = await db.select().from(tables.users).where(eq(tables.users.familyId, family.id)).orderBy(desc(tables.users.role), tables.users.createdAt)

    return {
        family: toFamilyDTO(family),
        members: members.map(toMemberDTO),
        limits: getPlanLimits(family.plan),
        usage: await familyUsage(family.id, family.plan)
    }
})
