import { and, eq, inArray, isNull } from 'drizzle-orm'
import { z } from 'zod'
import type { ImportJobDTO } from '~~/shared/types'
import type { ImportableItem } from '~~/server/utils/imports'

const schema = z
  .object({
    sessionId: z.string().min(1),
    refs: z.array(z.string().min(1)).min(1).max(2000),
    albumId: z.string().optional(),
    fallbackCity: z.string().min(1).max(4096).optional(),
    newAlbum: z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).optional().or(z.literal('')),
      })
      .optional(),
  })
  .refine(v => !!v.albumId || !!v.newAlbum, { message: 'Choose an album or create a new one' })

/**
 * Starts a background import of the picked items. The server keeps importing
 * after the browser leaves; progress comes from `GET .../jobs`.
 */
export default defineEventHandler(async (event): Promise<ImportJobDTO> => {
  const { user, family } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  getImportProvider(providerId)
  const body = await readValidatedBody(event, schema.parse)
  const fallbackCity = await readFallbackCity(body.fallbackCity, family.id)

  const items: ImportableItem[] = []
  // The media URLs in the refs were minted when the items were listed: their expiry counts from the oldest listing.
  let listedAt = Number.POSITIVE_INFINITY
  for (const ref of body.refs) {
    const payload = await unsealData<{ providerId: string, item: ImportableItem, listedAt?: number }>(ref)
    if (payload.providerId !== providerId || !payload.item?.id) throw createError({ statusCode: 400, statusMessage: 'Invalid item' })
    items.push(payload.item)
    // Refs without a listing time are treated as expired, so their URLs are refreshed first.
    listedAt = Math.min(listedAt, typeof payload.listedAt === 'number' ? payload.listedAt : 0)
  }

  // Items already being imported by another unfinished job of this family are left to that job.
  const pending = await db
    .select({ sourceItemId: tables.importItems.sourceItemId })
    .from(tables.importItems)
    .innerJoin(tables.importJobs, eq(tables.importJobs.id, tables.importItems.jobId))
    .where(
      and(
        eq(tables.importJobs.familyId, family.id),
        eq(tables.importJobs.provider, providerId),
        isNull(tables.importJobs.finishedAt),
        inArray(tables.importItems.status, ['queued', 'running']),
      ),
    )
  const busy = new Set(pending.map(p => p.sourceItemId))
  const fresh = [...new Map(items.filter(i => !busy.has(i.id)).map(i => [i.id, i])).values()]
  if (!fresh.length) throw createError({ statusCode: 409, statusMessage: 'These items are already being imported' })

  const limits = getPlanLimits(family.plan)
  const usage = await familyUsage(family.id, family.plan)
  const videoCount = fresh.filter(i => i.mediaType === 'video').length
  if (limits.maxVideos !== null && usage.videos + videoCount > limits.maxVideos) {
    throw createError({
      statusCode: 402,
      statusMessage: `Free families can store up to ${getPlanLimits('free').maxVideos} videos. Upgrade to Premium for unlimited videos.`,
      data: { code: 'limit_videos' },
    })
  }

  let albumId = body.albumId
  if (!albumId) {
    if (!canCreateAlbum(family.plan, usage.albums)) {
      throw createError({
        statusCode: 402,
        statusMessage: `Free families can have up to ${getPlanLimits('free').maxAlbums} albums. Upgrade to Premium for unlimited albums.`,
        data: { code: 'limit_albums' },
      })
    }
    albumId = newId()
    await db.insert(tables.albums).values({
      id: albumId,
      familyId: family.id,
      name: body.newAlbum!.name,
      description: body.newAlbum!.description || null,
      createdById: user.id,
    })
  } else {
    await requireAlbumRow(family.id, albumId)
  }

  const job = await createImportJob({
    familyId: family.id,
    userId: user.id,
    providerId,
    sessionId: body.sessionId,
    albumId,
    fallbackCity,
    items: fresh,
    listedAt: new Date(listedAt),
    waitUntil: p => event.waitUntil(p),
  })
  setResponseStatus(event, 201)
  const [dto] = await listImportJobs(family.id, providerId, [job.id])
  return dto!
})
