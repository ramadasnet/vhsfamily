import type { TimelineEntry } from '../types'

export interface TimelineMonth {
  timestamp: number
  albums: Map<string, { name: string, entries: TimelineEntry[] }>
}

/** Group timeline entries by year-month in the viewer's local timezone. */
export function groupTimelineByMonth(entries: readonly TimelineEntry[]): Map<string, TimelineMonth> {
  const periods = new Map<string, TimelineMonth>()
  for (const entry of entries) {
    const recorded = new Date(entry.timestamp)
    const key = `${recorded.getFullYear()}-${String(recorded.getMonth() + 1).padStart(2, '0')}`
    let month = periods.get(key)
    if (!month) {
      month = { timestamp: entry.timestamp, albums: new Map() }
      periods.set(key, month)
    }
    let album = month.albums.get(entry.albumId)
    if (!album) {
      album = { name: entry.albumName, entries: [] }
      month.albums.set(entry.albumId, album)
    }
    if (entry.media) album.entries.push(entry)
  }
  return periods
}
