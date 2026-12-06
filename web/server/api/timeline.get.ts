import { and, desc, eq, sql } from 'drizzle-orm'
import type { TimelineEntry } from '~~/shared/types'

/** List the family's ready media, including empty albums as entries of their own. */
export default defineEventHandler(async (event): Promise<TimelineEntry[]> => {
  const { user, family } = await requireUser(event)
  const { albums, videos } = tables
  const timestamp = sql<number>`coalesce(${videos.recordedAt}, ${videos.createdAt}, ${albums.createdAt})`
  const rows = await db.select({
    albumId: albums.id,
    albumName: albums.name,
    timestamp,
    media: {
      id: videos.id,
      title: videos.title,
      mediaType: videos.mediaType,
      thumbnailKey: videos.thumbnailKey,
      updatedAt: videos.updatedAt,
      latitude: videos.latitude,
      longitude: videos.longitude,
      locationName: videos.locationName,
      locationProvider: videos.locationProvider,
    },
  })
    .from(albums)
    .leftJoin(videos, and(eq(videos.albumId, albums.id), eq(videos.familyId, family.id), eq(videos.status, 'ready')))
    .where(eq(albums.familyId, family.id))
    .orderBy(desc(timestamp), albums.id, videos.id)

  if (rows.some(({ media }) => media?.latitude != null && media.longitude != null && !media.locationName))
    event.waitUntil(backfillMediaCities(family.id, user.locale).catch(() => {}))

  return rows.map(({ media, ...entry }) => ({
    ...entry,
    media: media && {
      id: media.id,
      title: media.title,
      mediaType: media.mediaType,
      thumbnailUrl: mediaUrl(media.thumbnailKey, media.updatedAt),
      location: toMediaLocation(media.latitude, media.longitude, media.locationName, media.locationProvider),
    },
  }))
})
