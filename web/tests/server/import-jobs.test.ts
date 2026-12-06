import {Database} from "bun:sqlite"
import {afterAll, beforeAll, expect, spyOn, test} from "bun:test"
import {eq} from "drizzle-orm"
import {drizzle} from "drizzle-orm/bun-sqlite"
import {migrate} from "drizzle-orm/bun-sqlite/migrator"
import * as tables from "../../server/db/schema"
import type {ImportableItem} from "../../server/utils/imports/types"
import {canAddVideo, getPlanLimits} from "../../shared/utils/plans"
import {formatBytes, titleFromFilename} from "../../shared/utils/format"

// A real SQLite database with the app's migrations, and stubs for Nitro's auto-imported helpers.
const sqlite = new Database(":memory:")
sqlite.exec("PRAGMA foreign_keys = ON")
const db = drizzle(sqlite, {schema: tables, casing: "snake_case"})
migrate(db, {migrationsFolder: "server/db/migrations/sqlite"})

const fetched: string[] = []
const deletedSessions: string[] = []
const stored: Record<string, number> = {}
let failNext: Error | null = null
const provider = {
    id: "google_photos",
    listSelectedItems: async () => [video, photo],
    deleteSession: async (_user: string, sessionId: string) => void deletedSessions.push(sessionId),
    fetchThumbnail: async () => new Blob([new Uint8Array(3)], {type: "image/jpeg"}),
    fetchMedia: async (_user: string, item: ImportableItem) => {
        fetched.push(item.mediaUrl!)
        if (failNext) {
            const error = failNext
            failNext = null
            throw error
        }
        return {stream: new Blob([new Uint8Array(item.mediaType === "video" ? 10 : 4)]).stream(), mimeType: item.mimeType, sizeBytes: null}
    }
}
const covers: string[] = []
const stubbedGlobals: Record<string, unknown> = {
    db,
    tables,
    now: () => new Date(),
    newId: () => crypto.randomUUID(),
    createError: (input: {statusCode: number; statusMessage: string}) => Object.assign(new Error(input.statusMessage), input),
    getImportProvider: () => provider,
    optionalWorkerBinding: () => undefined,
    familyUsage: async () => ({videos: 0, albums: 1, storageBytes: 0, aiCreations: 0}),
    canAddVideo,
    getPlanLimits,
    formatBytes,
    titleFromFilename,
    extensionForMime: (mime: string) => (mime === "image/jpeg" ? "jpg" : "mp4"),
    mediaKeys: {
        videoSource: (f: string, id: string, ext: string) => `families/${f}/videos/${id}/source.${ext}`,
        videoPoster: (f: string, id: string) => `families/${f}/videos/${id}/poster.jpg`,
        photoSource: (f: string, id: string, ext: string) => `families/${f}/photos/${id}/source.${ext}`,
        photoThumbnail: (f: string, id: string) => `families/${f}/photos/${id}/thumbnail.jpg`
    },
    putStreamMultipart: async (key: string, stream: ReadableStream<Uint8Array>) => (stored[key] = (await new Response(stream).arrayBuffer()).byteLength),
    blob: {put: async (key: string) => void (stored[key] = 3)},
    touchAlbum: async () => {},
    generateAlbumCover: async (albumId: string) => void covers.push(albumId)
}
const globals = globalThis as Record<string, unknown>
const previousGlobals = new Map<string, {existed: boolean; value: unknown}>()
beforeAll(() => {
    for (const [key, value] of Object.entries(stubbedGlobals)) {
        previousGlobals.set(key, {existed: Object.hasOwn(globals, key), value: globals[key]})
        globals[key] = value
    }
})
afterAll(() => {
    for (const [key, prev] of previousGlobals) {
        if (prev.existed) globals[key] = prev.value
        else delete globals[key]
    }
    sqlite.close()
})

const {createImportJob, processImportItem, processImportItems, resumeImports} = await import("../../server/utils/imports/jobs")

const base = {createdAt: new Date("2024-07-14T18:22:31Z"), durationMs: null, width: 1920, height: 1080, thumbnailUrl: "https://lh3.example/abc=w1280-h720-no"}
const video: ImportableItem = {...base, id: "video-1", mediaType: "video", filename: "PXL_1.mp4", mimeType: "video/mp4", mediaUrl: "https://lh3.example/v=dv"}
const photo: ImportableItem = {...base, id: "photo-1", mediaType: "photo", filename: "PXL_2.jpg", mimeType: "image/jpeg", mediaUrl: "https://lh3.example/p=d"}

async function seed() {
    await db.insert(tables.families).values({id: "fam", name: "Family"})
    await db.insert(tables.users).values({id: "user", name: "User", familyId: "fam"})
    await db.insert(tables.albums).values({id: "album", familyId: "fam", name: "Summer", createdById: "user"})
}

test("an import job copies videos and photos in the background, retrying transient failures", async () => {
    await seed()
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        failNext = new TypeError("network error")
        const job = await createImportJob({familyId: "fam", userId: "user", providerId: "google_photos", sessionId: "session", albumId: "album", items: [video, photo]})
        await processImportItems([]) // waits for the in-process run started by the job

        const items = await db.select().from(tables.importItems).where(eq(tables.importItems.jobId, job.id))
        const videoItem = items.find((i) => i.sourceItemId === "video-1")!
        expect(videoItem).toMatchObject({status: "queued", attempts: 1, error: "network error"})
        expect(items.find((i) => i.sourceItemId === "photo-1")).toMatchObject({status: "done"})
        expect(deletedSessions).toEqual([])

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

        const [finished] = await db.select().from(tables.importJobs).where(eq(tables.importJobs.id, job.id))
        expect(finished!.finishedAt).toBeInstanceOf(Date)
        expect(deletedSessions).toEqual(["session"])
        expect(covers).toEqual(["album"])
    } finally {
        log.mockRestore()
    }
})

test("a lost grant fails the item without retrying, and an abandoned item is resumed after its lease", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {})
    try {
        failNext = Object.assign(new Error("Google Photos access expired, please reconnect"), {statusCode: 412})
        const other = {...video, id: "video-2"}
        const job = await createImportJob({familyId: "fam", userId: "user", providerId: "google_photos", sessionId: "s2", albumId: "album", items: [other]})
        await processImportItems([])
        const [failed] = await db.select().from(tables.importItems).where(eq(tables.importItems.jobId, job.id))
        expect(failed).toMatchObject({status: "failed", attempts: 1, error: "Google Photos access expired, please reconnect"})
        // Failed items keep the session so they can be retried.
        expect(deletedSessions).toEqual(["session"])

        // Simulate a worker that died mid-item: still "running", lease expired.
        await db
            .update(tables.importItems)
            .set({status: "running", leaseUntil: new Date(Date.now() - 1000)})
            .where(eq(tables.importItems.id, failed!.id))
        expect(await resumeImports(Date.now() + 60_000)).toBe(1)
        const [resumed] = await db.select().from(tables.importItems).where(eq(tables.importItems.id, failed!.id))
        expect(resumed).toMatchObject({status: "done", attempts: 2})
    } finally {
        log.mockRestore()
    }
})
