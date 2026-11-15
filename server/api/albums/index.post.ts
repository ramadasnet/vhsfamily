import { z } from 'zod'

const schema = z.object({
  name: z.string().trim().min(1, 'Album name is required').max(80),
  description: z.string().trim().max(500).optional().or(z.literal('')),
})

export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const body = await readValidatedBody(event, schema.parse)

  const usage = await familyUsage(family.id, family.plan)
  if (!canCreateAlbum(family.plan, usage.albums)) {
    throw createError({
      statusCode: 402,
      statusMessage: `Free families can have up to ${getPlanLimits('free').maxAlbums} albums. Upgrade to Premium for unlimited albums.`,
      data: { code: 'limit_albums' },
    })
  }

  const id = newId()
  await db.insert(tables.albums).values({
    id,
    familyId: family.id,
    name: body.name,
    description: body.description || null,
    createdById: user.id,
  })

  setResponseStatus(event, 201)
  return getAlbum(family.id, id)
})
