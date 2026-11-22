import { eq } from 'drizzle-orm'
import { z } from 'zod'

const schema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
})

export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const body = await readValidatedBody(event, schema.parse)
  await requireAlbumRow(family.id, id)

  await db
    .update(tables.albums)
    .set({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description || null } : {}),
      updatedAt: now(),
    })
    .where(eq(tables.albums.id, id))

  return getAlbum(family.id, id)
})
