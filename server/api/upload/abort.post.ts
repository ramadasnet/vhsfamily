import { eq } from 'drizzle-orm'
import { blob } from 'hub:blob'
import { z } from 'zod'

const schema = z.object({ videoId: z.string().min(1) })

/** Cancels an in-flight upload and removes the placeholder video. */
export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const { videoId } = await readValidatedBody(event, schema.parse)

  const video = await requireVideoRow(family.id, videoId)
  if (video.status !== 'uploading') {
    throw createError({ statusCode: 409, statusMessage: 'This upload is already complete' })
  }

  if (video.uploadId) {
    const mpu = await blob.resumeMultipartUpload(video.objectKey, video.uploadId).catch(() => null)
    await mpu?.abort().catch(() => {})
  }
  await db.delete(tables.videos).where(eq(tables.videos.id, video.id))
  await deleteBlobs([video.thumbnailKey])

  return sendNoContent(event)
})
