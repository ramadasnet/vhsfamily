import { z } from 'zod'
import type { CitySuggestion } from '~~/shared/types'

const schema = z.object({ q: z.string().trim().min(2).max(100).optional() })

export default defineEventHandler(async (event): Promise<{ enabled: boolean, cities: CitySuggestion[] }> => {
  const { user, family } = await requireUser(event)
  const { q } = await getValidatedQuery(event, schema.parse)
  const enabled = cityLookupEnabled()
  if (!enabled || !q) return { enabled, cities: [] }
  const cities = await searchCities(q, user.locale)
  if (!cities) throw createError({ statusCode: 503, statusMessage: 'City search is temporarily unavailable' })
  return {
    enabled,
    cities: await Promise.all(cities.map(async city => ({
      name: city.name,
      provider: city.provider,
      token: await sealData({ kind: 'fallback-city', familyId: family.id, city }, 24 * 60 * 60_000),
    }))),
  }
})
