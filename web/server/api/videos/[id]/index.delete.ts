import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const video = await requireVideoRow(family.id, id)

  await db.delete(tables.watchProgress).where(eq(tables.watchProgress.videoId, id))
  await db.delete(tables.highlightJobs).where(eq(tables.highlightJobs.savedVideoId, id))
  await db.delete(tables.videos).where(eq(tables.videos.id, id))
  await touchAlbum(video.albumId)
  await deleteBlobs([video.objectKey, video.thumbnailKey])

  return sendNoContent(event)
})
