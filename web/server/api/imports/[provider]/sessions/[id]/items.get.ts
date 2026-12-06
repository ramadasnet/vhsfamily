import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import type { GooglePhotosPickedItem } from '~~/shared/types'

/**
 * Lists the videos and photos the user picked, flagging the ones already imported.
 * Each item carries a sealed `ref` (the provider item incl. its temporary
 * media URLs) that the client passes back to `/thumbnail` and `/jobs`.
 */
export default defineEventHandler(async (event): Promise<Array<GooglePhotosPickedItem & { alreadyImported: boolean }>> => {
  const { user, family } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  const sessionId = getRouterParam(event, 'id')!
  const provider = getImportProvider(providerId)

  const listedAt = Date.now()
  const items = await provider.listSelectedItems(user.id, sessionId)
  if (items.length === 0) return []

  // Imported, being copied, or still waiting in an unfinished import: not selectable again.
  const ids = items.map(i => i.id)
  const [existing, pending] = await Promise.all([
    db
      .select({ sourceItemId: tables.videos.sourceItemId })
      .from(tables.videos)
      .where(
        and(
          eq(tables.videos.familyId, family.id),
          eq(tables.videos.source, providerId),
          ne(tables.videos.status, 'failed'),
          inArray(tables.videos.sourceItemId, ids),
        ),
      ),
    db
      .select({ sourceItemId: tables.importItems.sourceItemId })
      .from(tables.importItems)
      .innerJoin(tables.importJobs, eq(tables.importJobs.id, tables.importItems.jobId))
      .where(
        and(
          eq(tables.importJobs.familyId, family.id),
          eq(tables.importJobs.provider, providerId),
          isNull(tables.importJobs.finishedAt),
          inArray(tables.importItems.status, ['queued', 'running']),
          inArray(tables.importItems.sourceItemId, ids),
        ),
      ),
  ])
  const imported = new Set([...existing, ...pending].map(e => e.sourceItemId))

  return Promise.all(
    items.map(async (i) => {
      // `listedAt`: the item's media URLs expire about an hour after listing.
      const ref = await sealData({ providerId, item: i, listedAt })
      return {
        id: i.id,
        mediaType: i.mediaType,
        ref,
        filename: i.filename,
        mimeType: i.mimeType,
        createTime: i.createdAt?.toISOString() ?? '',
        durationMs: i.durationMs,
        width: i.width,
        height: i.height,
        thumbnailUrl: i.thumbnailUrl ? `/api/imports/${providerId}/thumbnail?ref=${encodeURIComponent(ref)}` : null,
        alreadyImported: imported.has(i.id),
      }
    }),
  )
})
