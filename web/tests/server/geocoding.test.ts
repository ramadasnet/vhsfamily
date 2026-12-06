import { Database } from 'bun:sqlite'
import { expect, spyOn, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { migrate } from 'drizzle-orm/bun-sqlite/migrator'
import * as tables from '../../server/db/schema'
import { backfillMediaCities, parseCitySuggestions, parseReverseCity, searchCities } from '../../server/utils/geocoding'

test('location results use city-level names and exclude streets from suggestions', () => {
  expect(parseReverseCity('locationiq', { address: { village: 'Tisbury', road: 'Main Street', country: 'UK' } })).toBe('Tisbury, UK')
  expect(parseReverseCity('geoapify', { results: [{ city: 'Paris', state: 'Île-de-France', country: 'France', street: 'Rue de Rivoli' }] }))
    .toBe('Paris, Île-de-France, France')
  expect(parseCitySuggestions('locationiq', [
    { type: 'house', display_place: 'Main Street', lat: '1', lon: '2' },
    { type: 'city', display_place: 'Quito', address: { country: 'Ecuador' }, lat: '-0.2', lon: '-78.5' },
  ])).toEqual([{ name: 'Quito, Ecuador', latitude: -0.2, longitude: -78.5, provider: 'locationiq' }])
})

test('LocationIQ redirects and rate limits fall back to Geoapify and rounded GPS reuses a result', async () => {
  const sqlite = new Database(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON')
  const db = drizzle(sqlite, { schema: tables, casing: 'snake_case' })
  migrate(db, { migrationsFolder: 'server/db/migrations/sqlite' })
  const globals = globalThis as Record<string, unknown>
  const previous = { db: globals.db, tables: globals.tables, publicRuntimeConfig: globals.publicRuntimeConfig }
  const settings = { geocoding: { locationiq: { key: 'test-primary' }, geoapify: { key: 'test-fallback' } } }
  Object.assign(globals, { db, tables, publicRuntimeConfig: () => settings })
  const requests: URL[] = []
  const fetchMock = spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
    if (options?.redirect !== 'manual') throw new TypeError('Expected a Worker-compatible request that does not follow redirects')
    const url = new URL(String(input))
    requests.push(url)
    if (url.hostname === 'api.locationiq.com') return Response.redirect('https://example.com/', 302)
    if (url.hostname.endsWith('.locationiq.com')) return new Response(null, { status: 429 })
    return Response.json({ results: [{ result_type: 'city', city: 'Recife', country: 'Brasil', lat: -8.05, lon: -34.9 }] })
  })
  try {
    const city = { name: 'Recife, Brasil', latitude: -8.05, longitude: -34.9, provider: 'geoapify' }
    expect(await searchCities('Recife', 'pt-BR')).toEqual([city])
    expect(requests.map(url => url.hostname)).toEqual(['api.locationiq.com', 'api.geoapify.com'])
    expect(requests[1]?.searchParams.get('lang')).toBe('pt')

    await db.delete(tables.geocodingState)
    requests.length = 0
    for (const familyId of ['f', 'other']) {
      await db.insert(tables.families).values({ id: familyId, name: familyId })
      await db.insert(tables.users).values({ id: `${familyId}-user`, familyId, name: familyId })
      await db.insert(tables.albums).values({ id: `${familyId}-album`, familyId, createdById: `${familyId}-user`, name: familyId })
    }
    await db.insert(tables.videos).values([
      { id: 'a', familyId: 'f', albumId: 'f-album', uploadedById: 'f-user', title: 'A', objectKey: 'a', status: 'ready', latitude: -8.0501, longitude: -34.9 },
      { id: 'b', familyId: 'f', albumId: 'f-album', uploadedById: 'f-user', title: 'B', objectKey: 'b', status: 'ready', latitude: -8.0502, longitude: -34.9 },
      { id: 'c', familyId: 'other', albumId: 'other-album', uploadedById: 'other-user', title: 'C', objectKey: 'c', status: 'ready', latitude: -8.0502, longitude: -34.9 },
    ])
    await backfillMediaCities('f', 'pt-BR')
    expect(requests.map(url => url.hostname)).toEqual(['us1.locationiq.com', 'api.geoapify.com'])
    expect(requests[1]?.searchParams.get('lat')).toBe('-8.050')
    expect(await db.select({ id: tables.videos.id, name: tables.videos.locationName, provider: tables.videos.locationProvider }).from(tables.videos).orderBy(tables.videos.id))
      .toEqual([
        { id: 'a', name: city.name, provider: 'geoapify' },
        { id: 'b', name: city.name, provider: 'geoapify' },
        { id: 'c', name: null, provider: null },
      ])
    settings.geocoding = { locationiq: { key: '' }, geoapify: { key: '' } }
    expect(await searchCities('Recife', null)).toBeUndefined()
    expect(requests).toHaveLength(2)
  } finally {
    Object.assign(globals, previous)
    fetchMock.mockRestore()
    sqlite.close()
  }
})
