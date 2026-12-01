import { eq } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({
  videoId: z.string().min(1),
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

  const mpu = await blob.resumeMultipartUpload(video.objectKey, video.uploadId)
  let object
  try {
    object = await mpu.complete([...body.parts].sort((a, b) => a.partNumber - b.partNumber))
  } catch (err) {
    throw createError({ statusCode: 400, statusMessage: `Could not finalize upload: ${(err as Error).message}` })
  }

  const metadata = object.size == null ? await blob.head(video.objectKey) : object
  if (metadata?.size == null || !Number.isSafeInteger(metadata.size) || metadata.size <= 0) {
    throw createError({ statusCode: 502, statusMessage: 'Could not determine finalized upload size' })
  }

  await db
    .update(tables.videos)
    .set({
      status: 'ready',
      uploadId: null,
      sizeBytes: metadata.size,
      mimeType: metadata.contentType || video.mimeType,
      updatedAt: now(),
    })
    .where(eq(tables.videos.id, video.id))
  await touchAlbum(video.albumId)

  return getVideo(family.id, user.id, video.id)
})
