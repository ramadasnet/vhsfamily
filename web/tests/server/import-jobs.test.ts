import {Database} from "bun:sqlite"
import {afterAll, beforeAll, expect, spyOn, test} from "bun:test"
import {eq} from "drizzle-orm"
import {drizzle} from "drizzle-orm/bun-sqlite"
import {migrate} from "drizzle-orm/bun-sqlite/migrator"
import * as tables from "../../server/db/schema"
import {ensureFamilyWritable} from "../../server/utils/deletion"
import type {ImportableItem} from "../../server/utils/imports/types"
import {limitStream} from "../../server/utils/streams"
import {canAddVideo, getPlanLimits as planLimits, PREMIUM_PROMO_ENDS_AT} from "../../shared/utils/plans"
import {formatBytes, titleFromFilename} from "../../shared/utils/format"
import type {Plan} from "../../shared/types"

// A real SQLite database with the app's migrations, and stubs for Nitro's auto-imported helpers.
const sqlite = new Database(":memory:")
sqlite.exec("PRAGMA foreign_keys = ON")
const db = drizzle(sqlite, {schema: tables, casing: "snake_case"})
migrate(db, {migrationsFolder: "server/db/migrations/sqlite"})

const fetched: string[] = []
const deletedSessions: string[] = []
const deletedBlobs: string[] = []
const stored: Record<string, number> = {}
let failNext: Error | null = null
/** Runs while an item is copied, e.g. to start a family deletion mid-import. */
let duringFetch: (() => Promise<unknown>) | null = null
/** Overrides the plan's file size limit (bytes), to exercise it with small test files. */
let maxVideoBytes: number | null = null
/** Plan limits once the launch promo (Premium for everyone) is over, so Free limits apply. */
const getPlanLimits = (plan: Plan) => ({...planLimits(plan, PREMIUM_PROMO_ENDS_AT), ...(maxVideoBytes === null ? {} : {maxVideoBytes})})
const provider = {
    id: "google_photos",
    listSelectedItems: async () => [video, photo],
    deleteSession: async (_user: string, sessionId: string) => void deletedSessions.push(sessionId),
    fetchThumbnail: async () => new Blob([new Uint8Array(3)], {type: "image/jpeg"}),
    fetchMedia: async (_user: string, item: ImportableItem) => {
        fetched.push(item.mediaUrl!)
        await duringFetch?.()
        if (failNext) {
            const error = failNext
            failNext = null
            throw error
        }
        // No Content-Length, like a chunked response.
        return {stream: new Blob([new Uint8Array(item.mediaType === "video" ? 10 : 4)]).stream(), mimeType: item.mimeType, sizeBytes: null}
    }
}
const covers: string[] = []
const normalizeMime = (mime: string) => (mime.split(";")[0] ?? "").trim().toLowerCase()
const stubbedGlobals: Record<string, unknown> = {
    db,
    tables,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    createError: (input: {statusCode: number; statusMessage: string}) => Object.assign(new Error(input.statusMessage), input),
    getImportProvider: () => provider,
    publicRuntimeConfig: () => ({geocoding: {locationiq: {key: ""}, geoapify: {key: ""}}}),
    optionalWorkerBinding: () => undefined,
    canAddVideo,
    getPlanLimits,
    formatBytes,
    titleFromFilename,
    normalizeMime,
    isAllowedPhotoType: (mime: string) => normalizeMime(mime).startsWith("image/") && !normalizeMime(mime).startsWith("image/svg"),
    isAllowedVideoType: (mime: string) => normalizeMime(mime).startsWith("video/"),
    extensionForMime: (mime: string) => (mime === "image/jpeg" ? "jpg" : "mp4"),
    limitStream,
    mediaKeys: {
        videoSource: (f: string, id: string, ext: string) => `families/${f}/videos/${id}/source.${ext}`,
        videoPoster: (f: string, id: string) => `families/${f}/videos/${id}/poster.jpg`,
        photoSource: (f: string, id: string, ext: string) => `families/${f}/photos/${id}/source.${ext}`,
        photoThumbnail: (f: string, id: string) => `families/${f}/photos/${id}/thumbnail.jpg`
    },
    putStreamMultipart: async (key: string, stream: ReadableStream<Uint8Array>) => (stored[key] = (await new Response(stream).arrayBuffer()).byteLength),
    readStoredMediaMetadata: async (_key: string, _size: number, mimeType: string) =>
        mimeType === "video/mp4" ? {latitude: 0, longitude: -43.2, recordedAt: new Date(0)} : {},
    blob: {put: async (key: string) => void (stored[key] = 3)},
    ensureFamilyWritable,
    deleteBlobs: async (keys: Array<string | null>) => void deletedBlobs.push(...keys.filter((k): k is string => !!k)),
    touchAlbum: async () => {},
    generateAlbumCover: async (albumId: string) => void covers.push(albumId)
}
const globals = globalThis as Record<string, unknown>
const previousGlobals = new Map<string, {existed: boolean; value: unknown}>()

async function seedFamily(id: string) {
    await db.insert(tables.families).values({id, name: "Family"})
    await db.insert(tables.users).values({id: `${id}-user`, name: "User", familyId: id})
    await db.insert(tables.albums).values({id: `${id}-album`, familyId: id, name: "Summer", createdById: `${id}-user`})
}

beforeAll(async () => {
    for (const [key, value] of Object.entries(stubbedGlobals)) {
        previousGlobals.set(key, {existed: Object.hasOwn(globals, key), value: globals[key]})
        globals[key] = value
    }
    // Each test imports its own items (most into their own family), so tests don't depend on each other's data.
    for (const id of ["fam", "fam-lease", "fam-limit", "fam-size", "fam-final"]) await seedFamily(id)
})
afterAll(() => {
    for (const [key, prev] of previousGlobals) {
        if (prev.existed) globals[key] = prev.value
        else delete globals[key]
    }
    sqlite.close()
})

const {createImportJob, listImportJobs, processImportItem, processImportItems, resumeImports} = await import("../../server/utils/imports/jobs")

const base = {createdAt: new Date("2024-07-14T18:22:31Z"), durationMs: null, width: 1920, height: 1080, thumbnailUrl: "https://lh3.example/abc=w1280-h720-no"}
const video: ImportableItem = {...base, id: "video-1", mediaType: "video", filename: "PXL_1.mp4", mimeType: "video/mp4", mediaUrl: "https://lh3.example/v=dv"}
const photo: ImportableItem = {...base, id: "photo-1", mediaType: "photo", filename: "PXL_2.jpg", mimeType: "image/jpeg", mediaUrl: "https://lh3.example/p=d"}

function startJob(familyId: string, sessionId: string, items: ImportableItem[]) {
    return createImportJob({familyId, userId: `${familyId}-user`, providerId: "google_photos", sessionId, albumId: `${familyId}-album`, items})
}
const jobItems = (jobId: string) => db.select().from(tables.importItems).where(eq(tables.importItems.jobId, jobId))
const jobRow = async (jobId: string) => (await db.select().from(tables.importJobs).where(eq(tables.importJobs.id, jobId)))[0]!
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)

test("an import job copies videos and photos in the background, retrying transient failures", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        failNext = new TypeError("network error")
        const job = await startJob("fam", "session", [video, photo])
        await processImportItems([]) // waits for the in-process run started by the job

        const items = await jobItems(job.id)
        const videoItem = items.find((i) => i.sourceItemId === "video-1")!
        expect(videoItem).toMatchObject({status: "queued", attempts: 1, error: "network error"})
        expect(items.find((i) => i.sourceItemId === "photo-1")).toMatchObject({status: "done"})
        expect(deletedSessions).not.toContain("session")

        // A second attempt (queue retry or resume) finishes the job.
        expect(await processImportItem(videoItem.id)).toBe("done")
        // A duplicate delivery of a finished item does nothing.
        expect(await processImportItem(videoItem.id)).toBe("done")
        expect(fetched).toEqual(["https://lh3.example/v=dv", "https://lh3.example/p=d", "https://lh3.example/v=dv"])

        const media = await db.select().from(tables.videos).where(eq(tables.videos.familyId, "fam"))
        expect(media.map((m) => [m.mediaType, m.status, m.sourceItemId]).sort()).toEqual([
            ["photo", "ready", "photo-1"],
            ["video", "ready", "video-1"]
        ])
        const stillPhoto = media.find((m) => m.mediaType === "photo")!
        expect(stillPhoto.objectKey).toBe(`families/fam/photos/${stillPhoto.id}/source.jpg`)
        expect(stillPhoto.thumbnailKey).toBe(`families/fam/photos/${stillPhoto.id}/thumbnail.jpg`)
        expect(stillPhoto.sizeBytes).toBe(4)
        expect(stillPhoto.latitude).toBeNull()
        expect(media.find((m) => m.mediaType === "video")).toMatchObject({latitude: 0, longitude: -43.2, recordedAt: video.createdAt})

        expect((await jobRow(job.id)).finishedAt).toBeInstanceOf(Date)
        expect(deletedSessions).toContain("session")
        expect(covers).toContain("fam-album")

        // Polling gets counts, and only the items still worth listing (running or failed).
        const [dto] = await listImportJobs("fam", "google_photos", [job.id])
        expect(dto).toMatchObject({total: 2, counts: {done: 2, failed: 0}, items: []})
    } finally {
        log.mockRestore()
    }
})

test("a lost grant fails the item without retrying, and an abandoned item is resumed after its lease", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        failNext = Object.assign(new Error("Google Photos access expired, please reconnect"), {statusCode: 412})
        const job = await startJob("fam-lease", "s2", [{...video, id: "video-2"}])
        await processImportItems([])
        const [failed] = await jobItems(job.id)
        expect(failed).toMatchObject({status: "failed", attempts: 1, error: "Google Photos access expired, please reconnect"})
        // Failed items keep the session so they can be retried.
        expect(deletedSessions).not.toContain("s2")
        const [dto] = await listImportJobs("fam-lease", "google_photos", [job.id])
        expect(dto).toMatchObject({total: 1, counts: {failed: 1}})
        expect(dto!.items.map((i) => i.status)).toEqual(["failed"])

        // Simulate a worker that died mid-item: still "running", lease expired.
        await db
            .update(tables.importItems)
            .set({status: "running", leaseUntil: new Date(Date.now() - 1000)})
            .where(eq(tables.importItems.id, failed!.id))
        expect(await resumeImports(Date.now() + 60_000)).toBe(1)
        const [resumed] = await jobItems(job.id)
        expect(resumed).toMatchObject({status: "done", attempts: 2})
    } finally {
        log.mockRestore()
    }
})

test("an item abandoned on every attempt fails, and its job still finishes", async () => {
    const job = await startJob("fam-lease", "s3", [{...video, id: "video-3"}])
    await processImportItems([])
    const [item] = await jobItems(job.id)
    await db
        .update(tables.importItems)
        .set({status: "running", attempts: 3, leaseUntil: new Date(Date.now() - 1000)})
        .where(eq(tables.importItems.id, item!.id))
    await db.update(tables.importJobs).set({finishedAt: null}).where(eq(tables.importJobs.id, job.id))

    // A redelivered message can't claim it any more...
    expect(await processImportItem(item!.id)).toBe("done")
    const [after] = await jobItems(job.id)
    expect(after).toMatchObject({status: "failed", attempts: 3, error: "The import stopped responding, please retry"})
    // ...and the job is finished rather than stuck.
    expect((await jobRow(job.id)).finishedAt).toBeInstanceOf(Date)
})

test("a job whose finalization was interrupted is finished by a redelivery or by resume", async () => {
    const job = await startJob("fam-final", "s4", [{...photo, id: "photo-4"}])
    await processImportItems([])
    const [item] = await jobItems(job.id)
    expect(item).toMatchObject({status: "done"})

    // As if finishing crashed after the item was marked done.
    await db.update(tables.importJobs).set({finishedAt: null}).where(eq(tables.importJobs.id, job.id))
    expect(await processImportItem(item!.id)).toBe("done")
    expect((await jobRow(job.id)).finishedAt).toBeInstanceOf(Date)

    await db.update(tables.importJobs).set({finishedAt: null, updatedAt: minutesAgo(10)}).where(eq(tables.importJobs.id, job.id))
    await resumeImports(Date.now() + 60_000)
    expect((await jobRow(job.id)).finishedAt).toBeInstanceOf(Date)
})

test("a Free family at its video limit can't import more videos, but photos still import", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        const maxVideos = getPlanLimits("free").maxVideos!
        await db.insert(tables.videos).values(
            Array.from({length: maxVideos}, (_, i) => ({
                id: `limit-${i}`,
                familyId: "fam-limit",
                albumId: "fam-limit-album",
                title: `Video ${i}`,
                objectKey: `k-${i}`,
                status: "ready" as const,
                uploadedById: "fam-limit-user"
            }))
        )
        const job = await startJob("fam-limit", "s5", [{...video, id: "video-5"}, {...photo, id: "photo-5"}])
        await processImportItems([])

        const items = await jobItems(job.id)
        const limited = items.find((i) => i.sourceItemId === "video-5")!
        expect(limited).toMatchObject({status: "failed", attempts: 1})
        expect(limited.error).toContain(`Free families can store up to ${maxVideos} videos`)
        expect(items.find((i) => i.sourceItemId === "photo-5")).toMatchObject({status: "done"})

        const media = await db.select().from(tables.videos).where(eq(tables.videos.familyId, "fam-limit"))
        expect(media.filter((m) => m.mediaType === "video")).toHaveLength(maxVideos)
        expect(media.filter((m) => m.mediaType === "photo")).toHaveLength(1)
    } finally {
        log.mockRestore()
    }
})

test("the file size limit holds without a Content-Length, and a failed copy leaves nothing behind", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    maxVideoBytes = 8
    try {
        const job = await startJob("fam-size", "s6", [{...video, id: "video-6"}])
        await processImportItems([])
        const [item] = await jobItems(job.id)
        expect(item).toMatchObject({status: "failed", attempts: 1})
        expect(item!.error).toContain("Files must be smaller than")
        expect(await db.select().from(tables.videos).where(eq(tables.videos.familyId, "fam-size"))).toEqual([])
        expect(deletedBlobs.some((k) => k.startsWith("families/fam-size/videos/"))).toBe(true)
    } finally {
        maxVideoBytes = null
        log.mockRestore()
    }
})

test("the same item picked in two imports is stored once", async () => {
    const item = {...photo, id: "photo-7"}
    const first = await startJob("fam", "s7", [item])
    const second = await startJob("fam", "s8", [item])
    await processImportItems([])
    const statuses = [...(await jobItems(first.id)), ...(await jobItems(second.id))].map((i) => i.status).sort()
    expect(statuses).toEqual(["done", "skipped"])
    expect(await db.select().from(tables.videos).where(eq(tables.videos.sourceItemId, "photo-7"))).toHaveLength(1)
})

test("limitStream stops oversized and overdue streams", async () => {
    const tooLarge = () => new Error("too large")
    const timedOut = () => new Error("timed out")
    const bytes = (n: number) => new Blob([new Uint8Array(n)]).stream()
    expect((await new Response(limitStream(bytes(8), {maxBytes: 8, tooLarge, timedOut})).arrayBuffer()).byteLength).toBe(8)
    await expect(new Response(limitStream(bytes(9), {maxBytes: 8, tooLarge, timedOut})).arrayBuffer()).rejects.toThrow("too large")

    let cancelled = false
    const stalled = new ReadableStream<Uint8Array>({pull: () => new Promise(() => {}), cancel: () => void (cancelled = true)})
    await expect(new Response(limitStream(stalled, {deadline: Date.now() + 20, tooLarge, timedOut})).arrayBuffer()).rejects.toThrow("timed out")
    expect(cancelled).toBe(true)
})

test("an item another import is still copying is retried later, and an abandoned copy is replaced", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        await db.insert(tables.videos).values({
            id: "copy-8",
            familyId: "fam",
            albumId: "fam-album",
            mediaType: "photo",
            title: "In flight",
            objectKey: "families/fam/photos/copy-8/source.jpg",
            status: "uploading",
            source: "google_photos",
            sourceItemId: "photo-8",
            uploadedById: "fam-user"
        })
        const job = await startJob("fam", "s9", [{...photo, id: "photo-8"}])
        await processImportItems([])
        const [item] = await jobItems(job.id)
        expect(item).toMatchObject({status: "queued", attempts: 1, error: "This item is being imported by another import"})

        // The other copy was abandoned long ago: it is dropped and this import stores the item.
        await db.update(tables.videos).set({updatedAt: minutesAgo(60)}).where(eq(tables.videos.id, "copy-8"))
        expect(await processImportItem(item!.id)).toBe("done")
        const copies = await db.select().from(tables.videos).where(eq(tables.videos.sourceItemId, "photo-8"))
        expect(copies.map((c) => [c.id === "copy-8", c.status])).toEqual([[false, "ready"]])
        expect(deletedBlobs).toContain("families/fam/photos/copy-8/source.jpg")
    } finally {
        log.mockRestore()
    }
})

test("a selected fallback city applies only to imported items without GPS", async () => {
    const familyId = "fallback-city"
    await seedFamily(familyId)
    const job = await createImportJob({
        familyId,
        userId: `${familyId}-user`,
        albumId: `${familyId}-album`,
        providerId: "google_photos",
        sessionId: "fallback-city-picker",
        items: [photo, video],
        fallbackCity: {latitude: -8.05, longitude: -34.9, name: "Recife, Brasil", provider: "geoapify"}
    })
    await processImportItems([])

    const rows = await db.select().from(tables.videos).where(eq(tables.videos.familyId, familyId))
    expect(rows.find(row => row.mediaType === "photo")).toMatchObject({
        latitude: -8.05, longitude: -34.9, locationName: "Recife, Brasil", locationProvider: "geoapify"
    })
    expect(rows.find(row => row.mediaType === "video")).toMatchObject({
        latitude: 0, longitude: -43.2, locationName: null, locationProvider: null
    })
})

test("an item copied while its family deletion starts removes its own objects instead of finishing", async () => {
    const familyId = "fam-deleting"
    await seedFamily(familyId)
    const job = await startJob(familyId, "s-deleting", [{...photo, id: "photo-deleting"}])
    duringFetch = () => db.update(tables.families).set({deletingAt: new Date()}).where(eq(tables.families.id, familyId))
    try {
        await processImportItems([])
    } finally {
        duringFetch = null
    }
    const [item] = await jobItems(job.id)
    expect(item).toMatchObject({status: "failed", error: "This family is being deleted"})
    expect(await db.select().from(tables.videos).where(eq(tables.videos.familyId, familyId))).toEqual([])
    expect(deletedBlobs.filter((key) => key.startsWith(`families/${familyId}/`))).toHaveLength(2)

    // Items of a claimed family don't start copying at all.
    const next = await startJob(familyId, "s-deleting-2", [{...photo, id: "photo-deleting-2"}])
    const copies = fetched.length
    await processImportItems([])
    expect((await jobItems(next.id))[0]).toMatchObject({status: "failed", error: "This family is being deleted"})
    expect(fetched).toHaveLength(copies)
})
