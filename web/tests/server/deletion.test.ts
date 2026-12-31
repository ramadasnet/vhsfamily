import {Database, type SQLQueryBindings} from "bun:sqlite"
import {afterAll, beforeAll, beforeEach, expect, test} from "bun:test"
import {eq} from "drizzle-orm"
import type {AsyncRemoteCallback} from "drizzle-orm/sqlite-proxy"
import {drizzle} from "drizzle-orm/sqlite-proxy"
import {createError, defineEventHandler, readValidatedBody, type H3Event} from "h3"
import {migrateLocalDb} from "../../server/db/local"
import * as tables from "../../server/db/schema"
import {defaultFamilyName, findValidInvite, requireOwner, requireUser, resolveProviderUser, upsertOAuthAccount} from "../../server/utils/auth"
import {cancelCreemSubscription, getCreemSubscription} from "../../server/utils/creem"
import {deleteFamily, deleteOwnAccount, ensureFamilyWritable, familyActive} from "../../server/utils/deletion"
import {discardHighlights, discardOrphanHighlights} from "../../server/utils/highlights/films"
import {discardOrphanMusic} from "../../server/utils/highlights/music"
import {touchAlbum} from "../../server/utils/queries"
import {adminFamilyById, adminRemainingMembers, adminUserById, reassignAdminContent} from "../../server/utils/admin-data"
import {updateFamilyBilling} from "../../server/utils/billing"
import {generateAlbumCover} from "../../server/utils/ai/album-cover"
import {requireAlbumRow, requireVideoRow} from "../../server/utils/queries"
import {canAddVideo, canCreateAlbum, getPlanLimits} from "../../shared/utils/plans"

const sqlite = new Database(":memory:")
sqlite.exec("PRAGMA foreign_keys = ON")
migrateLocalDb(sqlite)
const execute = (sql: string, params: unknown[], method: string) => {
    const statement = sqlite.query(sql)
    const bindings = params as SQLQueryBindings[]
    if (method === "run") {
        statement.run(...bindings)
        return {rows: []}
    }
    const rows = statement.values(...bindings)
    return {rows: method === "get" ? rows[0] as unknown[] : rows}
}
let beforeQuery: ((sql: string) => void) | undefined
const query: AsyncRemoteCallback = async (...args) => {
    beforeQuery?.(args[0])
    return execute(...args)
}
const db = drizzle(query, async (queries) => sqlite.transaction(() => queries.map(({sql, params, method}) => execute(sql, params, method)))(), {schema: tables, casing: "snake_case"})

const prefix = "families/shared/"
const objectKey = prefix + "videos/video/source.mp4"
const coverKey = prefix + "albums/album/cover.png"
const orphanKey = prefix + "photos/unreferenced/thumbnail.jpg"
const otherObjectKey = "families/private/videos/video/source.mp4"
const media = new Set<string>()
const performed: string[] = []
const cancelSignals: (AbortSignal | undefined)[] = []
let billingUnavailable = false
let billingTimedOut = false
let webhookSubscription: {id: string; status: string; product: string; metadata?: {familyId: string}} | undefined
/** Runs while billing is cancelled, to race a deletion. */
let duringCancel: (() => Promise<unknown>) | null = null
const globals = globalThis as Record<string, unknown>
const stubs = {
    db, tables, requireUser, requireOwner, deleteFamily, deleteOwnAccount, defaultFamilyName, createError,
    familyActive, findValidInvite, upsertOAuthAccount, discardHighlights, discardOrphanHighlights, discardOrphanMusic,
    cancelCreemSubscription, getCreemSubscription, defineEventHandler,
    newId: () => crypto.randomUUID(),
    publicRuntimeConfig: () => ({creem: {apiKey: "creem_test_fixture", premiumProductId: "premium"}}),
    updateFamilyBilling,
    verifyCreemSignature: async () => true,
    readRawBody: async (event: H3Event) => JSON.stringify(event.context.body),
    $fetch: async (url: string, options: {method: string; body?: {mode?: string}; signal?: AbortSignal}) => {
        cancelSignals.push(options.signal)
        if (billingTimedOut) throw new DOMException("The operation timed out.", "TimeoutError")
        if (billingUnavailable) throw createError({statusCode: 503})
        if (url.endsWith("/cancel")) {
            await duringCancel?.()
            expect(options.method).toBe("POST")
            expect(options.body).toEqual({mode: "immediate"})
            performed.push("cancel")
            return {status: "canceled"}
        }
        return webhookSubscription ?? {status: "active"}
    },
    getRequestHeader: () => undefined,
    requireUserSession: async (event: H3Event) => {
        if (!event.context.userId) throw createError({statusCode: 401})
        return {user: {id: event.context.userId}}
    },
    readBody: async (event: H3Event) => ({confirmation: event.context.confirmation, deleteFamily: event.context.deleteFamily}),
    readValidatedBody: (event: H3Event, validate: Parameters<typeof readValidatedBody>[1]) => readValidatedBody(
        {...event, method: "POST", node: {req: {headers: {"content-type": "application/json"}, body: event.context.body}}} as H3Event,
        validate,
    ),
    getRouterParam: (event: H3Event, name: string) => name === "token" ? event.context.token : event.context.albumId,
    getValidatedQuery: async (event: H3Event, validate: (query: unknown) => unknown) => validate(event.context.query),
    readFormData: async (event: H3Event) => event.context.form,
    setUserSession: async () => {},
    toSessionUser: (user: {id: string}) => ({id: user.id}),
    requireAlbumRow, requireVideoRow, getPlanLimits, canAddVideo, canCreateAlbum,
    familyUsage: async () => ({albums: 0, videos: 0, storageBytes: 0}),
    normalizeMime: (mime: string) => mime,
    isAllowedPhotoType: (mime: string) => mime.startsWith("image/"),
    isAllowedVideoType: (mime: string) => mime.startsWith("video/"),
    extensionForMime: () => "mp4",
    formatBytes: String,
    UPLOAD_PART_SIZE: 1,
    setResponseStatus: () => undefined,
    mediaUrl: (key: string) => key,
    touchAlbum, now: () => new Date(),
    adminFamilyById, adminRemainingMembers, adminUserById, reassignAdminContent,
    adminRouteId: (event: H3Event) => event.context.routeId,
    // The admin is the owner of the "private" family.
    requireAdmin: async () => ({user: {id: "outsider"}, family: {id: "private"}}),
    deleteBlobs: async (keys: (string | null)[]) => {
        for (const key of keys) if (key) media.delete(key)
        performed.push("delete blob")
    },
    clearUserSession: async (event: H3Event) => { event.context.userId = undefined },
    sendNoContent: () => undefined,
    mediaKeys: {
        familyPrefix: (id: string) => `families/${id}/`,
        albumCover: () => coverKey,
        videoSource: (familyId: string, id: string) => `families/${familyId}/videos/${id}/source.mp4`,
        photoSource: (familyId: string, id: string) => `families/${familyId}/photos/${id}/source.jpg`,
        videoPoster: (familyId: string, id: string) => `families/${familyId}/videos/${id}/poster.jpg`,
        photoThumbnail: (familyId: string, id: string) => `families/${familyId}/photos/${id}/thumbnail.jpg`
    },
    ensureFamilyWritable,
    aiImageEnabled: () => true,
    reserveAiCreation: async () => ({kind: "included"}),
    generateImage: async () => ({bytes: new Uint8Array([1]), mimeType: "image/png", model: "fixture"}),
    settleAiCreation: async () => {},
    releaseAiCreation: async () => {},
    blob: {
        async put(key: string) { media.add(key) },
        async createMultipartUpload() {
            return {uploadId: "new-mpu", abort: async () => { performed.push("abort upload") }}
        },
        async resumeMultipartUpload(key: string, id: string) {
            expect(key).toBe(objectKey)
            expect(id).toBe("mpu")
            return {abort: async () => { performed.push("abort") }}
        },
        async list({prefix, cursor}: {prefix: string; cursor?: string}) {
            const keys = [...media].filter((key) => key.startsWith(prefix)).sort()
            const pathname = keys.find((key) => !cursor || key > cursor)
            return {blobs: pathname ? [{pathname}] : [], cursor: keys.length > 1 ? pathname : undefined}
        },
        async del(keys: string | string[]) {
            for (const key of [keys].flat()) media.delete(key)
            performed.push("delete blob")
        }
    }
}
const originals = Object.getOwnPropertyDescriptors(globalThis)
let removeAccount: typeof import("../../server/api/me/delete.post").default
let removeFamily: typeof import("../../server/api/family/delete.post").default
let removeVideos: typeof import("../../server/api/albums/[id]/videos/delete.post").default
let adminDeleteUser: typeof import("../../server/api/internal/admin/users/[id].delete").default
let adminDeleteFamily: typeof import("../../server/api/internal/admin/families/[id].delete").default
let creemWebhook: typeof import("../../server/api/webhooks/creem.post").default
let acceptInvite: typeof import("../../server/api/invites/[token]/accept.post").default
let initUpload: typeof import("../../server/api/upload/init.post").default
let uploadPoster: typeof import("../../server/api/upload/poster.post").default

beforeAll(async () => {
    Object.assign(globals, stubs)
    removeAccount = (await import("../../server/api/me/delete.post")).default
    removeFamily = (await import("../../server/api/family/delete.post")).default
    removeVideos = (await import("../../server/api/albums/[id]/videos/delete.post")).default
    adminDeleteUser = (await import("../../server/api/internal/admin/users/[id].delete")).default
    adminDeleteFamily = (await import("../../server/api/internal/admin/families/[id].delete")).default
    creemWebhook = (await import("../../server/api/webhooks/creem.post")).default
    acceptInvite = (await import("../../server/api/invites/[token]/accept.post")).default
    initUpload = (await import("../../server/api/upload/init.post")).default
    uploadPoster = (await import("../../server/api/upload/poster.post")).default
})
afterAll(() => {
    for (const key of Object.keys(stubs)) {
        if (originals[key]) Object.defineProperty(globals, key, originals[key])
        else delete globals[key]
    }
    sqlite.close()
})
beforeEach(async () => {
    await db.delete(tables.families)
    await db.insert(tables.families).values([{id: "shared", name: "Family Archive", billingSubscriptionId: "sub_fixture"}, {id: "private", name: "Private"}])
    await db.insert(tables.users).values([
        {id: "owner", name: "Alex", role: "owner", familyId: "shared"},
        {id: "member", name: "Cameron", role: "member", familyId: "shared"},
        {id: "outsider", name: "Robin", role: "owner", familyId: "private"}
    ])
    await db.insert(tables.oauthAccounts).values({id: "login", userId: "member", provider: "google", providerAccountId: "provider-member"})
    await db.insert(tables.familyInvites).values({id: "invite", familyId: "shared", token: "token", invitedById: "owner", expiresAt: new Date()})
    await db.insert(tables.albums).values({id: "album", familyId: "shared", name: "Album", coverKey, createdById: "member"})
    await db.insert(tables.videos).values({id: "video", familyId: "shared", albumId: "album", title: "Video", objectKey, uploadId: "mpu", uploadedById: "member"})
    await db.insert(tables.importJobs).values({id: "job", familyId: "shared", userId: "member", albumId: "album", provider: "google_photos", sessionId: "session"})
    await db.insert(tables.importItems).values({id: "item", jobId: "job", sourceItemId: "source", mediaType: "photo", filename: "photo.jpg", item: "{}", listedAt: new Date()})
    media.clear()
    for (const key of [objectKey, coverKey, orphanKey, otherObjectKey]) media.add(key)
    performed.length = 0
    cancelSignals.length = 0
    billingUnavailable = false
    billingTimedOut = false
    duringCancel = null
})

test("late Premium checkout and subscription events cancel billing for missing or deleting families", async () => {
    const webhook = (eventType: string, object: unknown) => creemWebhook({context: {body: {eventType, object}}} as H3Event)
    webhookSubscription = {id: "late", status: "active", product: "premium"}
    try {
        await webhook("checkout.completed", {metadata: {familyId: "missing"}, subscription: {id: "late"}})
        expect(performed).toEqual(["cancel"])

        webhookSubscription.metadata = {familyId: "shared"}
        await db.update(tables.families).set({deletingAt: new Date(-Date.now())}).where(eq(tables.families.id, "shared"))
        await expect(webhook("subscription.active", {id: "late"})).rejects.toMatchObject({statusCode: 503})
        expect(performed).toEqual(["cancel"])
        expect((await familyRow("shared"))?.billingSubscriptionId).toBe("sub_fixture")

        await db.update(tables.families).set({deletingAt: new Date()}).where(eq(tables.families.id, "shared"))
        await webhook("subscription.active", {id: "late"})
        expect(performed).toEqual(["cancel", "cancel"])

        delete webhookSubscription.metadata
        await webhook("subscription.active", {id: "late"})
        expect(performed).toEqual(["cancel", "cancel"])
    } finally {
        webhookSubscription = undefined
    }
})

test("family deletion cancels a subscription attached after the family was read", async () => {
    const stale = {...(await familyRow("shared"))!, billingSubscriptionId: null}
    await deleteFamily(stale, {keepAccounts: true})
    expect(performed[0]).toBe("cancel")
})

const familyRow = async (id: string) => (await db.select().from(tables.families).where(eq(tables.families.id, id)))[0]
const inviteProfile = {provider: "google", providerAccountId: "provider-new", name: "Jamie", email: null, avatarUrl: null}

function request(userId?: string, confirmation?: string, deleteFamily: boolean | null = false) {
    return {context: {userId, confirmation, deleteFamily}} as H3Event
}

function videoDeletion(albumId: string, body: unknown, userId?: string) {
    return removeVideos({context: {albumId, body, userId}} as H3Event)
}

async function seedBulkVideos() {
    await db.insert(tables.albums).values([
        {id: "another-album", familyId: "shared", name: "Another", createdById: "owner"},
        {id: "private-album", familyId: "private", name: "Private", createdById: "outsider"},
    ])
    await db.update(tables.albums).set({updatedAt: new Date(0)}).where(eq(tables.albums.id, "album"))
    await db.insert(tables.videos).values([
        {id: "first", albumId: "album", familyId: "shared", uploadedById: "owner", title: "First", objectKey: "first-source", thumbnailKey: "first-poster", status: "ready"},
        {id: "second", albumId: "album", familyId: "shared", uploadedById: "member", title: "Second", objectKey: "second-source", status: "ready"},
        {id: "photo", albumId: "album", familyId: "shared", uploadedById: "owner", title: "Photo", objectKey: "photo-source", mediaType: "photo", status: "ready"},
        {id: "another", albumId: "another-album", familyId: "shared", uploadedById: "owner", title: "Another", objectKey: "another-source", status: "ready"},
        {id: "private", albumId: "private-album", familyId: "private", uploadedById: "outsider", title: "Private", objectKey: otherObjectKey, status: "ready"},
    ])
    await db.insert(tables.watchProgress).values([{userId: "owner", videoId: "first"}, {userId: "member", videoId: "another"}])
    for (const key of ["first-source", "first-poster", "second-source", "photo-source", "another-source"]) media.add(key)
}

test("a family member can delete multiple videos from the same album without deleting photos", async () => {
    await seedBulkVideos()
    await videoDeletion("album", {ids: ["first", "second", "first"]}, "member")
    const remaining = await db.select({id: tables.videos.id}).from(tables.videos)
    expect(remaining.map(row => row.id).sort()).toEqual(["another", "photo", "private", "video"])
    expect(await db.select().from(tables.watchProgress)).toMatchObject([{videoId: "another"}])
    for (const key of ["first-source", "first-poster", "second-source"]) expect(media.has(key)).toBe(false)
    for (const key of ["photo-source", "another-source", otherObjectKey, coverKey]) expect(media.has(key)).toBe(true)
    const [album] = await db.select().from(tables.albums).where(eq(tables.albums.id, "album"))
    expect(album?.updatedAt.getTime()).toBeGreaterThan(0)
})

test("bulk video deletion validates input and rejects an entire out-of-scope or stale selection", async () => {
    await seedBulkVideos()
    await expect(videoDeletion("album", {ids: ["first"]})).rejects.toMatchObject({statusCode: 401})
    for (const ids of [[], [123]]) {
        await expect(videoDeletion("album", {ids}, "member")).rejects.toMatchObject({statusCode: 400})
    }
    for (const invalid of ["another", "private", "photo", "video", "missing"]) {
        await expect(videoDeletion("album", {ids: ["first", invalid]}, "member")).rejects.toMatchObject({statusCode: 404})
    }
    await expect(videoDeletion("album", {ids: ["first"]}, "outsider")).rejects.toMatchObject({statusCode: 404})
    expect(await db.select().from(tables.videos)).toHaveLength(6)
    expect(performed).toEqual([])
})

test("rejects unauthenticated, non-owner, unconfirmed and shared-owner account deletion attempts", async () => {
    await expect(removeAccount(request())).rejects.toMatchObject({statusCode: 401})
    await expect(removeFamily(request("member", "Family Archive"))).rejects.toMatchObject({statusCode: 403})
    await expect(removeFamily(request("owner", "Wrong name"))).rejects.toMatchObject({statusCode: 400})
    await expect(removeAccount(request("member", "delete"))).rejects.toMatchObject({statusCode: 400})
    await expect(removeAccount(request("owner", "DELETE"))).rejects.toMatchObject({statusCode: 409})
    expect(await db.select().from(tables.users)).toHaveLength(3)
    expect(performed).toEqual([])
})

test("deletes the member's identity and imports without deleting the shared library", async () => {
    const event = request("member", "DELETE")
    await removeAccount(event)
    expect(event.context.userId).toBeUndefined()
    await expect(requireUser(request("member"))).rejects.toMatchObject({statusCode: 401})
    expect(await db.select().from(tables.oauthAccounts)).toEqual([])
    expect(await db.select().from(tables.importJobs)).toEqual([])
    expect(await db.select().from(tables.importItems)).toEqual([])
    expect(await db.select().from(tables.albums)).toMatchObject([{createdById: "owner"}])
    expect(await db.select().from(tables.videos)).toMatchObject([{uploadedById: "owner"}])
    expect(performed).toEqual([])
})

test("deletes only the owner's family and its media, keeping everyone's accounts", async () => {
    const event = request("owner", "Family Archive")
    await removeFamily(event)
    expect(event.context.userId).toBeUndefined()
    expect(performed).toEqual(["cancel", "abort", "delete blob", "delete blob", "delete blob"])
    expect(cancelSignals).toHaveLength(2)
    expect(cancelSignals[0]).toBeInstanceOf(AbortSignal)
    expect(cancelSignals[1]).toBe(cancelSignals[0])
    expect([...media]).toEqual([otherObjectKey])
    expect(await db.select().from(tables.familyInvites)).toEqual([])
    expect(await db.select().from(tables.importJobs)).toEqual([])
    expect(await db.select().from(tables.importItems)).toEqual([])
    expect(await db.select().from(tables.albums)).toEqual([])
    expect(await db.select().from(tables.videos)).toEqual([])
    const users = await db.select().from(tables.users).orderBy(tables.users.id)
    expect(users.map(({id, role}) => ({id, role}))).toEqual([{id: "member", role: "owner"}, {id: "outsider", role: "owner"}, {id: "owner", role: "owner"}])
    expect(new Set(users.map((user) => user.familyId)).size).toBe(3)
    expect(users.some((user) => user.familyId === "shared")).toBe(false)
    expect(await db.select().from(tables.oauthAccounts)).toHaveLength(1)
    expect(await db.select().from(tables.families).where(eq(tables.families.id, "shared"))).toEqual([])
    expect((await requireUser(request("outsider"))).family.id).toBe("private")

    const lastUser = request("owner", "DELETE", true)
    await removeAccount(lastUser)
    expect(lastUser.context.userId).toBeUndefined()
    expect(await db.select().from(tables.users)).toHaveLength(2)
    expect(await db.select().from(tables.families)).toHaveLength(2)
})

test("does not remove the family or its blobs when billing cancellation is unavailable or times out", async () => {
    billingUnavailable = true
    const event = request("owner", "Family Archive")
    await expect(removeFamily(event)).rejects.toMatchObject({statusCode: 502})
    expect(event.context.userId).toBe("owner")
    expect(await db.select().from(tables.families)).toHaveLength(2)
    expect(media.size).toBe(4)
    expect(performed).toEqual([])

    billingUnavailable = false
    billingTimedOut = true
    await expect(removeFamily(event)).rejects.toMatchObject({statusCode: 502})
    expect(event.context.userId).toBe("owner")
    expect(await db.select().from(tables.families)).toHaveLength(2)
    expect(media.size).toBe(4)
    expect(performed).toEqual([])
    // Nothing was removed, so the family is usable again.
    expect((await familyRow("shared"))?.deletingAt).toBeNull()
    await ensureFamilyWritable("shared")
})

test("a regenerated cover survives when family deletion fails during billing preflight", async () => {
    await db.update(tables.videos).set({status: "ready"}).where(eq(tables.videos.id, "video"))
    duringCancel = async () => {
        await generateAlbumCover("album", (await familyRow("shared"))!, "owner")
        throw new Error("Creem cancellation failed")
    }
    await expect(removeFamily(request("owner", "Family Archive"))).rejects.toMatchObject({statusCode: 502})
    expect((await familyRow("shared"))?.deletingAt).toBeNull()
    expect(await db.select().from(tables.albums)).toMatchObject([{coverKey, coverStatus: "ready"}])
    expect(media.has(coverKey)).toBe(true)
    expect(await db.select().from(tables.aiJobs)).toMatchObject([{status: "done"}])
})

test("deleting a sole account keeps media they contributed to a former family", async () => {
    await db.insert(tables.families).values({id: "new-home", name: "New home"})
    await db.update(tables.users).set({familyId: "new-home", role: "owner"}).where(eq(tables.users.id, "member"))
    await removeAccount(request("member", "DELETE", true))
    expect(await db.select().from(tables.albums)).toMatchObject([{familyId: "shared", createdById: "owner"}])
    expect(await db.select().from(tables.videos)).toMatchObject([{familyId: "shared", uploadedById: "owner"}])
    expect(await db.select().from(tables.families).where(eq(tables.families.id, "new-home"))).toEqual([])
    expect(media.has(objectKey)).toBe(true)
})

test("a claimed family refuses media writes and removes what the writer stored", async () => {
    await ensureFamilyWritable("shared")
    await db.update(tables.families).set({deletingAt: new Date()}).where(eq(tables.families.id, "shared"))
    let cleaned = false
    await expect(ensureFamilyWritable("shared", async () => { cleaned = true })).rejects.toMatchObject({statusCode: 409})
    expect(cleaned).toBe(true)
    await expect(ensureFamilyWritable("missing")).rejects.toMatchObject({statusCode: 409})
})

test("nobody can join a family once its deletion has claimed it", async () => {
    await db.update(tables.familyInvites).set({expiresAt: new Date(Date.now() + 60_000)})
    // The member leaves, so the owner's account deletion deletes the family; a new invitee signs in meanwhile.
    await db.update(tables.users).set({familyId: "private", role: "member"}).where(eq(tables.users.id, "member"))
    duringCancel = () => resolveProviderUser(inviteProfile, "token")
    await removeAccount(request("owner", "DELETE", true))
    expect(performed).toEqual(["cancel", "abort", "delete blob", "delete blob", "delete blob"])
    expect(await familyRow("shared")).toBeUndefined()
    const [joined] = await db.select().from(tables.users).where(eq(tables.users.name, "Jamie"))
    expect(joined).toMatchObject({role: "owner"})
    expect(joined?.familyId).not.toBe("shared")
    expect(await familyRow(joined!.familyId)).toBeDefined()

    // An active family still accepts invitees.
    await db.insert(tables.familyInvites).values({id: "invite-2", familyId: "private", token: "token-2", invitedById: "outsider", expiresAt: new Date(Date.now() + 60_000)})
    const invited = await resolveProviderUser({...inviteProfile, providerAccountId: "provider-2"}, "token-2")
    expect(invited).toMatchObject({familyId: "private", role: "member"})
})

test("two family deletion attempts cannot overlap billing preflight", async () => {
    duringCancel = async () => {
        duringCancel = null
        await expect(removeFamily(request("owner", "Family Archive"))).rejects.toMatchObject({statusCode: 409})
        expect(media.has(objectKey)).toBe(true)
    }
    await removeFamily(request("owner", "Family Archive"))
    expect(cancelSignals).toHaveLength(2)
    expect(await familyRow("shared")).toBeUndefined()
})

test("OAuth sign-in creates an empty family if the invited family disappeared after lookup", async () => {
    await db.update(tables.familyInvites).set({expiresAt: new Date(Date.now() + 60_000)})
    beforeQuery = (sql) => {
        if (!sql.trimStart().startsWith('insert into "users"')) return
        beforeQuery = undefined
        sqlite.run("DELETE FROM families WHERE id = 'shared'")
    }
    try {
        const joined = await resolveProviderUser(inviteProfile, "token")
        expect(joined).toMatchObject({role: "owner"})
        expect(joined.familyId).not.toBe("shared")
    } finally {
        beforeQuery = undefined
    }
})

test("deleting the last account fails before cancelling billing or removing media when someone else is a member", async () => {
    const [owner] = await db.select().from(tables.users).where(eq(tables.users.id, "owner"))
    await expect(deleteFamily((await familyRow("shared"))!, {lastUser: owner!})).rejects.toMatchObject({statusCode: 409})
    expect(performed).toEqual([])
    expect(media.size).toBe(4)
    expect((await familyRow("shared"))?.deletingAt).toBeNull()
})

test("deleting a family with kept accounts moves nobody when its membership changed meanwhile", async () => {
    // Joining is gated, so add the unexpected member directly, after the members were snapshotted.
    const batch = db.batch.bind(db)
    db.batch = (async (queries: Parameters<typeof batch>[0]) => {
        db.batch = batch
        await db.insert(tables.users).values({id: "late", name: "Late", role: "member", familyId: "shared"})
        return batch(queries)
    }) as typeof db.batch
    try {
        await expect(removeFamily(request("owner", "Family Archive"))).rejects.toMatchObject({statusCode: 409})
    } finally {
        db.batch = batch
    }
    const users = await db.select().from(tables.users).orderBy(tables.users.id)
    expect(users.map(({id, familyId, role}) => ({id, familyId, role}))).toEqual([
        {id: "late", familyId: "shared", role: "member"},
        {id: "member", familyId: "shared", role: "member"},
        {id: "outsider", familyId: "private", role: "owner"},
        {id: "owner", familyId: "shared", role: "owner"}
    ])
    expect((await db.select().from(tables.families)).map((family) => family.id).sort()).toEqual(["private", "shared"])
})

test("a member's account deletion is refused when the other members left in the meantime", async () => {
    const batch = db.batch.bind(db)
    db.batch = (async (queries: Parameters<typeof batch>[0]) => {
        db.batch = batch
        await db.update(tables.users).set({familyId: "private", role: "member"}).where(eq(tables.users.id, "owner"))
        return batch(queries)
    }) as typeof db.batch
    try {
        await expect(removeAccount(request("member", "DELETE"))).rejects.toMatchObject({statusCode: 409})
    } finally {
        db.batch = batch
    }
    expect(await db.select().from(tables.users).where(eq(tables.users.id, "member"))).toHaveLength(1)
    expect(await db.select().from(tables.albums)).toMatchObject([{createdById: "member"}])
    expect(await db.select().from(tables.videos)).toMatchObject([{uploadedById: "member"}])

    // Retrying the stale confirmation still must not delete the library.
    await expect(removeAccount(request("member", "DELETE"))).rejects.toMatchObject({statusCode: 409})
    expect(await familyRow("shared")).toBeDefined()
    expect(media.has(objectKey)).toBe(true)

    // After refreshing, the member can explicitly confirm deleting the family.
    await removeAccount(request("member", "DELETE", true))
    expect(await familyRow("shared")).toBeUndefined()
    expect(media.has(objectKey)).toBe(false)
})

test("account deletion requires an explicit scope and rejects a stale sole-member confirmation", async () => {
    await expect(removeAccount(request("member", "DELETE", null))).rejects.toMatchObject({statusCode: 400})
    await expect(removeAccount(request("member", "DELETE", true))).rejects.toMatchObject({statusCode: 409})
    expect(await db.select().from(tables.users)).toHaveLength(3)
    expect(performed).toEqual([])
})

/** The member left "shared" for a family of their own, leaving their album and video behind. */
async function moveMemberToOwnFamily() {
    await db.insert(tables.families).values({id: "new-home", name: "New home"})
    await db.update(tables.users).set({familyId: "new-home", role: "owner"}).where(eq(tables.users.id, "member"))
}

const adminRequest = (routeId: string) => ({context: {routeId}} as unknown as H3Event)

test("admin deletion of a sole member keeps media they contributed to a former family", async () => {
    await moveMemberToOwnFamily()
    await adminDeleteUser(adminRequest("member"))
    expect(await db.select().from(tables.users).where(eq(tables.users.id, "member"))).toEqual([])
    expect(await familyRow("new-home")).toBeUndefined()
    expect(await db.select().from(tables.albums)).toMatchObject([{familyId: "shared", createdById: "owner"}])
    expect(await db.select().from(tables.videos)).toMatchObject([{familyId: "shared", uploadedById: "owner"}])
    expect(media.size).toBe(4)
})

test("admin deletion of a sole member refuses to delete a family someone joined meanwhile", async () => {
    await moveMemberToOwnFamily()
    beforeQuery = (sql) => {
        if (!sql.trimStart().startsWith('update "families"')) return
        beforeQuery = undefined
        sqlite.run("INSERT INTO users (id, name, role, family_id) VALUES ('late', 'Late', 'member', 'new-home')")
    }
    try {
        await expect(adminDeleteUser(adminRequest("member"))).rejects.toMatchObject({statusCode: 409})
    } finally {
        beforeQuery = undefined
    }
    expect((await familyRow("new-home"))?.deletingAt).toBeNull()
    const users = await db.select().from(tables.users).where(eq(tables.users.familyId, "new-home")).orderBy(tables.users.id)
    expect(users.map((user) => user.id)).toEqual(["late", "member"])
})

test("admin family deletion keeps media its members contributed to other families", async () => {
    await moveMemberToOwnFamily()
    await db.insert(tables.users).values({id: "partner", name: "Sam", role: "member", familyId: "new-home"})
    await db.insert(tables.albums).values([
        {id: "home-album", familyId: "new-home", name: "Home", createdById: "partner"},
        {id: "private-album", familyId: "private", name: "Private", createdById: "partner"},
    ])
    await adminDeleteFamily(adminRequest("new-home"))
    expect(await familyRow("new-home")).toBeUndefined()
    expect(await db.select().from(tables.users).where(eq(tables.users.familyId, "new-home"))).toEqual([])
    const albums = await db.select().from(tables.albums).orderBy(tables.albums.id)
    expect(albums.map(({id, familyId, createdById}) => ({id, familyId, createdById}))).toEqual([
        {id: "album", familyId: "shared", createdById: "owner"},
        {id: "private-album", familyId: "private", createdById: "outsider"},
    ])
    expect(await db.select().from(tables.videos)).toMatchObject([{familyId: "shared", uploadedById: "owner"}])
    expect(media.size).toBe(4)
})

/** The outsider, sole member of the paid "private" family, accepts the invite to "shared". */
async function acceptAsOutsider() {
    await db.update(tables.familyInvites).set({expiresAt: new Date(Date.now() + 60_000)})
    await db.update(tables.families).set({billingSubscriptionId: "sub_private"}).where(eq(tables.families.id, "private"))
    return acceptInvite({context: {userId: "outsider", token: "token"}} as unknown as H3Event)
}

test("accepting an invite deletes the empty former family through the deletion protocol", async () => {
    await expect(acceptAsOutsider()).resolves.toEqual({joined: true, familyId: "shared"})
    // Billing is cancelled first, then the empty family's leftover blobs go with it.
    expect(performed).toEqual(["cancel", "delete blob"])
    expect(media.has(otherObjectKey)).toBe(false)
    expect(await familyRow("private")).toBeUndefined()
    expect(await db.select().from(tables.users).where(eq(tables.users.id, "outsider"))).toMatchObject([{familyId: "shared", role: "member"}])
})

test("accepting an invite keeps the empty former family when billing cancellation fails", async () => {
    billingUnavailable = true
    await expect(acceptAsOutsider()).resolves.toEqual({joined: true, familyId: "shared"})
    expect(await familyRow("private")).toMatchObject({deletingAt: null, billingSubscriptionId: "sub_private"})
    expect(await db.select().from(tables.users).where(eq(tables.users.id, "outsider"))).toMatchObject([{familyId: "shared"}])
})

test("accepting an invite leaves the former family to a deletion that claimed it first", async () => {
    // A concurrent deletion enters billing preflight for the former family right after the user moved out.
    beforeQuery = (sql) => {
        if (!sql.trimStart().startsWith('update "family_invites"') || !sql.includes('"accepted_at"')) return
        beforeQuery = undefined
        sqlite.run("UPDATE families SET deleting_at = ? WHERE id = 'private'", [-Date.now()])
    }
    try {
        await expect(acceptAsOutsider()).resolves.toEqual({joined: true, familyId: "shared"})
    } finally {
        beforeQuery = undefined
    }
    expect(performed).toEqual([])
    expect(media.has(otherObjectKey)).toBe(true)
    expect(await familyRow("private")).toMatchObject({billingSubscriptionId: "sub_private"})
})

test("accepting an invite reports a changed membership", async () => {
    await db.update(tables.familyInvites).set({expiresAt: new Date(Date.now() + 60_000)})
    await db.update(tables.families).set({deletingAt: new Date()}).where(eq(tables.families.id, "shared"))
    await expect(acceptInvite({context: {userId: "outsider", token: "token"}} as unknown as H3Event))
        .rejects.toMatchObject({statusCode: 409, statusMessage: expect.stringContaining("membership changed")})
    expect(await familyRow("private")).toBeDefined()
})

const uploadRequest = (body: Record<string, unknown>) => initUpload({context: {userId: "member", body: {
    filename: "clip.mp4", mimeType: "video/mp4", sizeBytes: 1, title: "Clip", newAlbum: {name: "New album"}, ...body
}}} as unknown as H3Event)

test("a failed upload init removes the rows it inserted and aborts the upload", async () => {
    // The video insert fails after the new album was inserted.
    beforeQuery = (sql) => {
        if (!sql.trimStart().startsWith('insert into "videos"')) return
        beforeQuery = undefined
        throw new Error("D1 unavailable")
    }
    try {
        await expect(uploadRequest({})).rejects.toThrow()
    } finally {
        beforeQuery = undefined
    }
    expect(performed).toEqual(["abort upload"])
    expect((await db.select().from(tables.albums)).map((album) => album.id)).toEqual(["album"])

    // The write check itself fails after both rows were inserted; an existing album is kept.
    performed.length = 0
    beforeQuery = (sql) => {
        if (!sql.includes('"deleting_at" is null')) return
        beforeQuery = undefined
        throw new Error("D1 unavailable")
    }
    try {
        await expect(uploadRequest({newAlbum: undefined, albumId: "album"})).rejects.toThrow()
    } finally {
        beforeQuery = undefined
    }
    expect(performed).toEqual(["abort upload"])
    expect((await db.select().from(tables.videos)).map((video) => video.id)).toEqual(["video"])
    expect((await db.select().from(tables.albums)).map((album) => album.id)).toEqual(["album"])
})

test("a poster uploaded during a failed billing preflight stays the video's thumbnail", async () => {
    const posterKey = prefix + "videos/video/poster.jpg"
    const form = new FormData()
    form.set("file", new Blob([new Uint8Array([1])], {type: "image/jpeg"}))
    duringCancel = async () => {
        await uploadPoster({context: {userId: "member", query: {videoId: "video"}, form}} as unknown as H3Event)
        throw new Error("Creem cancellation failed")
    }
    await expect(removeFamily(request("owner", "Family Archive"))).rejects.toMatchObject({statusCode: 502})
    expect((await familyRow("shared"))?.deletingAt).toBeNull()
    expect(await db.select().from(tables.videos)).toMatchObject([{thumbnailKey: posterKey}])
    expect(media.has(posterKey)).toBe(true)
})
