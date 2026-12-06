import { and, eq, gt, isNotNull, isNull, like, lt, lte, or } from 'drizzle-orm'
import type { CityLocation, GeocodingProvider } from '~~/shared/types'

const providers = ['locationiq', 'geoapify'] as const
const lifetime = 48 * 60 * 60 * 1000
const interval = 1_100
const cityTypes = ['city', 'town', 'village']

type Address = { city?: string, town?: string, village?: string, state?: string, country?: string }
type LocationIQResult = { address?: Address, type?: string, display_place?: string, lat?: string, lon?: string }
type GeoapifyResult = Address & { result_type?: string, name?: string, lat?: number, lon?: number }
type Coordinates = { latitude?: number | null, longitude?: number | null }

function cityName(address?: Address, city = address?.city || address?.town || address?.village) {
  if (!city) return null
  return [...new Set([city, address?.state, address?.country].filter(Boolean))].join(', ')
}

export function mediaLocationValues(metadata: Coordinates, fallback?: CityLocation | null) {
  if (metadata.latitude != null && metadata.longitude != null) {
    return { latitude: metadata.latitude, longitude: metadata.longitude, locationName: null, locationProvider: null }
  }
  return {
    latitude: fallback?.latitude ?? null,
    longitude: fallback?.longitude ?? null,
    locationName: fallback?.name ?? null,
    locationProvider: fallback?.provider ?? null,
  }
}

function cityResult(provider: GeocodingProvider, name: string | null, lat: string | number | undefined, lon: string | number | undefined) {
  if (!name || lat == null || lon == null || lat === '' || lon === '') return []
  const latitude = Number(lat)
  const longitude = Number(lon)
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? [{ name, latitude, longitude, provider }] : []
}

export function parseCitySuggestions(provider: GeocodingProvider, data: unknown): CityLocation[] {
  if (provider === 'locationiq') {
    return (Array.isArray(data) ? data as LocationIQResult[] : [])
      .filter(row => cityTypes.includes(row?.type ?? ''))
      .flatMap(row => cityResult(provider, cityName(row.address, row.display_place), row.lat, row.lon))
  }
  const rows = (data as { results?: GeoapifyResult[] } | null)?.results
  return (Array.isArray(rows) ? rows : [])
    .filter(row => cityTypes.includes(row?.result_type ?? ''))
    .flatMap(row => cityResult(provider, cityName(row, row.city || row.town || row.village || row.name), row.lat, row.lon))
}

export function parseReverseCity(provider: GeocodingProvider, data: unknown) {
  if (provider === 'locationiq') return cityName((data as LocationIQResult | null)?.address)
  const rows = (data as { results?: GeoapifyResult[] } | null)?.results
  return Array.isArray(rows) ? cityName(rows[0]) : null
}

function providerKey(provider: GeocodingProvider) {
  return publicRuntimeConfig().geocoding[provider].key.trim()
}

export function cityLookupEnabled() {
  return providers.some(provider => !!providerKey(provider))
}

function language(locale: string | null) {
  return locale === 'pt-BR' ? 'pt' : 'en'
}

// The database gate is shared by Worker isolates and the queue consumer.
async function providerRequest(provider: GeocodingProvider, url: URL) {
  const key = `limit:${provider}`
  const state = tables.geocodingState
  const time = new Date()
  const expiresAt = new Date(time.getTime() + interval)
  const [permit] = await db.insert(state).values({ key, expiresAt })
    .onConflictDoUpdate({ target: state.key, set: { expiresAt }, setWhere: lte(state.expiresAt, time) })
    .returning({ key: state.key })
  if (!permit) return undefined
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3500), redirect: 'manual' })
    if (response.status === 429) {
      const delay = Math.max(60, Number(response.headers.get('retry-after')) || 0)
      await db.update(state).set({ expiresAt: new Date(Date.now() + delay * 1000) }).where(eq(state.key, key))
    }
    if (response.status === 404) return null
    if (!response.ok) return undefined
    return await response.json()
  } catch {
    return undefined
  }
}

export async function searchCities(query: string, locale: string | null): Promise<CityLocation[] | undefined> {
  let searched = false
  for (const provider of providers) {
    const key = providerKey(provider)
    if (!key) continue
    const lang = language(locale)
    const url = provider === 'locationiq'
      ? new URL('https://api.locationiq.com/v1/autocomplete?' + new URLSearchParams({
        key, q: query, tag: 'place:city,place:town,place:village', limit: '5', 'accept-language': lang,
      }))
      : new URL('https://api.geoapify.com/v1/geocode/autocomplete?' + new URLSearchParams({
        apiKey: key, text: query, type: 'city', format: 'json', limit: '5', lang,
      }))
    const data = await providerRequest(provider, url)
    if (data === undefined) continue
    searched = true
    const cities = parseCitySuggestions(provider, data)
    if (cities.length) return cities.slice(0, 5)
  }
  return searched ? [] : undefined
}

async function reverseCity(latitude: number, longitude: number, locale: string | null) {
  const lang = language(locale)
  const lat = latitude.toFixed(3)
  const lon = longitude.toFixed(3)
  const state = tables.geocodingState
  const time = new Date()
  let checked = false
  for (const provider of providers) {
    const key = providerKey(provider)
    if (!key) continue
    const cacheKey = `reverse:${provider}:${lang}:${lat}:${lon}`
    const [cached] = await db.select({ name: state.name }).from(state)
      .where(and(eq(state.key, cacheKey), gt(state.expiresAt, time))).limit(1)
    if (cached) {
      if (cached.name) return { name: cached.name, provider }
      checked = true
      continue
    }
    const url = provider === 'locationiq'
      ? new URL('https://us1.locationiq.com/v1/reverse?' + new URLSearchParams({
        key, lat, lon, zoom: '10', format: 'json', 'accept-language': lang,
      }))
      : new URL('https://api.geoapify.com/v1/geocode/reverse?' + new URLSearchParams({
        apiKey: key, lat, lon, type: 'city', format: 'json', lang,
      }))
    const data = await providerRequest(provider, url)
    if (data === undefined) continue
    const name = parseReverseCity(provider, data)
    const expiresAt = new Date(time.getTime() + lifetime)
    await db.delete(state).where(and(like(state.key, 'reverse:%'), lt(state.expiresAt, time)))
    await db.insert(state).values({ key: cacheKey, name, expiresAt })
      .onConflictDoUpdate({ target: state.key, set: { name, expiresAt } })
    if (name) return { name, provider }
    checked = true
  }
  return checked ? null : undefined
}

export async function backfillMediaCities(familyId: string, locale: string | null, filter: { id?: string, albumId?: string } = {}) {
  if (!cityLookupEnabled()) return
  const v = tables.videos
  const rows = await db.select({ id: v.id, latitude: v.latitude, longitude: v.longitude }).from(v)
    .where(and(
      eq(v.familyId, familyId),
      eq(v.status, 'ready'),
      filter.id ? eq(v.id, filter.id) : undefined,
      filter.albumId ? eq(v.albumId, filter.albumId) : undefined,
      isNotNull(v.latitude),
      isNotNull(v.longitude),
      isNull(v.locationName),
      or(isNull(v.locationCheckedAt), lt(v.locationCheckedAt, new Date(Date.now() - lifetime))),
    )).limit(5)
  for (const row of rows) {
    if (row.latitude == null || row.longitude == null) continue
    const result = await reverseCity(row.latitude, row.longitude, locale)
    if (result === undefined) break
    await db.update(v).set({
      locationName: result?.name ?? null,
      locationProvider: result?.provider ?? null,
      locationCheckedAt: new Date(),
    }).where(and(eq(v.id, row.id), isNull(v.locationName)))
  }
}

export async function readFallbackCity(token: string | undefined, familyId: string) {
  if (!token) return null
  const data = await unsealData<{ kind: string, familyId: string, city: CityLocation }>(token)
  if (data?.kind !== 'fallback-city' || data.familyId !== familyId)
    throw createError({ statusCode: 400, statusMessage: 'Invalid city reference' })
  return data.city
}
