import { and, count, eq, sql } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({ ids: z.array(z.string().min(1)).min(1) })

/** Delete selected videos, but never photos or videos from a different album or family. */
export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const albumId = getRouterParam(event, 'id')!
  const { ids } = await readValidatedBody(event, schema.parse)
  const uniqueIds = [...new Set(ids)]
  const videos = tables.videos
  const selected = and(
    eq(videos.familyId, family.id),
    eq(videos.albumId, albumId),
    eq(videos.mediaType, 'video'),
    eq(videos.status, 'ready'),
    sql`${videos.id} in (select value from json_each(${JSON.stringify(uniqueIds)}))`,
  )

  // A stale or out-of-scope selection must not cause a partial deletion.
  const selectionCount = db.select({ count: count() }).from(videos).where(selected)
  const deleted = await db.delete(videos)
    .where(and(selected, sql`(${selectionCount}) = ${uniqueIds.length}`))
    .returning({ objectKey: videos.objectKey, thumbnailKey: videos.thumbnailKey })
  if (!deleted.length) throw createError({ statusCode: 404, statusMessage: 'One or more selected videos are no longer in this album' })

  await touchAlbum(albumId)
  for (let i = 0; i < deleted.length; i += 500) {
    await deleteBlobs(deleted.slice(i, i + 500).flatMap(video => [video.objectKey, video.thumbnailKey]))
  }
  return sendNoContent(event)
})
