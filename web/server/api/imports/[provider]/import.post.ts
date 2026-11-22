import { and, eq } from 'drizzle-orm'
import { blob } from 'hub:blob'
import { z } from 'zod'
import type { ImportableItem } from '~~/server/utils/imports'

const schema = z
  .object({
    ref: z.string().min(1),
    title: z.string().trim().min(1).max(120).optional(),
    albumId: z.string().optional(),
    newAlbum: z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).optional().or(z.literal('')),
      })
      .optional(),
  })
  .refine(v => !!v.albumId || !!v.newAlbum, { message: 'Choose an album or create a new one' })

/**
 * Imports ONE picked item: streams the video from the provider straight into
 * R2 (multipart, bounded memory) and stores the provider thumbnail as poster.
 * The client calls this once per selected item so each request stays short.
 */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  const provider = getImportProvider(providerId)
  const body = await readValidatedBody(event, schema.parse)

  const payload = await unsealData<{ providerId: string, item: ImportableItem }>(body.ref)
  if (payload.providerId !== providerId) throw createError({ statusCode: 400, statusMessage: 'Provider mismatch' })
  const item = payload.item
  if (item.createdAt) item.createdAt = new Date(item.createdAt)

  // De-duplicate: same provider item already in this family?
  const [dup] = await db
    .select({ id: tables.videos.id })
    .from(tables.videos)
    .where(
      and(
        eq(tables.videos.familyId, family.id),
        eq(tables.videos.source, providerId),
        eq(tables.videos.sourceItemId, item.id),
      ),
    )
    .limit(1)
  if (dup) return { video: await getVideo(family.id, user.id, dup.id), skipped: true }

  const usage = await familyUsage(family.id, family.plan)
  if (!canAddVideo(family.plan, usage.videos)) {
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

  const videoId = newId()
  const media = await provider.fetchMedia(user.id, item)
  const mimeType = media.mimeType || item.mimeType || 'video/mp4'
  const objectKey = mediaKeys.videoSource(family.id, videoId, extensionForMime(mimeType, item.filename))

  await db.insert(tables.videos).values({
    id: videoId,
    familyId: family.id,
    albumId,
    title: body.title || titleFromFilename(item.filename),
    objectKey,
    mimeType,
    sizeBytes: media.sizeBytes ?? 0,
    width: item.width,
    height: item.height,
    durationSec: item.durationMs ? Math.round(item.durationMs / 1000) : null,
    status: 'uploading',
    source: providerId,
    sourceItemId: item.id,
    recordedAt: item.createdAt,
    uploadedById: user.id,
  })

  try {
    const size = await putStreamMultipart(objectKey, media.stream, mimeType)

    let thumbnailKey: string | null = null
    const poster = await provider.fetchThumbnail(user.id, item).catch(() => null)
    if (poster) {
      thumbnailKey = mediaKeys.videoPoster(family.id, videoId)
      await blob.put(thumbnailKey, poster, { contentType: poster.type || 'image/jpeg' })
    }

    await db
      .update(tables.videos)
      .set({ status: 'ready', sizeBytes: size, thumbnailKey, updatedAt: now() })
      .where(eq(tables.videos.id, videoId))
    await touchAlbum(albumId)
  } catch (err) {
    await db.delete(tables.videos).where(eq(tables.videos.id, videoId))
    throw err
  }

  setResponseStatus(event, 201)
  return { video: await getVideo(family.id, user.id, videoId), skipped: false, albumId }
})
