import { and, eq, inArray } from 'drizzle-orm'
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

  const items = await provider.listSelectedItems(user.id, sessionId)
  if (items.length === 0) return []

  const existing = await db
    .select({ sourceItemId: tables.videos.sourceItemId })
    .from(tables.videos)
    .where(
      and(
        eq(tables.videos.familyId, family.id),
        eq(tables.videos.source, providerId),
        eq(tables.videos.status, 'ready'),
        inArray(tables.videos.sourceItemId, items.map(i => i.id)),
      ),
    )
  const imported = new Set(existing.map(e => e.sourceItemId))

  return Promise.all(
    items.map(async (i) => {
      const ref = await sealData({ providerId, item: i })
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
