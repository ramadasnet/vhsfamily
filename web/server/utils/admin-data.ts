import {and, asc, count, eq, inArray, ne, sql} from "drizzle-orm"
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
    const [item] = await toAdminFamilies([family])
    return item!
}

/** Maps a page of families with two grouped count queries, whatever the page size. */
export async function toAdminFamilies(families: Family[]): Promise<AdminFamily[]> {
    if (!families.length) return []
    const ids = families.map((f) => f.id)
    const [members, videos] = await Promise.all([
        db.select({familyId: tables.users.familyId, n: count()}).from(tables.users).where(inArray(tables.users.familyId, ids)).groupBy(tables.users.familyId),
        db.select({familyId: tables.videos.familyId, n: count(), bytes: sql<number>`coalesce(sum(case when ${tables.videos.status} != 'failed' then ${tables.videos.sizeBytes} else 0 end), 0)`}).from(tables.videos).where(inArray(tables.videos.familyId, ids)).groupBy(tables.videos.familyId)
    ])
    const memberCounts = new Map(members.map((m) => [m.familyId, m.n]))
    const videoStats = new Map(videos.map((v) => [v.familyId, v]))
    return families.map((family) => {
        const v = videoStats.get(family.id)
        return {id: family.id, name: family.name, plan: family.plan, effectivePlan: effectivePlan(family.plan), billingCustomerId: family.billingCustomerId, billingSubscriptionId: family.billingSubscriptionId, createdAt: family.createdAt.getTime(), memberCount: memberCounts.get(family.id) ?? 0, videoCount: v?.n ?? 0, storageBytes: Number(v?.bytes ?? 0)}
    })
}

export async function toAdminUser(user: User): Promise<AdminUser> {
    const [item] = await toAdminUsers([user])
    return item!
}

/** Maps a page of users with one family query and one provider query, whatever the page size. */
export async function toAdminUsers(users: User[]): Promise<AdminUser[]> {
    if (!users.length) return []
    const [families, accounts] = await Promise.all([
        db.select({id: tables.families.id, name: tables.families.name}).from(tables.families).where(inArray(tables.families.id, [...new Set(users.map((u) => u.familyId))])),
        db.select({userId: tables.oauthAccounts.userId, provider: tables.oauthAccounts.provider}).from(tables.oauthAccounts).where(inArray(tables.oauthAccounts.userId, users.map((u) => u.id)))
    ])
    const familyNames = new Map(families.map((f) => [f.id, f.name]))
    const adminEmails = publicRuntimeConfig().adminEmails
    return users.map((user) => {
        const familyName = familyNames.get(user.familyId)
        if (familyName === undefined) throw createError({statusCode: 404, statusMessage: "Family not found"})
        const providers = [...new Set(accounts.filter((a) => a.userId === user.id).map((a) => a.provider))]
        return {...toMemberDTO(user), familyId: user.familyId, familyName, providers, lastLoginAt: user.lastLoginAt.getTime(), isAdmin: isAdminEmail(user.email, adminEmails)}
    })
}

export async function deleteAdminFamily(familyId: string) {
    const [videos, albums] = await Promise.all([
        db.select({objectKey: tables.videos.objectKey, thumbnailKey: tables.videos.thumbnailKey, uploadId: tables.videos.uploadId}).from(tables.videos).where(eq(tables.videos.familyId, familyId)),
        db.select({coverKey: tables.albums.coverKey}).from(tables.albums).where(eq(tables.albums.familyId, familyId))
    ])
    // Abort in-flight multipart uploads so their parts don't linger in storage.
    await Promise.all(videos.filter((v) => v.uploadId).map(async (v) => {
        const mpu = await blob.resumeMultipartUpload(v.objectKey, v.uploadId!).catch(() => null)
        await mpu?.abort().catch(() => {})
    }))
    await deleteBlobs([...videos.flatMap((v) => [v.objectKey, v.thumbnailKey]), ...albums.map((a) => a.coverKey)])
    await db.delete(tables.families).where(eq(tables.families.id, familyId))
}

/** Whether a family still holds any videos or albums. */
export async function adminFamilyHasContent(familyId: string): Promise<boolean> {
    const [[video], [album]] = await Promise.all([
        db.select({id: tables.videos.id}).from(tables.videos).where(eq(tables.videos.familyId, familyId)).limit(1),
        db.select({id: tables.albums.id}).from(tables.albums).where(eq(tables.albums.familyId, familyId)).limit(1)
    ])
    return Boolean(video || album)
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
        db.update(tables.familyInvites).set({invitedById: ownerId}).where(eq(tables.familyInvites.invitedById, userId)),
        // Imports run with the leaving user's Google account: stop them (an item already being copied discards its copy).
        db.delete(tables.importJobs).where(eq(tables.importJobs.userId, userId))
    ] as const
}
