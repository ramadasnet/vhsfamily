import { eq } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  albumId: z.string().optional(),
  recordedAt: z.number().int().nullable().optional(),
})

export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, schema.parse)
  const video = await requireVideoRow(family.id, id)

  if (body.albumId && body.albumId !== video.albumId) {
    await requireAlbumRow(family.id, body.albumId)
  }

  await db
    .update(tables.videos)
    .set({
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.description !== undefined ? { description: body.description || null } : {}),
      ...(body.albumId !== undefined ? { albumId: body.albumId } : {}),
      ...(body.recordedAt !== undefined ? { recordedAt: body.recordedAt ? new Date(body.recordedAt) : null } : {}),
      updatedAt: now(),
    })
    .where(eq(tables.videos.id, id))

  await touchAlbum(body.albumId ?? video.albumId)
  if (body.albumId && body.albumId !== video.albumId) await touchAlbum(video.albumId)

  return getVideo(family.id, user.id, id)
})
