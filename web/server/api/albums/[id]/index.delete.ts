import { eq, inArray } from 'drizzle-orm'

/** Deletes an album together with all its videos and photos (database rows + stored files). */
export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const album = await requireAlbumRow(family.id, id)

  // First, so that nothing is being made of the files deleted below.
  await discardHighlights(eq(tables.highlightJobs.albumId, id))
  const videos = await db.select().from(tables.videos).where(eq(tables.videos.albumId, id))

  // Explicit deletes (don't rely on FK cascades being enabled on every SQLite driver).
  await db.delete(tables.mediaAnalysis).where(inArray(tables.mediaAnalysis.videoId, db.select({ id: tables.videos.id }).from(tables.videos).where(eq(tables.videos.albumId, id))))
  await db.delete(tables.videos).where(eq(tables.videos.albumId, id))
  await db.delete(tables.aiJobs).where(eq(tables.aiJobs.albumId, id))
  await db
    .delete(tables.importItems)
    .where(inArray(tables.importItems.jobId, db.select({ id: tables.importJobs.id }).from(tables.importJobs).where(eq(tables.importJobs.albumId, id))))
  await db.delete(tables.importJobs).where(eq(tables.importJobs.albumId, id))
  await db.delete(tables.albums).where(eq(tables.albums.id, id))

  await deleteBlobs([album.coverKey, ...videos.flatMap(v => [v.objectKey, v.thumbnailKey])])
  return sendNoContent(event)
})
