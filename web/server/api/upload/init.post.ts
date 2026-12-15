import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { UploadInitResponse } from '~~/shared/types'

const schema = z
  .object({
    filename: z.string().min(1).max(255),
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().positive(),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).optional().or(z.literal('')),
    albumId: z.string().optional(),
    newAlbum: z
      .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).optional().or(z.literal('')),
      })
      .optional(),
    durationSec: z.number().nonnegative().optional(),
    source: z.enum(['upload', 'vhs_ripper', 'apple_photos', 'google_photos']).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    recordedAt: z.number().int().optional(),
  })
  .refine(v => !!v.albumId || !!v.newAlbum, { message: 'Choose an album or create a new one' })

/**
 * Step 1 of an upload (videos and photos share this flow; photos don't count towards the video limit): validates plan limits, creates (or picks) the album,
 * registers the video and opens a multipart upload on R2.
 */
export default defineEventHandler(async (event): Promise<UploadInitResponse & { albumId: string }> => {
  const { user, family } = await requireUser(event)
  if (family.deletingAt) throw createError({ statusCode: 409, statusMessage: 'This family is being deleted' })
  const body = await readValidatedBody(event, schema.parse)
  // Stored and later served as the object's Content-Type: keep only the checked essence.
  const mimeType = normalizeMime(body.mimeType)

  const photo = isAllowedPhotoType(mimeType)
  if (!photo && !isAllowedVideoType(mimeType)) {
    throw createError({ statusCode: 415, statusMessage: 'Only videos and photos can be uploaded' })
  }

  const limits = getPlanLimits(family.plan)
  if (body.sizeBytes > limits.maxVideoBytes) {
    throw createError({
      statusCode: 413,
      statusMessage: `Files must be smaller than ${formatBytes(limits.maxVideoBytes)} on the ${limits.plan} plan`,
      data: { code: 'limit_size' },
    })
  }

  const usage = await familyUsage(family.id, family.plan)
  if (!photo && !canAddVideo(family.plan, usage.videos)) {
    throw createError({
      statusCode: 402,
      statusMessage: `Free families can store up to ${getPlanLimits('free').maxVideos} videos. Upgrade to Premium for unlimited videos.`,
      data: { code: 'limit_videos' },
    })
  }

  let albumId = body.albumId
  const createdAlbum = !albumId
  if (!albumId) {
    if (!canCreateAlbum(family.plan, usage.albums)) {
      throw createError({
        statusCode: 402,
        statusMessage: `Free families can have up to ${getPlanLimits('free').maxAlbums} albums. Upgrade to Premium for unlimited albums.`,
        data: { code: 'limit_albums' },
      })
    }
  } else {
    await requireAlbumRow(family.id, albumId)
  }

  // Open the multipart upload first so a storage failure never leaves an orphan album/video row.
  const videoId = newId()
  const ext = extensionForMime(mimeType, body.filename)
  const objectKey = photo ? mediaKeys.photoSource(family.id, videoId, ext) : mediaKeys.videoSource(family.id, videoId, ext)
  const mpu = await blob.createMultipartUpload(objectKey, { contentType: mimeType })

  try {
    if (!albumId) {
      albumId = newId()
      await db.insert(tables.albums).values({
        id: albumId,
        familyId: family.id,
        name: body.newAlbum!.name,
        description: body.newAlbum!.description || null,
        createdById: user.id,
      })
    }

    await db.insert(tables.videos).values({
      id: videoId,
      familyId: family.id,
      albumId,
      mediaType: photo ? 'photo' : 'video',
      title: body.title,
      description: body.description || null,
      objectKey,
      mimeType,
      sizeBytes: body.sizeBytes,
      durationSec: body.durationSec ? Math.round(body.durationSec) : null,
      width: body.width ?? null,
      height: body.height ?? null,
      status: 'uploading',
      source: body.source ?? 'upload',
      recordedAt: body.recordedAt ? new Date(body.recordedAt) : null,
      uploadId: mpu.uploadId,
      uploadedById: user.id,
    })
    await ensureFamilyWritable(family.id)
  } catch (error) {
    // Undo every step that may have run: the client never receives these ids.
    await mpu.abort().catch(() => {})
    await db.delete(tables.videos).where(eq(tables.videos.id, videoId)).catch(() => {})
    if (createdAlbum && albumId) await db.delete(tables.albums).where(eq(tables.albums.id, albumId)).catch(() => {})
    throw error
  }

  setResponseStatus(event, 201)
  return { videoId, uploadId: mpu.uploadId, objectKey, partSize: UPLOAD_PART_SIZE, albumId }
})
