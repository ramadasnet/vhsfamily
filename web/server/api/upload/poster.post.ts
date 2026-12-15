import { eq } from 'drizzle-orm'
import { ensureBlob } from '@nuxthub/core/blob'
import { z } from 'zod'

const querySchema = z.object({ videoId: z.string().min(1) })

/**
 * Stores the poster frame captured in the browser (canvas → JPEG) for a video.
 * Can be called during or after the upload.
 */
export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const { videoId } = await getValidatedQuery(event, querySchema.parse)
  const video = await requireVideoRow(family.id, videoId)

  const form = await readFormData(event)
  const file = form.get('file')
  if (!(file instanceof Blob)) throw createError({ statusCode: 400, statusMessage: 'Missing poster image' })
  ensureBlob(file, { maxSize: '4MB', types: ['image/jpeg', 'image/png', 'image/webp'] })

  const key = video.mediaType === 'photo' ? mediaKeys.photoThumbnail(family.id, video.id) : mediaKeys.videoPoster(family.id, video.id)
  await blob.put(key, file, { contentType: file.type || 'image/jpeg' })
  // The key may already be the live thumbnail: a billing preflight can roll back and has not listed objects yet, so the write is safe.
  await ensureFamilyWritable(family.id, () => blob.del(key), { allowBillingPreflight: true })
  await db.update(tables.videos).set({ thumbnailKey: key, updatedAt: now() }).where(eq(tables.videos.id, video.id))

  return { thumbnailUrl: mediaUrl(key, Date.now()) }
})
