import {and, eq, or, sql} from "drizzle-orm"
import {videos} from "../../db/schema"

/** Destroys a film's container if there is one. Never throws: one that can't be reached ends by itself (see `highlights/src`). */
export async function stopHighlight(jobId: string) {
    await optionalWorkerBinding("HIGHLIGHTS")?.stop(jobId).catch(() => console.warn(`[highlights] ${jobId} container could not be stopped`))
}

/** Deletes a film's stored files except `keep`, and never the ones a saved video uses. */
export async function deleteHighlightFiles(familyId: string, jobId: string, keep: (string | null)[] = []) {
    const prefix = `${mediaKeys.highlight(familyId, jobId)}/`
    const saved = await db.select({film: videos.objectKey, poster: videos.thumbnailKey}).from(videos)
        // D1 refuses LIKE patterns this long.
        .where(and(eq(videos.familyId, familyId), or(sql`substr(${videos.objectKey}, 1, ${prefix.length}) = ${prefix}`, sql`substr(${videos.thumbnailKey}, 1, ${prefix.length}) = ${prefix}`)))
    const kept = new Set([...keep, ...saved.flatMap((video) => [video.film, video.poster])])
    let cursor: string | undefined
    do {
        const page = await blob.list({prefix, cursor})
        const keys = page.blobs.map((item) => item.pathname).filter((key) => !kept.has(key))
        if (keys.length) await blob.del(keys)
        cursor = page.cursor
    } while (cursor)
}
