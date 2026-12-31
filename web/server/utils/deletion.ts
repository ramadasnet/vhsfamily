import {and, eq, exists, gt, inArray, isNull, lt, ne, not, notExists, or, sql, type SQL} from "drizzle-orm"
import {alias} from "drizzle-orm/sqlite-core"
import type {AnySQLiteColumn} from "drizzle-orm/sqlite-core"
import type {Family, User} from "../db/schema"

const membershipChanged = () => createError({statusCode: 409, statusMessage: "Family membership changed. Reload before trying again."})

/** SQL condition: the family exists and no deletion has claimed it. Put it in the statement that joins a family. */
export function familyActive(familyId: string) {
    const families = alias(tables.families, "active_family")
    return exists(db.select({id: families.id}).from(families).where(and(eq(families.id, familyId), isNull(families.deletingAt))))
}

/**
 * Write gate for media: call it after storing an object (or opening a multipart upload) under the family's prefix.
 * A deletion claims the family before it snapshots uploads and lists the prefix, so a write that still
 * finds the family active is seen by that deletion; otherwise `cleanup` removes the write here.
 */
export async function ensureFamilyWritable(familyId: string, cleanup?: () => Promise<unknown>, {allowBillingPreflight = false} = {}) {
    const unclaimed = isNull(tables.families.deletingAt)
    // Preflight can roll back and has not started listing objects yet.
    const writable = allowBillingPreflight ? or(unclaimed, lt(tables.families.deletingAt, new Date(0))) : unclaimed
    const [active] = await db.select({id: tables.families.id}).from(tables.families)
        .where(and(eq(tables.families.id, familyId), writable)).limit(1)
    if (active) return
    await cleanup?.().catch(() => {})
    throw createError({statusCode: 409, statusMessage: "This family is being deleted"})
}

/** Remove family media (including unreferenced blobs) before cascading database records. */
export async function deleteFamily(family: Family, options: {keepAccounts: true} | {lastUser: User} | {empty: true} | undefined = undefined) {
    const familyWhere = eq(tables.families.id, family.id)
    let eligible: ReturnType<typeof and>
    if (options && "empty" in options) {
        // Only a family nobody belongs to and that holds no media: nobody can join or upload once it is claimed.
        eligible = and(
            notExists(db.select({id: tables.users.id}).from(tables.users).where(eq(tables.users.familyId, family.id))),
            notExists(db.select({id: tables.videos.id}).from(tables.videos).where(eq(tables.videos.familyId, family.id)))
        )
    } else if (options && "lastUser" in options) {
        const {lastUser} = options
        const others = db.select({id: tables.users.id}).from(tables.users).where(and(eq(tables.users.familyId, family.id), ne(tables.users.id, lastUser.id)))
        const stillMember = db.select({id: tables.users.id}).from(tables.users).where(and(eq(tables.users.familyId, family.id), eq(tables.users.id, lastUser.id)))
        eligible = and(exists(stillMember), notExists(others))
    }

    // Claim the family together with the eligibility check: from now on nobody can join it (see familyActive),
    // and every media write is either seen by the cleanup below or removed by its writer (see ensureFamilyWritable).
    const startedAt = Date.now()
    const billingClaim = new Date(-startedAt)
    // Negative timestamps reserve billing preflight; positive timestamps allow interrupted cleanup to resume.
    const ready = gt(tables.families.deletingAt, new Date(0))
    const [claim] = await db.update(tables.families)
        .set({deletingAt: sql`case when ${ready} then ${tables.families.deletingAt} when ${tables.families.billingSubscriptionId} is not null then ${-startedAt} else ${startedAt} end`})
        .where(and(familyWhere, eligible, or(
            isNull(tables.families.deletingAt),
            ready,
            // A crashed preflight can be retried 30 seconds after its billing claim, leaving margin over the 10-second Creem timeout.
            sql`${tables.families.deletingAt} between ${30_000 - startedAt} and -1`,
        )))
        .returning({deletingAt: tables.families.deletingAt, subscriptionId: tables.families.billingSubscriptionId})
    if (!claim) throw membershipChanged()

    if (claim.subscriptionId && claim.deletingAt?.getTime() === billingClaim.getTime()) {
        const ownsBillingClaim = and(familyWhere, eq(tables.families.deletingAt, billingClaim))
        try {
            await cancelCreemSubscription(claim.subscriptionId)
        } catch (error) {
            await db.update(tables.families).set({deletingAt: null}).where(ownsBillingClaim).catch(() => {})
            throw error
        }
        const [confirmed] = await db.update(tables.families).set({deletingAt: new Date(startedAt)})
            .where(ownsBillingClaim).returning({id: tables.families.id})
        if (!confirmed) throw membershipChanged()
    }

    // Cancel background imports: an item already running fails its write check and removes its own objects.
    await db.delete(tables.importJobs).where(eq(tables.importJobs.familyId, family.id))
    // Stop films being made, so their containers write nothing after the files are listed below.
    await discardHighlights(eq(tables.highlightJobs.familyId, family.id))

    // Snapshot uploads after the claim: an upload opened later finds the family claimed and aborts itself.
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

    const claimed = and(familyWhere, ready)
    if (!options) {
        // Members are deleted with the family: first hand what they added to other families to those families.
        const members = db.select({id: tables.users.id}).from(tables.users).where(eq(tables.users.familyId, family.id))
        const stillClaimed = exists(db.select({id: tables.families.id}).from(tables.families).where(claimed))
        await db.batch([
            ...keepSharedContent((author) => inArray(author, members),
                and(stillClaimed, ne(tables.videos.familyId, family.id)), and(stillClaimed, ne(tables.albums.familyId, family.id))),
            db.delete(tables.families).where(claimed)
        ])
        return
    }

    if ("empty" in options) {
        const [deleted] = await db.delete(tables.families).where(claimed).returning({id: tables.families.id})
        if (!deleted) throw membershipChanged()
    } else if ("keepAccounts" in options) {
        // Nobody can join a claimed family, so this snapshot is complete; the batch still verifies it.
        const members = await db.select().from(tables.users).where(eq(tables.users.familyId, family.id))
        const memberOf = (familyId: AnySQLiteColumn | string) => db.select({id: tables.users.id}).from(tables.users).where(eq(tables.users.familyId, familyId))
        const removeFamily = db.delete(tables.families).where(and(claimed, notExists(memberOf(family.id)))).returning({id: tables.families.id})
        let deleted: {id: string}[]
        if (!members.length) {
            deleted = await removeFamily
        } else {
            // Every move depends on this, so the batch moves all snapshotted members or none of them.
            const unchanged = and(
                exists(db.select({id: tables.families.id}).from(tables.families).where(claimed)),
                notExists(db.select({id: tables.users.id}).from(tables.users).where(and(eq(tables.users.familyId, family.id),
                    sql`${tables.users.id} not in (select value from json_each(${JSON.stringify(members.map((member) => member.id))}))`)))
            )
            const homes = members.map((member) => ({member, id: newId()}))
            const [first, ...moves] = homes.flatMap(({member, id}) => [
                db.insert(tables.families).values({id, name: defaultFamilyName(member.name)}),
                db.update(tables.users).set({familyId: id, role: "owner"}).where(and(eq(tables.users.id, member.id), eq(tables.users.familyId, family.id), unchanged))
            ])
            // New families nobody moved into (refused or departed members) are dropped in the same transaction.
            const dropEmptyHomes = db.delete(tables.families).where(and(
                sql`${tables.families.id} in (select value from json_each(${JSON.stringify(homes.map((home) => home.id))}))`,
                notExists(memberOf(tables.families.id))))
            const results = await db.batch([first!, ...moves, removeFamily, dropEmptyHomes])
            deleted = results.at(-2) as {id: string}[]
        }
        if (!deleted.length) throw membershipChanged()
    } else {
        const {lastUser} = options
        const [, , deleted] = await db.batch([
            ...keepSharedContent(authoredBy(lastUser), and(eligible, ne(tables.videos.familyId, family.id)), and(eligible, ne(tables.albums.familyId, family.id))),
            db.delete(tables.families).where(and(claimed, eligible)).returning({id: tables.families.id})
        ])
        if (!deleted.length) throw membershipChanged()
    }
}

/** SQL condition on a user id column, matching the users whose content is handed over. */
type Leaving = (userId: AnySQLiteColumn) => SQL

const authoredBy = (user: User): Leaving => (userId) => eq(userId, user.id)

/** Give content by leaving users to a replacement from each content item's family, including families they left. */
function keepSharedContent(leaving: Leaving, videoWhere: ReturnType<typeof and>, albumWhere: ReturnType<typeof and>) {
    const members = alias(tables.users, "replacement_member")
    const replacement = (familyId: AnySQLiteColumn) => db.select({id: members.id}).from(members)
        .where(and(eq(members.familyId, familyId), not(leaving(members.id))))
        .orderBy(sql`${members.role} = 'owner' DESC`, members.createdAt, members.id).limit(1)
    const videoOwner = replacement(tables.videos.familyId)
    const albumOwner = replacement(tables.albums.familyId)
    return [
        db.update(tables.videos).set({uploadedById: sql`(${videoOwner})`}).where(and(videoWhere, leaving(tables.videos.uploadedById), exists(videoOwner))),
        db.update(tables.albums).set({createdById: sql`(${albumOwner})`}).where(and(albumWhere, leaving(tables.albums.createdById), exists(albumOwner)))
    ] as const
}

/** Delete a member without cascading media they added to a shared family. */
export async function deleteOwnAccount(user: User, family: Family, deleteFamilyConfirmed: boolean) {
    const others = db.select({id: tables.users.id}).from(tables.users).where(and(eq(tables.users.familyId, family.id), ne(tables.users.id, user.id)))
    const [other] = await others.limit(1)
    if (deleteFamilyConfirmed !== !other) throw membershipChanged()
    if (!other) {
        await deleteFamily(family, {lastUser: user})
        return
    }
    if (user.role === "owner") {
        throw createError({statusCode: 409, statusMessage: "Delete the family before deleting the owner's account"})
    }
    const userWhere = and(eq(tables.users.id, user.id), eq(tables.users.familyId, family.id), eq(tables.users.role, "member"))
    // Refuse if everyone else left after the scope check.
    const eligible = and(exists(db.select({id: tables.users.id}).from(tables.users).where(userWhere)), exists(others))
    const [, , deleted] = await db.batch([
        ...keepSharedContent(authoredBy(user), eligible, eligible),
        db.delete(tables.users).where(and(userWhere, eligible)).returning({id: tables.users.id})
    ])
    if (!deleted.length) throw membershipChanged()
    // Unsaved cloud films and uploaded music go with the account; saved films are videos of the family. The regular sweep retries what fails here.
    await discardOrphanHighlights().catch(() => console.warn("[highlights] films of a deleted account are left to the sweep"))
    await discardOrphanMusic().catch(() => console.warn("[music] files of a deleted account are left to the sweep"))
}
