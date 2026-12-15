import {and, desc, eq} from "drizzle-orm"
import type {Album, Family, Video} from "../../db/schema"

const MAX_REFERENCE_FRAMES = 4

/**
 * Builds a descriptive prompt from the album metadata and its videos, then
 * asks the configured AI provider for a cinematic cover image. Frames captured from the
 * videos (their posters) are passed as reference images when available.
 */
export function buildCoverPrompt(album: Album, videos: Video[]): string {
    const titles = videos
        .map((v) => v.title.trim())
        .filter(Boolean)
        .slice(0, 12)
    const descriptions = videos
        .map((v) => v.description?.trim())
        .filter((d): d is string => !!d)
        .slice(0, 6)
    const years = [...new Set(videos.map((v) => (v.recordedAt ?? v.createdAt).getFullYear()))].sort()
    const era = years.length ? (years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}`) : ""

    const lines = [
        `Cinematic poster artwork for a family home-video collection titled "${album.name}".`,
        album.description ? `About the album: ${album.description}` : "",
        titles.length ? `Moments in this album: ${titles.join("; ")}.` : "",
        descriptions.length ? `Details: ${descriptions.join(" ")}` : "",
        era ? `Era: ${era}.` : "",
        "Style: warm, nostalgic, painterly illustration with soft film grain, gentle vintage colour grading, wide 16:9 composition suitable as a streaming-service title card.",
        "Depict a heartfelt scene inspired by these moments. No text, no letters, no logos, no watermarks, no borders."
    ]
    return lines.filter(Boolean).join("\n")
}

/**
 * Generates an AI cover for the album. Gated by the plan's AI allowance via
 * `reserveAiCreation`; `opts.auto` (background calls after upload/import)
 * only consumes the included allowance, never paid credits.
 */
export async function generateAlbumCover(albumId: string, family: Family, requestedById: string, opts: {auto?: boolean} = {}) {
    const familyId = family.id
    const [album] = await db
        .select()
        .from(tables.albums)
        .where(and(eq(tables.albums.id, albumId), eq(tables.albums.familyId, familyId)))
        .limit(1)
    if (!album) throw createError({statusCode: 404, statusMessage: "Album not found"})

    const videos = await db
        .select()
        .from(tables.videos)
        .where(and(eq(tables.videos.albumId, albumId), eq(tables.videos.status, "ready")))
        .orderBy(desc(tables.videos.recordedAt), desc(tables.videos.createdAt))

    if (videos.length === 0) {
        throw createError({statusCode: 422, statusMessage: "Add at least one video before generating a cover"})
    }

    // Check before reserving so an unconfigured provider never touches the AI allowance.
    if (!aiImageEnabled()) throw createError({statusCode: 503, statusMessage: "AI covers are not available right now"})

    const prompt = buildCoverPrompt(album, videos)
    const jobId = newId()

    const charge = await reserveAiCreation(family, jobId, {includedOnly: opts.auto})
    if (!charge) return null

    await db.insert(tables.aiJobs).values({
        id: jobId,
        familyId,
        albumId,
        kind: "album_cover",
        status: "running",
        input: JSON.stringify({prompt, videoIds: videos.map((v) => v.id)}),
        requestedById
    })
    await db.update(tables.albums).set({coverStatus: "generating", coverPrompt: prompt, updatedAt: now()}).where(eq(tables.albums.id, albumId))

    try {
        const references = await collectReferenceFrames(videos)
        const image = await generateImage({prompt, references, aspectRatio: "16:9"})

        const key = mediaKeys.albumCover(familyId, albumId)
        await blob.put(key, image.bytes, {contentType: image.mimeType})
        await ensureFamilyWritable(familyId, () => blob.del(key), {allowBillingPreflight: true})

        await db
            .update(tables.albums)
            .set({
                coverKey: key,
                coverStatus: "ready",
                // Photos ground the prompt too, but stale-cover detection compares video counts only.
                coverVideoCount: videos.filter((v) => v.mediaType === "video").length,
                updatedAt: now()
            })
            .where(eq(tables.albums.id, albumId))

        await db
            .update(tables.aiJobs)
            .set({
                status: "done",
                output: JSON.stringify({key, model: image.model, costUsd: image.costUsd, references: references.length}),
                updatedAt: now()
            })
            .where(eq(tables.aiJobs.id, jobId))

        await settleAiCreation(family, jobId)
        return {key, model: image.model}
    } catch (err) {
        await releaseAiCreation(charge)
        const message = err instanceof Error ? err.message : String(err)
        await db
            .update(tables.albums)
            .set({coverStatus: album.coverKey ? "ready" : "failed", updatedAt: now()})
            .where(eq(tables.albums.id, albumId))
        await db.update(tables.aiJobs).set({status: "failed", error: message, updatedAt: now()}).where(eq(tables.aiJobs.id, jobId))
        throw err
    }
}

/** Loads up to N poster frames as data URLs to ground the generation. */
async function collectReferenceFrames(videos: Video[]): Promise<string[]> {
    const refs: string[] = []
    for (const v of videos) {
        if (refs.length >= MAX_REFERENCE_FRAMES) break
        if (!v.thumbnailKey) continue
        const file = await blob.get(v.thumbnailKey).catch(() => null)
        if (!file) continue
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (bytes.byteLength === 0 || bytes.byteLength > 3 * 1024 * 1024) continue
        refs.push(`data:${file.type || "image/jpeg"};base64,${bytesToBase64(bytes)}`)
    }
    return refs
}

/**
 * Future feature: generate a short AI video story from the album's videos.
 * The job record is created so the UI can show it as "coming soon" / queued,
 * but no generation happens yet. OpenRouter exposes `POST /api/v1/videos`
 * (async job + poll) which is the natural implementation target.
 */
export async function requestAlbumStory(albumId: string, familyId: string, requestedById: string) {
    const [album] = await db
        .select()
        .from(tables.albums)
        .where(and(eq(tables.albums.id, albumId), eq(tables.albums.familyId, familyId)))
        .limit(1)
    if (!album) throw createError({statusCode: 404, statusMessage: "Album not found"})

    throw createError({
        statusCode: 501,
        statusMessage: "AI video stories are coming soon",
        data: {code: "not_implemented", kind: "album_story"}
    })
}
