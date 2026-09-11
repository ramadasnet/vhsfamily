import { z } from 'zod'

const querySchema = z.object({
  albumId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const query = await getValidatedQuery(event, querySchema.parse)
  return listVideos(family.id, user.id, { albumId: query.albumId, limit: query.limit })
})
