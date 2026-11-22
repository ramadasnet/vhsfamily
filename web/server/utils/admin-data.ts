import {and, asc, count, eq, ne, sql} from "drizzle-orm"
import {z} from "zod"
import type {H3Event} from "h3"
import type {Family, User} from "../db/schema"
import type {AdminFamily, AdminUser} from "~~/shared/types/admin"

export const adminPagination = z.object({
    q: z.string().trim().max(200).default(""),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
})

export async function adminFamilyById(id: string): Promise<Family> {
    const [family] = await db.select().from(tables.families).where(eq(tables.families.id, id)).limit(1)
    if (!family) throw createError({statusCode: 404, statusMessage: "Family not found"})
    return family
}

export async function adminUserById(id: string): Promise<User> {
    const [user] = await db.select().from(tables.users).where(eq(tables.users.id, id)).limit(1)
    if (!user) throw createError({statusCode: 404, statusMessage: "User not found"})
    return user
}

export function adminRouteId(event: H3Event): string {
    return getRouterParam(event, "id")!
}

export async function toAdminFamily(family: Family): Promise<AdminFamily> {
    const [[members], [videos]] = await Promise.all([
        db.select({n: count()}).from(tables.users).where(eq(tables.users.familyId, family.id)),
        db.select({n: count(), bytes: sql<number>`coalesce(sum(case when ${tables.videos.status} != 'failed' then ${tables.videos.sizeBytes} else 0 end), 0)`}).from(tables.videos).where(eq(tables.videos.familyId, family.id))
    ])
    return {id: family.id, name: family.name, plan: family.plan, effectivePlan: effectivePlan(family.plan), billingCustomerId: family.billingCustomerId, billingSubscriptionId: family.billingSubscriptionId, createdAt: family.createdAt.getTime(), memberCount: members?.n ?? 0, videoCount: videos?.n ?? 0, storageBytes: Number(videos?.bytes ?? 0)}
}

export async function toAdminUser(user: User): Promise<AdminUser> {
    const [family, accounts] = await Promise.all([
        adminFamilyById(user.familyId),
        db.select({provider: tables.oauthAccounts.provider}).from(tables.oauthAccounts).where(eq(tables.oauthAccounts.userId, user.id))
    ])
    return {...toMemberDTO(user), familyId: user.familyId, familyName: family.name, providers: [...new Set(accounts.map((a) => a.provider))], lastLoginAt: user.lastLoginAt.getTime(), isAdmin: isAdminEmail(user.email, useRuntimeConfig().adminEmails)}
}

export async function deleteAdminFamily(familyId: string) {
    const [videos, albums] = await Promise.all([
        db.select({objectKey: tables.videos.objectKey, thumbnailKey: tables.videos.thumbnailKey}).from(tables.videos).where(eq(tables.videos.familyId, familyId)),
        db.select({coverKey: tables.albums.coverKey}).from(tables.albums).where(eq(tables.albums.familyId, familyId))
    ])
    await deleteBlobs([...videos.flatMap((v) => [v.objectKey, v.thumbnailKey]), ...albums.map((a) => a.coverKey)])
    await db.delete(tables.families).where(eq(tables.families.id, familyId))
}

export async function adminRemainingMembers(user: User) {
    return db.select().from(tables.users).where(and(eq(tables.users.familyId, user.familyId), ne(tables.users.id, user.id))).orderBy(asc(tables.users.createdAt), asc(tables.users.id))
}

/** Keep content in its original family when its creator leaves or is deleted. */
export function reassignAdminContent(userId: string, ownerId: string) {
    return [
        db.update(tables.videos).set({uploadedById: ownerId}).where(eq(tables.videos.uploadedById, userId)),
        db.update(tables.albums).set({createdById: ownerId}).where(eq(tables.albums.createdById, userId)),
        db.update(tables.aiJobs).set({requestedById: ownerId}).where(eq(tables.aiJobs.requestedById, userId)),
        db.update(tables.familyInvites).set({invitedById: ownerId}).where(eq(tables.familyInvites.invitedById, userId))
    ] as const
}
