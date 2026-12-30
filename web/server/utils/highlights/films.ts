import {and, desc, eq, exists, inArray, isNotNull, isNull, lt, ne, notExists, notInArray, or, sql, type SQL} from "drizzle-orm"
import {z} from "zod"
import {albums, families, highlightConsents, highlightJobs as jobs, highlightUsage as usage, users, videos, type Family, type HighlightJob, type User} from "../../db/schema"
import type {AlbumHighlightsResponse, HighlightDTO} from "~~/shared/types"
import {ACTIVE_HIGHLIGHTS as ACTIVE, bookRun, containerCost, editsLeft, filmsLeft, highlightRunId, refusedBecause, settleRun} from "./budget"
import type {CutList} from "./engine"
import {deleteHighlightFiles, stopHighlight} from "./files"
import {highlightMusicKey} from "./music"
import {highlightSettings, type HighlightSettings} from "./settings"
import {HIGHLIGHT_STALL_MS, wakeHighlight} from "./steps"

/** What the API and the sweep do with cloud films. The making itself is in steps.ts. */

const DAY_MS = 86_400_000
const DISCARD_BATCH = 500
/** Length of a fade for each mood, in frames at 30 per second. As in `MOODS` in highlights/engine/select.py. */
const FADE_FRAMES = {warm: 21, upbeat: 12, nostalgic: 21, calm: 30}
const mood = z.enum(["warm", "upbeat", "nostalgic", "calm"])
const music = z.object({kind: z.enum(["track", "upload"]), id: z.string().min(1).max(64)}).nullable()
/** One line, without the control characters a renderer or an app could trip over. */
const line = (max: number) => z.string().transform((text) => text.replace(/\p{Cc}+/gu, " ").trim()).pipe(z.string().max(max))

export const highlightRequest = z.object({
    /** Made up by the client for this film, so repeating the request doesn't make a second one. */
    requestKey: z.string().min(8).max(64),
    mood,
    seconds: z.union([z.literal(30), z.literal(60), z.literal(90)]).default(60),
    /** Follows most of the album's items when left out. */
    portrait: z.boolean().optional(),
    title: line(60).optional(),
    music: music.default(null)
})

export const highlightEdit = z.object({
    title: line(60).optional(),
    subtitle: line(80).optional(),
    mood: mood.optional(),
    music: music.optional(),
    /** The scenes to keep, in their new order. */
    scenes: z.array(z.object({id: z.string().max(16), caption: line(90).optional()})).min(1).max(100).optional()
}).refine((edit) => Object.values(edit).some((value) => value !== undefined), {message: "At least one edit field is required"})

export const highlightAgreement = z.object({version: z.string().max(40), ai: z.boolean()})

const refuse = (statusCode: number, code: string, statusMessage: string) => createError({statusCode, statusMessage, data: {code}})

const refusals = {
    limit: () => refuse(429, "highlight_limit", "You have used this month's cloud highlights for this album"),
    budget: () => refuse(503, "highlight_budget", "Cloud highlights have reached this month's limit. You can still make this film on your phone."),
    busy: () => refuse(503, "highlight_busy", "Too many films are being made right now. Try again in a few minutes.")
}

/** The settings, when this server can make films and the feature is switched on. */
const cloudSettings = () => {
    const cfg = optionalWorkerBinding("HIGHLIGHTS") && optionalWorkerBinding("HIGHLIGHT_STEPS") ? highlightSettings() : null
    return cfg?.enabled ? cfg : null
}

/** Everything a new film or re-edit needs from the server, the family and its plan. */
function requireCloud(family: Family): HighlightSettings {
    const cfg = cloudSettings()
    if (!cfg) throw refuse(404, "highlights_off", "Cloud highlights aren't available")
    if (family.deletingAt) throw createError({statusCode: 409, statusMessage: "This family is being deleted"})
    if (effectivePlan(family.plan) !== "premium") throw refuse(402, "premium_required", "Cloud highlights are part of Premium")
    return cfg
}

async function requireMusic(choice: z.infer<typeof music>, familyId: string) {
    if (choice && !await highlightMusicKey(choice, familyId)) throw refuse(422, "music_unavailable", "This music isn't available")
}

const consentOf = async (userId: string) => (await db.select().from(highlightConsents).where(eq(highlightConsents.userId, userId)).limit(1))[0]

/** Films an account may see: its own, in the family it belongs to now. */
const owned = (user: Pick<User, "id">, family: Pick<Family, "id">) => and(eq(jobs.requestedById, user.id), eq(jobs.familyId, family.id))

/** An unsaved film belongs to the member who started it; for anyone else it doesn't exist. */
export async function requireHighlight(user: Pick<User, "id">, family: Pick<Family, "id">, id: string): Promise<HighlightJob> {
    const [job] = await db.select().from(jobs).where(and(eq(jobs.id, id), owned(user, family))).limit(1)
    if (!job?.albumId) throw createError({statusCode: 404, statusMessage: "Film not found"})
    return job
}

const draftMediaUrl = (jobId: string, kind: "film" | "poster", key: string | null) => {
    if (!key) return null
    const version = /\/run-(\d+)\//.exec(key)?.[1]
    return `/api/highlights/${jobId}/media/${kind}${version ? `?v=${version}` : ""}`
}

export async function toHighlightDTOs(rows: HighlightJob[]): Promise<HighlightDTO[]> {
    const left = await editsLeft(rows.map((job) => job.id), highlightSettings())
    return rows.map((job) => ({
        id: job.id,
        albumId: job.albumId!,
        state: job.state,
        progress: job.progress,
        mood: (job.cut?.mood as HighlightDTO["mood"]) ?? job.mood,
        seconds: job.seconds,
        portrait: job.portrait,
        music: job.cut ? job.cut.choice : job.music,
        title: job.cut?.title ?? job.title,
        subtitle: job.cut?.subtitle ?? null,
        scenes: (job.cut?.scenes ?? []).map((scene) => ({id: scene.id, mediaId: scene.mediaId, mediaType: scene.kind, startSec: scene.start, seconds: scene.frames / 30, caption: scene.caption})),
        filmUrl: draftMediaUrl(job.id, "film", job.filmKey),
        posterUrl: draftMediaUrl(job.id, "poster", job.posterKey),
        filmBytes: job.filmBytes,
        filmSeconds: job.filmSeconds,
        skipped: job.skipped,
        error: job.error,
        editsLeft: job.state === "ready" ? left(job.id) : 0,
        expiresAt: job.state === "ready" ? job.expiresAt!.getTime() : null,
        savedVideoId: job.savedVideoId,
        createdAt: job.createdAt.getTime(),
        updatedAt: job.updatedAt.getTime()
    }))
}

export const highlightDTO = async (job: HighlightJob) => (await toHighlightDTOs([job]))[0]!

export async function listHighlights(user: User, family: Family, albumId: string): Promise<AlbumHighlightsResponse> {
    await requireAlbumRow(family.id, albumId)
    const cfg = cloudSettings()
    const premium = effectivePlan(family.plan) === "premium"
    const [films, consent] = await Promise.all([
        db.select().from(jobs).where(and(owned(user, family), eq(jobs.albumId, albumId))).orderBy(desc(jobs.createdAt)).limit(20),
        consentOf(user.id)
    ])
    const given = !!cfg && consent?.version === cfg.consent.version
    return {
        cloud: {
            available: !!cfg && premium,
            needsPremium: !!cfg && !premium,
            filmsLeft: cfg && premium ? await filmsLeft({albumId, userId: user.id}, cfg) : 0,
            consent: {version: cfg?.consent.version ?? "", given, ai: given && consent!.ai}
        },
        films: await toHighlightDTOs(films)
    }
}

/** Records that this member agreed to the current wording. Anything else they agreed to before is replaced. */
export async function agreeToHighlights(user: User, family: Family, agreement: z.infer<typeof highlightAgreement>) {
    if (requireCloud(family).consent.version !== agreement.version) throw refuse(409, "consent_outdated", "This text has changed. Read it again before you agree.")
    const values = {...agreement, createdAt: now()}
    await db.insert(highlightConsents).values({userId: user.id, ...values}).onConflictDoUpdate({target: highlightConsents.userId, set: values})
}

/** Withdraws the consent and stops films that are being made on it. Finished ones stay until they are deleted or expire. */
export async function withdrawFromHighlights(user: User) {
    await db.delete(highlightConsents).where(eq(highlightConsents.userId, user.id))
    const running = await db.select().from(jobs).where(and(eq(jobs.requestedById, user.id), inArray(jobs.state, [...ACTIVE])))
    for (const job of running) {
        await cancelHighlight(job).catch((error: {data?: {code?: string}}) => {
            if (error?.data?.code !== "highlight_not_running") throw error
        })
    }
}

export async function startHighlight(user: User, family: Family, albumId: string, request: z.infer<typeof highlightRequest>, locale: string | null): Promise<HighlightJob> {
    const cfg = requireCloud(family)
    await requireAlbumRow(family.id, albumId)
    const repeated = async () => (await db.select().from(jobs).where(and(owned(user, family), eq(jobs.requestKey, request.requestKey), eq(jobs.albumId, albumId))).limit(1))[0]
    const before = await repeated()
    if (before) return before

    const consent = await consentOf(user.id)
    if (consent?.version !== cfg.consent.version) throw refuse(409, "consent_required", "Agree to making films in the cloud first")
    await requireMusic(request.music, family.id)
    const readyMedia = and(eq(videos.familyId, family.id), eq(videos.albumId, albumId), eq(videos.status, "ready"), ne(videos.source, "highlights"))
    const [media] = await db.select({n: sql<number>`count(*)`, tall: sql<number>`coalesce(sum(case when ${videos.height} > ${videos.width} then 1 when ${videos.width} > ${videos.height} then -1 else 0 end), 0)`})
        .from(videos).where(readyMedia)
    if (!Number(media!.n)) throw refuse(422, "album_empty", "Add photos or videos to this album first")

    const job = {
        id: newId(), familyId: family.id, albumId, requestedById: user.id, requestKey: request.requestKey, mood: request.mood, seconds: request.seconds,
        portrait: request.portrait ?? Number(media!.tall) > 0, title: request.title || null, locale, music: request.music, ai: consent.ai, createdAt: now(), updatedAt: now()
    }
    const run = {jobId: job.id, run: 1, familyId: family.id, albumId, userId: user.id}
    const booked = exists(db.select({id: usage.id}).from(usage).where(eq(usage.id, `${job.id}:1`)))
    const albumPresent = exists(db.select({id: albums.id}).from(albums).where(and(eq(albums.id, albumId), eq(albums.familyId, family.id))))
    const hasMedia = exists(db.select({id: videos.id}).from(videos).where(readyMedia))
    const aiMatches = consent.ai
        ? exists(db.select({userId: highlightConsents.userId}).from(highlightConsents)
            .where(and(eq(highlightConsents.userId, user.id), eq(highlightConsents.version, cfg.consent.version), eq(highlightConsents.ai, true))))
        : sql`1`
    let created: HighlightJob[]
    try {
        // One transaction: without a booking (including active family, album, media and consent) the film disappears before anyone can see it.
        const results = await db.batch([
            db.insert(jobs).values(job),
            bookRun(run, cfg, and(albumPresent, hasMedia, aiMatches)),
            db.delete(jobs).where(and(eq(jobs.id, job.id), sql`not ${booked}`)),
            db.select().from(jobs).where(eq(jobs.id, job.id))
        ])
        created = results[3]
    } catch (error) {
        // The unique indexes caught a parallel request: the same one, or another film of this album.
        const same = await repeated()
        if (same) return same
        const [other] = await db.select({id: jobs.id}).from(jobs).where(and(eq(jobs.albumId, albumId), eq(jobs.requestedById, user.id), inArray(jobs.state, [...ACTIVE]))).limit(1)
        if (other) throw refuse(409, "highlight_running", "A film of this album is already being made")
        // A concurrent album deletion can trigger the album_id FK constraint.
        await requireAlbumRow(family.id, albumId)
        throw error
    }
    if (!created.length) {
        await requireAlbumRow(family.id, albumId)
        const [fam] = await db.select({deletingAt: families.deletingAt}).from(families).where(eq(families.id, family.id)).limit(1)
        if (fam?.deletingAt) throw createError({statusCode: 409, statusMessage: "This family is being deleted"})
        const after = await consentOf(user.id)
        if (after?.version !== cfg.consent.version || (consent.ai && !after.ai)) throw refuse(409, "consent_required", "Agree to making films in the cloud first")
        const [left] = await db.select({id: videos.id}).from(videos).where(readyMedia).limit(1)
        if (!left) throw refuse(422, "album_empty", "Add photos or videos to this album first")
        throw refusals[await refusedBecause(run, cfg)]()
    }
    await wake(created[0]!)
    return created[0]!
}

/** The film is stored either way: when its first message can't be sent, the sweep sends another. */
const wake = (job: HighlightJob) => wakeHighlight(job).catch(() => console.warn(`[highlights] ${job.id} waits for the sweep: no message sent`))

/** Changes a finished film and renders it again. The old one stays until the new one is ready. */
export async function editHighlight(job: HighlightJob, family: Family, edit: z.infer<typeof highlightEdit>): Promise<HighlightJob> {
    const cfg = requireCloud(family)
    const consent = job.requestedById ? await consentOf(job.requestedById) : undefined
    if (consent?.version !== cfg.consent.version) throw refuse(409, "consent_required", "Agree to making films in the cloud first")
    if (job.state !== "ready" || !job.cut) throw refuse(409, "highlight_not_ready", "This film can't be changed now")
    if (edit.music) await requireMusic(edit.music, family.id)
    const scenes = new Map(job.cut.scenes.map((scene) => [scene.id, scene]))
    const kept = edit.scenes?.map(({id, caption}) => scenes.get(id) && {...scenes.get(id)!, ...(caption === undefined ? {} : {caption})}) ?? job.cut.scenes
    if (kept.some((scene) => !scene) || new Set(kept.map((scene) => scene!.id)).size !== kept.length) throw refuse(422, "unknown_scene", "Some of these moments aren't in this film")
    const mood = edit.mood ?? job.cut.mood
    const fade = FADE_FRAMES[mood as keyof typeof FADE_FRAMES]
    const nextCut: CutList = {
        ...job.cut, fade, title: edit.title || job.cut.title, subtitle: edit.subtitle ?? job.cut.subtitle, mood,
        choice: edit.music === undefined ? job.cut.choice : edit.music, // A scene has to be longer than the two fades it is part of.
        scenes: kept.map((scene) => ({...scene!, frames: Math.max(scene!.frames, 2 * fade + 2)}))
    }
    const run = {jobId: job.id, run: job.run + 1, familyId: family.id, albumId: job.albumId!, userId: job.requestedById!}
    const ready = and(eq(jobs.id, job.id), eq(jobs.state, "ready"), eq(jobs.run, job.run))
    let edited: HighlightJob[]
    try {
        const results = await db.batch([
            bookRun(run, cfg, exists(db.select({id: jobs.id}).from(jobs).where(ready))),
            db.update(jobs).set({state: "queued", run: run.run, tick: sql`${jobs.tick} + 1`, progress: 0, nextCut, work: null, error: null, updatedAt: now()})
                .where(and(ready, exists(db.select({id: usage.id}).from(usage).where(eq(usage.id, highlightRunId({id: job.id, run: run.run})))))).returning()
        ])
        edited = results[1]
    } catch (error) {
        const [other] = await db.select({id: jobs.id}).from(jobs).where(and(eq(jobs.albumId, run.albumId), eq(jobs.requestedById, run.userId), inArray(jobs.state, [...ACTIVE]))).limit(1)
        if (other) throw refuse(409, "highlight_running", "A film of this album is already being made")
        throw error
    }
    if (!edited.length) {
        const [current] = await db.select({run: jobs.run, state: jobs.state}).from(jobs).where(eq(jobs.id, job.id)).limit(1)
        if (current?.state !== "ready" || current.run !== job.run) throw refuse(409, "highlight_not_ready", "This film can't be changed now")
        const [fam] = await db.select({deletingAt: families.deletingAt}).from(families).where(eq(families.id, family.id)).limit(1)
        if (fam?.deletingAt) throw createError({statusCode: 409, statusMessage: "This family is being deleted"})
        const after = await consentOf(job.requestedById!)
        if (after?.version !== cfg.consent.version) throw refuse(409, "consent_required", "Agree to making films in the cloud first")
        throw refusals[await refusedBecause(run, cfg)]()
    }
    await wake(edited[0]!)
    return edited[0]!
}

/** What a run that is cut short has cost since it was last counted. */
const unbooked = (job: HighlightJob) => {
    const cfg = highlightSettings()
    return sql`${usage.cost} + ${cfg ? containerCost(job, cfg) : 0}`
}

/** Stops a film in the making and gives the allowance back. Stopping a re-edit keeps the film as it was. */
export async function cancelHighlight(job: HighlightJob): Promise<HighlightJob> {
    const edit = job.run > 1
    const [, cancelled] = await db.batch([
        settleRun(job, unbooked(job), undefined, "refunded"),
        db.update(jobs).set({
            state: edit ? "ready" : "cancelled", tick: sql`${jobs.tick} + 1`, progress: edit ? 1 : 0,
            nextCut: null, work: null, step: null, stepStartedAt: null, meteredAt: null, cleanupPending: true, updatedAt: now()
        })
            .where(and(eq(jobs.id, job.id), eq(jobs.run, job.run), inArray(jobs.state, [...ACTIVE]))).returning()
    ])
    if (!cancelled.length) throw refuse(409, "highlight_not_running", "This film isn't being made any more")
    await stopHighlight(highlightRunId(job))
    try {
        await deleteHighlightFiles(job.familyId, job.id, [cancelled[0]!.filmKey, cancelled[0]!.posterKey], {run: job.run})
        await db.update(jobs).set({cleanupPending: false}).where(and(eq(jobs.id, job.id), eq(jobs.run, job.run), notInArray(jobs.state, [...ACTIVE])))
    } catch {
        console.warn(`[highlights] ${job.id} files left for the sweep`)
    }
    return cancelled[0]!
}

/** Turns the finished film into a normal video of the album. The file stays where it is and belongs to the video from now on. */
export async function saveHighlight(job: HighlightJob, user: User): Promise<string> {
    if (job.savedVideoId) return job.savedVideoId
    const {cut} = job
    if (job.state !== "ready" || !job.filmKey || !cut) throw refuse(409, "highlight_not_ready", "There is no film to save")
    const videoId = newId()
    const ready = and(eq(jobs.id, job.id), eq(jobs.state, "ready"), eq(jobs.run, job.run), isNull(jobs.savedVideoId))
    const [, saved] = await db.batch([
        // The film points to the video, so that goes first; it is removed again when someone else was faster.
        db.insert(videos).values({
            id: videoId, familyId: job.familyId, albumId: job.albumId!, title: cut.title || "Highlights", objectKey: job.filmKey, thumbnailKey: job.posterKey, mimeType: "video/mp4",
            sizeBytes: job.filmBytes ?? 0, durationSec: Math.round(job.filmSeconds ?? 0), width: cut.width, height: cut.height, status: "ready", source: "highlights", uploadedById: user.id
        }),
        db.update(jobs).set({state: "saved", savedVideoId: videoId, filmKey: null, posterKey: null, expiresAt: null, updatedAt: now()}).where(ready).returning({id: jobs.id}),
        db.delete(videos).where(and(eq(videos.id, videoId), notExists(db.select({id: jobs.id}).from(jobs).where(eq(jobs.savedVideoId, videoId)))))
    ])
    if (!saved.length) {
        const [now] = await db.select({videoId: jobs.savedVideoId}).from(jobs).where(eq(jobs.id, job.id)).limit(1)
        if (now?.videoId) return now.videoId
        throw refuse(409, "highlight_not_ready", "There is no film to save")
    }
    await touchAlbum(job.albumId!)
    return videoId
}

/**
 * Removes films, with everything of them that isn't a saved video: stops the ones being made and deletes their files.
 * If R2 deletion fails transiently, the row stays as an invisible orphan tombstone with `cleanupPending = true` so the
 * next sweep retries it. A step that is just running notices that its film is gone and cleans up after itself.
 */
export async function discardHighlights(where: SQL | undefined) {
    const failed = new Set<string>()
    let removed = 0
    for (;;) {
        const filter = failed.size ? and(where, sql`${jobs.id} not in (select value from json_each(${JSON.stringify([...failed])}))`) : where
        const found = await db.select().from(jobs).where(filter).limit(DISCARD_BATCH)
        if (!found.length) break
        for (const job of found) {
            await db.batch([
                settleRun(job, unbooked(job), undefined, "refunded"),
                db.update(jobs).set({
                    state: "cancelled", albumId: null, requestedById: null, savedVideoId: null,
                    filmKey: null, posterKey: null, cut: null, nextCut: null, work: null,
                    step: null, stepStartedAt: null, meteredAt: null, expiresAt: null,
                    tick: sql`${jobs.tick} + 1`, cleanupPending: true, updatedAt: now()
                }).where(eq(jobs.id, job.id))
            ])
            if ((ACTIVE as readonly string[]).includes(job.state)) await stopHighlight(highlightRunId(job))
            try {
                await deleteHighlightFiles(job.familyId, job.id)
                await db.delete(jobs).where(eq(jobs.id, job.id))
                removed++
            } catch {
                console.warn(`[highlights] ${job.id} files left for the sweep`)
                failed.add(job.id)
            }
        }
    }
    return removed
}

/** Films nobody can reach any more: the album or the account is gone, the member left the family, or a discard awaits R2 cleanup. */
export const discardOrphanHighlights = () => discardHighlights(and(ne(jobs.state, "saved"), or(
    isNull(jobs.albumId), isNull(jobs.requestedById),
    notExists(db.select({id: users.id}).from(users).where(and(eq(users.id, jobs.requestedById), eq(users.familyId, jobs.familyId))))
)))

/** Regular check: wakes up films that lost their message, and removes what is orphaned, expired or no longer needed. */
export async function sweepHighlights(): Promise<{woken: number; removed: number}> {
    const [any] = await db.select({id: jobs.id}).from(jobs).limit(1)
    if (!any) return {woken: 0, removed: 0}
    const ago = (ms: number) => new Date(Date.now() - ms)
    let removed = await discardOrphanHighlights()

    const stalled = await db.select().from(jobs).where(and(inArray(jobs.state, [...ACTIVE]), lt(jobs.updatedAt, ago(HIGHLIGHT_STALL_MS)))).limit(50)
    if (optionalWorkerBinding("HIGHLIGHT_STEPS")) for (const job of stalled) await wake(job)

    const expired = await db.update(jobs).set({state: "expired", filmKey: null, posterKey: null, cut: null, expiresAt: null, cleanupPending: true, updatedAt: now()})
        .where(and(eq(jobs.state, "ready"), lt(jobs.expiresAt, now()))).returning()
    removed += expired.length

    // Clean newly expired films and retry any earlier transient R2 cleanup failures.
    const failed = new Set<string>()
    for (;;) {
        const pending = await db.select().from(jobs).where(and(
            eq(jobs.cleanupPending, true),
            notInArray(jobs.state, [...ACTIVE]),
            isNotNull(jobs.albumId),
            isNotNull(jobs.requestedById),
            failed.size ? sql`${jobs.id} not in (select value from json_each(${JSON.stringify([...failed])}))` : undefined
        )).limit(DISCARD_BATCH)
        if (!pending.length) break
        for (const job of pending) {
            try {
                await deleteHighlightFiles(job.familyId, job.id, [job.filmKey, job.posterKey], {maxRun: job.run})
                await db.update(jobs).set({cleanupPending: false}).where(and(eq(jobs.id, job.id), eq(jobs.run, job.run), notInArray(jobs.state, [...ACTIVE])))
            } catch {
                console.warn(`[highlights] ${job.id} files left for the sweep`)
                failed.add(job.id)
            }
        }
    }

    await db.delete(jobs).where(and(inArray(jobs.state, ["saved", "failed", "cancelled", "expired"]), eq(jobs.cleanupPending, false), lt(jobs.updatedAt, ago(90 * DAY_MS))))
    // Only runs of films in the making may hold money back.
    await db.update(usage).set({reserved: 0}).where(and(sql`${usage.reserved} > 0`,
        notExists(db.select({id: jobs.id}).from(jobs).where(and(eq(jobs.id, usage.jobId), inArray(jobs.state, [...ACTIVE]))))))
    await db.delete(usage).where(lt(usage.createdAt, ago(100 * DAY_MS)))
    return {woken: stalled.length, removed}
}
