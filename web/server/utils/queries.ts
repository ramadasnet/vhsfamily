import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { AlbumDTO, VideoDTO } from '~~/shared/types'

/**
 * Loads ready videos (or photos, with `mediaType`) for a family (optionally filtered by album) enriched with
 * album name, uploader name and the current user's watch progress.
 */
export async function listVideos(
  familyId: string,
  userId: string,
  opts: { albumId?: string, ids?: string[], limit?: number, includeUploading?: boolean, mediaType?: 'video' | 'photo' } = {},
): Promise<VideoDTO[]> {
  const conditions = [eq(tables.videos.familyId, familyId)]
  if (!opts.includeUploading) conditions.push(eq(tables.videos.status, 'ready'))
  if (opts.albumId) conditions.push(eq(tables.videos.albumId, opts.albumId))
  // Lookups by id return either kind; lists default to videos.
  if (!opts.ids || opts.mediaType) conditions.push(eq(tables.videos.mediaType, opts.mediaType ?? 'video'))
  if (opts.ids) {
    if (opts.ids.length === 0) return []
    conditions.push(inArray(tables.videos.id, opts.ids))
  }

  const query = db
    .select({
      video: tables.videos,
      albumName: tables.albums.name,
      uploadedByName: tables.users.name,
      progress: tables.watchProgress,
    })
    .from(tables.videos)
    .innerJoin(tables.albums, eq(tables.albums.id, tables.videos.albumId))
    .innerJoin(tables.users, eq(tables.users.id, tables.videos.uploadedById))
    .leftJoin(
      tables.watchProgress,
      and(eq(tables.watchProgress.videoId, tables.videos.id), eq(tables.watchProgress.userId, userId)),
    )
    .where(and(...conditions))
    .orderBy(desc(sql`coalesce(${tables.videos.recordedAt}, ${tables.videos.createdAt})`), desc(tables.videos.createdAt))

  const rows = opts.limit ? await query.limit(opts.limit) : await query
  return rows.map(r => toVideoDTO(r.video, { albumName: r.albumName, uploadedByName: r.uploadedByName, progress: r.progress }))
}

export async function getVideo(familyId: string, userId: string, videoId: string): Promise<VideoDTO> {
  const [video] = await listVideos(familyId, userId, { ids: [videoId], includeUploading: true })
  if (!video) throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  return video
}

/** Ready-video counts per album for a family. */
async function albumVideoCounts(familyId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ albumId: tables.videos.albumId, n: count() })
    .from(tables.videos)
    .where(and(eq(tables.videos.familyId, familyId), eq(tables.videos.status, 'ready'), eq(tables.videos.mediaType, 'video')))
    .groupBy(tables.videos.albumId)
  return new Map(rows.map(r => [r.albumId, Number(r.n)]))
}

export async function listAlbums(familyId: string): Promise<AlbumDTO[]> {
  const [rows, counts] = await Promise.all([
    db.select().from(tables.albums).where(eq(tables.albums.familyId, familyId)).orderBy(desc(tables.albums.updatedAt)),
    albumVideoCounts(familyId),
  ])
  return rows.map(a => toAlbumDTO(a, counts.get(a.id) ?? 0))
}

export async function getAlbum(familyId: string, albumId: string): Promise<AlbumDTO> {
  const [album, counts] = await Promise.all([requireAlbumRow(familyId, albumId), albumVideoCounts(familyId)])
  return toAlbumDTO(album, counts.get(album.id) ?? 0)
}

export async function requireAlbumRow(familyId: string, albumId: string) {
  const [album] = await db
    .select()
    .from(tables.albums)
    .where(and(eq(tables.albums.id, albumId), eq(tables.albums.familyId, familyId)))
    .limit(1)
  if (!album) throw createError({ statusCode: 404, statusMessage: 'Album not found' })
  return album
}

export async function requireVideoRow(familyId: string, videoId: string) {
  const [video] = await db
    .select()
    .from(tables.videos)
    .where(and(eq(tables.videos.id, videoId), eq(tables.videos.familyId, familyId)))
    .limit(1)
  if (!video) throw createError({ statusCode: 404, statusMessage: 'Video not found' })
  return video
}

export async function touchAlbum(albumId: string) {
  await db.update(tables.albums).set({ updatedAt: now() }).where(eq(tables.albums.id, albumId))
}
