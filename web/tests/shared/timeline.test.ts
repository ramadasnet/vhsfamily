import { describe, expect, test } from 'bun:test'
import type { TimelineEntry } from '../../shared/types'
import { groupTimelineByMonth } from '../../shared/utils/timeline'

function entry(id: string, timestamp: string, albumId = 'a1', albumName = 'Summer'): TimelineEntry {
  return {
    albumId,
    albumName,
    timestamp: Date.parse(timestamp),
    media: {
      id,
      title: `Item ${id}`,
      mediaType: 'photo',
      thumbnailUrl: null,
      location: null,
    },
  }
}

function withTimeZone<T>(tz: string, fn: () => T): T {
  const previous = process.env.TZ
  process.env.TZ = tz
  try {
    return fn()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

describe('groupTimelineByMonth', () => {
  test('groups captures near month boundaries using the viewer local timezone', () => {
    // 2026-08-01T01:30:00Z is July 31 in America/Sao_Paulo (UTC-3), August 1 in UTC.
    // 2026-07-31T22:30:00Z is July 31 in UTC, August 1 in Asia/Tokyo (UTC+9).
    const entries = [
      entry('m1', '2026-08-01T01:30:00Z'),
      entry('m2', '2026-07-31T22:30:00Z'),
    ]

    const saoPaulo = withTimeZone('America/Sao_Paulo', () => groupTimelineByMonth(entries))
    expect([...saoPaulo.keys()]).toEqual(['2026-07'])
    expect(saoPaulo.get('2026-07')?.albums.get('a1')?.entries.map(e => e.media?.id)).toEqual(['m1', 'm2'])

    const utc = withTimeZone('UTC', () => groupTimelineByMonth(entries))
    expect([...utc.keys()]).toEqual(['2026-08', '2026-07'])

    const tokyo = withTimeZone('Asia/Tokyo', () => groupTimelineByMonth(entries))
    expect([...tokyo.keys()]).toEqual(['2026-08'])
    expect(tokyo.get('2026-08')?.albums.get('a1')?.entries.map(e => e.media?.id)).toEqual(['m1', 'm2'])
  })

  test('keeps empty albums in their local month bucket', () => {
    const emptyAlbum: TimelineEntry = {
      albumId: 'empty',
      albumName: 'New Year',
      timestamp: Date.parse('2027-01-01T01:00:00Z'),
      media: null,
    }

    const saoPaulo = withTimeZone('America/Sao_Paulo', () => groupTimelineByMonth([emptyAlbum]))
    expect([...saoPaulo.keys()]).toEqual(['2026-12'])
    expect(saoPaulo.get('2026-12')?.albums.get('empty')).toEqual({ name: 'New Year', entries: [] })
  })
})
