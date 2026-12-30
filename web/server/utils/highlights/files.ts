import {and, eq, or, sql} from "drizzle-orm"
import {videos} from "../../db/schema"

/** Destroys a run's container if there is one. Never throws: one that can't be reached ends by itself (see `highlights/src`). */
export async function stopHighlight(containerId: string) {
    await optionalWorkerBinding("HIGHLIGHTS")?.stop(containerId).catch(() => console.warn(`[highlights] ${containerId} container could not be stopped`))
}

/**
 * Deletes a film's stored files except `keep`, and never the ones a saved video uses.
 * `scope.run` limits deletion to that run's folder; `scope.maxRun` leaves any newer run (`run > maxRun`) untouched.
 */
export async function deleteHighlightFiles(
    familyId: string,
    jobId: string,
    keep: (string | null)[] = [],
    scope?: {run?: number; maxRun?: number}
) {
    const base = `${mediaKeys.highlight(familyId, jobId)}/`
    const prefix = scope?.run === undefined ? base : `${mediaKeys.highlightRun(familyId, jobId, scope.run)}/`
    const saved = await db.select({film: videos.objectKey, poster: videos.thumbnailKey}).from(videos)
        // D1 refuses LIKE patterns this long.
        .where(and(eq(videos.familyId, familyId), or(sql`substr(${videos.objectKey}, 1, ${prefix.length}) = ${prefix}`, sql`substr(${videos.thumbnailKey}, 1, ${prefix.length}) = ${prefix}`)))
    const kept = new Set([...keep, ...saved.flatMap((video) => [video.film, video.poster])])
    let cursor: string | undefined
    do {
        const page = await blob.list({prefix, cursor})
        const keys = page.blobs.map((item) => item.pathname).filter((key) => {
            if (kept.has(key)) return false
            if (scope?.maxRun !== undefined) {
                const match = /^run-(\d+)\//.exec(key.slice(base.length))
                if (match && Number(match[1]) > scope.maxRun) return false
            }
            return true
        })
        if (keys.length) await blob.del(keys)
        cursor = page.cursor
    } while (cursor)
}
