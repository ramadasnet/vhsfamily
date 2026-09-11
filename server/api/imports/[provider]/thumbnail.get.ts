import { z } from 'zod'
import type { ImportableItem } from '~~/server/utils/imports'

const querySchema = z.object({ ref: z.string().min(1) })

/** Proxies a provider thumbnail (provider URLs require the user's access token). */
export default defineEventHandler(async (event) => {
  const { user } = await requireUser(event)
  const providerId = getRouterParam(event, 'provider')!
  const { ref } = await getValidatedQuery(event, querySchema.parse)
  const payload = await unsealData<{ providerId: string, item: ImportableItem }>(ref)
  if (payload.providerId !== providerId) throw createError({ statusCode: 400, statusMessage: 'Provider mismatch' })

  const image = await getImportProvider(providerId).fetchThumbnail(user.id, payload.item)
  if (!image) throw createError({ statusCode: 404, statusMessage: 'No thumbnail' })

  setResponseHeader(event, 'Content-Type', image.type || 'image/jpeg')
  setResponseHeader(event, 'Cache-Control', 'private, max-age=1800')
  return new Uint8Array(await image.arrayBuffer())
})
