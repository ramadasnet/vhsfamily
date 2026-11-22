import {and, count, eq, gt, isNull} from "drizzle-orm"
import type {AdminFamilyDetail} from "~~/shared/types/admin"

export default defineEventHandler(async (event): Promise<AdminFamilyDetail> => {
    await requireAdmin(event)
    const family = await adminFamilyById(adminRouteId(event))
    const [members, usage, [albums], invites, creditBalance] = await Promise.all([
        db.select().from(tables.users).where(eq(tables.users.familyId, family.id)).orderBy(tables.users.createdAt),
        familyUsage(family.id, family.plan),
        db.select({n: count()}).from(tables.albums).where(eq(tables.albums.familyId, family.id)),
        db.select().from(tables.familyInvites).where(and(eq(tables.familyInvites.familyId, family.id), isNull(tables.familyInvites.acceptedAt), gt(tables.familyInvites.expiresAt, now()))),
        creemEnabled() && family.billingCustomerId ? getCreditBalance(family.billingCustomerId).catch(() => null) : Promise.resolve(null)
    ])
    return {
        family: await toAdminFamily(family),
        members: members.map((u) => ({...toMemberDTO(u), lastLoginAt: u.lastLoginAt.getTime()})),
        usage, limits: getPlanLimits(family.plan), albumsCount: albums?.n ?? 0, creditBalance,
        pendingInvites: invites.map((i) => ({id: i.id, email: i.email, invitedById: i.invitedById, expiresAt: i.expiresAt.getTime(), createdAt: i.createdAt.getTime()}))
    }
})
