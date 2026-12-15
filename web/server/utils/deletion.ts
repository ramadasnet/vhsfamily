import {and, eq, exists, ne, notExists, sql} from "drizzle-orm"
import {alias} from "drizzle-orm/sqlite-core"
import type {AnySQLiteColumn} from "drizzle-orm/sqlite-core"
import type {Family, User} from "../db/schema"

/** Remove family media (including unreferenced blobs) before cascading database records. */
export async function deleteFamily(family: Family, options: {keepAccounts: true} | {lastUser: User} | undefined = undefined) {
    if (family.billingSubscriptionId) await cancelCreemSubscription(family.billingSubscriptionId)

    const familyVideos = await db.select({objectKey: tables.videos.objectKey, uploadId: tables.videos.uploadId}).from(tables.videos).where(eq(tables.videos.familyId, family.id))
    for (const video of familyVideos) {
        if (!video.uploadId) continue
        const upload = await blob.resumeMultipartUpload(video.objectKey, video.uploadId)
        await upload.abort().catch((error) => {
            // A completed or previously aborted upload no longer exists.
            if (error?.code !== 10024 && !String(error?.message).includes("NoSuchUpload")) throw error
        })
    }

    let cursor: string | undefined
    do {
        const page = await blob.list({prefix: mediaKeys.familyPrefix(family.id), cursor})
        for (let i = 0; i < page.blobs.length; i += 1000) {
            await blob.del(page.blobs.slice(i, i + 1000).map((item) => item.pathname))
        }
        cursor = page.cursor
    } while (cursor)

    const familyWhere = eq(tables.families.id, family.id)
    if (!options) {
        await db.delete(tables.families).where(familyWhere)
        return
    }

    if ("keepAccounts" in options) {
        const familyMembers = db.select().from(tables.users).where(eq(tables.users.familyId, family.id))
        const members = await familyMembers
        const moves = members.flatMap((member) => {
            const id = newId()
            return [
                db.insert(tables.families).values({id, name: defaultFamilyName(member.name)}),
                db.update(tables.users).set({familyId: id, role: "owner"}).where(and(eq(tables.users.id, member.id), eq(tables.users.familyId, family.id)))
            ]
        })
        // Execute the moves and delete together, so a database failure cannot split the family.
        const removeFamily = db.delete(tables.families).where(and(familyWhere, notExists(familyMembers))).returning({id: tables.families.id})
        const [first, ...rest] = moves
        if (!first) {
            if ((await removeFamily).length) return
        } else {
            const results = await db.batch([first, ...rest, removeFamily])
            const deleted = results.at(-1)
            if (Array.isArray(deleted) && deleted.length) return
        }
        throw createError({statusCode: 409, statusMessage: "Family membership changed. Try again."})
    } else {
        const {lastUser} = options
        const others = db.select().from(tables.users).where(and(eq(tables.users.familyId, family.id), ne(tables.users.id, lastUser.id)))
        const stillMember = db.select().from(tables.users).where(and(eq(tables.users.familyId, family.id), eq(tables.users.id, lastUser.id)))
        const eligible = and(exists(stillMember), notExists(others))
        const [, , deleted] = await db.batch([
            ...keepSharedContent(lastUser, and(eligible, ne(tables.videos.familyId, family.id)), and(eligible, ne(tables.albums.familyId, family.id))),
            db.delete(tables.families).where(and(familyWhere, eligible)).returning({id: tables.families.id})
        ])
        if (!deleted.length) throw createError({statusCode: 409, statusMessage: "Family membership changed. Try again."})
    }
}

/** Use a replacement from each content item's family, including families the user left. */
function keepSharedContent(user: User, videoWhere: ReturnType<typeof and>, albumWhere: ReturnType<typeof and>) {
    const members = alias(tables.users, "replacement_member")
    const replacement = (familyId: AnySQLiteColumn) => db.select({id: members.id}).from(members)
        .where(and(eq(members.familyId, familyId), ne(members.id, user.id)))
        .orderBy(sql`${members.role} = 'owner' DESC`, members.createdAt, members.id).limit(1)
    const videoOwner = replacement(tables.videos.familyId)
    const albumOwner = replacement(tables.albums.familyId)
    return [
        db.update(tables.videos).set({uploadedById: sql`(${videoOwner})`}).where(and(videoWhere, eq(tables.videos.uploadedById, user.id), exists(videoOwner))),
        db.update(tables.albums).set({createdById: sql`(${albumOwner})`}).where(and(albumWhere, eq(tables.albums.createdById, user.id), exists(albumOwner)))
    ] as const
}

/** Delete a member without cascading media they added to a shared family. */
export async function deleteOwnAccount(user: User, family: Family) {
    const [other] = await db.select({id: tables.users.id}).from(tables.users).where(and(eq(tables.users.familyId, family.id), ne(tables.users.id, user.id))).limit(1)
    if (!other) {
        await deleteFamily(family, {lastUser: user})
        return
    }
    if (user.role === "owner") {
        throw createError({statusCode: 409, statusMessage: "Delete the family before deleting the owner's account"})
    }
    const userWhere = and(eq(tables.users.id, user.id), eq(tables.users.familyId, family.id), eq(tables.users.role, "member"))
    const eligible = exists(db.select().from(tables.users).where(userWhere))
    const [, , deleted] = await db.batch([
        ...keepSharedContent(user, eligible, eligible),
        db.delete(tables.users).where(userWhere).returning({id: tables.users.id})
    ])
    if (!deleted.length) throw createError({statusCode: 409, statusMessage: "Family membership changed. Try again."})
}
