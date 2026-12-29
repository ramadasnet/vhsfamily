import { eq } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({
  videoId: z.string().min(1),
  fallbackCity: z.string().min(1).max(4096).optional(),
  /** The photo's GPS as read by the phone; the server doesn't parse HEIC files. */
  location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional(),
  parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().min(1) })).min(1),
})

/** Step 3: finish the multipart upload and mark the video as ready. */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const body = await readValidatedBody(event, schema.parse)

  const video = await requireVideoRow(family.id, body.videoId)
  if (video.status === 'ready') {
    // Completion already landed — the client only lost the response.
    return getVideo(family.id, user.id, video.id)
  }
  if (video.status !== 'uploading' || !video.uploadId) {
    throw createError({ statusCode: 409, statusMessage: 'This upload is no longer active' })
  }
  const fallbackCity = await readFallbackCity(body.fallbackCity, family.id)

  const mpu = await blob.resumeMultipartUpload(video.objectKey, video.uploadId)
  type Measured = { size?: number | null; contentType?: string | null }
  const measured = (o: Measured | null | undefined): o is Measured & { size: number } =>
    o?.size != null && Number.isSafeInteger(o.size) && o.size > 0
  let object: Measured | null = null
  let completeError: unknown
  try {
    object = await mpu.complete([...body.parts].sort((a, b) => a.partNumber - b.partNumber))
  } catch (err) {
    completeError = err
  }

  await ensureFamilyWritable(family.id, () => blob.del(video.objectKey))

  // Completing a multipart upload is irreversible. If an earlier attempt completed it but failed before
  // the video row was updated (e.g. the size lookup failed), complete() now throws because the upload id
  // is gone. The object key is unique per video, so an existing object means the earlier attempt landed.
  let metadata = measured(object) ? object : null
  for (let attempt = 0; !metadata && attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 250 * attempt))
    const head = await blob.head(video.objectKey).catch(() => null)
    if (measured(head)) metadata = head
  }
  if (!metadata) {
    if (completeError) {
      throw createError({ statusCode: 400, statusMessage: `Could not finalize upload: ${(completeError as Error).message}` })
    }
    // The object is stored but its size is unconfirmed: retrying recovers through the head lookup above.
    throw createError({ statusCode: 502, statusMessage: 'Could not determine finalized upload size, please retry' })
  }

  const mimeType = metadata.contentType || video.mimeType
  const extracted = await readStoredMediaMetadata(video.objectKey, metadata.size, mimeType)
  // Coordinates in the file win over the ones the client sent.
  const location = extracted.latitude != null ? extracted : { ...extracted, ...body.location }
  await db
    .update(tables.videos)
    .set({
      status: 'ready',
      uploadId: null,
      sizeBytes: metadata.size,
      mimeType,
      ...mediaLocationValues(location, fallbackCity),
      recordedAt: video.source === 'upload' ? location.recordedAt ?? video.recordedAt : video.recordedAt ?? location.recordedAt,
      updatedAt: now(),
    })
    .where(eq(tables.videos.id, video.id))
  await touchAlbum(video.albumId)
  if (location.latitude != null && location.longitude != null)
    event.waitUntil(backfillMediaCities(family.id, user.locale, { id: video.id }).catch(() => {}))

  return getVideo(family.id, user.id, video.id)
})
