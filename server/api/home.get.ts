import type { HomeFeed } from '~~/shared/types'

/** Data for the Netflix-style home screen. */
export default defineEventHandler(async (event): Promise<HomeFeed> => {
  const { user, family } = await requireUser(event)

  const [videos, albums] = await Promise.all([listVideos(family.id, user.id), listAlbums(family.id)])

  const continueWatching = videos
    .filter(v => v.progress && !v.progress.completed && v.progress.positionSec > 5)
    .slice(0, 12)

  const recentlyAdded = [...videos].sort((a, b) => b.createdAt - a.createdAt).slice(0, 12)

  const byAlbum = new Map<string, typeof videos>()
  for (const v of videos) {
    const list = byAlbum.get(v.albumId) ?? []
    list.push(v)
    byAlbum.set(v.albumId, list)
  }

  const featured = continueWatching[0] ?? recentlyAdded[0] ?? null

  return {
    featured,
    continueWatching,
    recentlyAdded,
    albums: albums.map(a => ({ ...a, videos: byAlbum.get(a.id) ?? [] })),
  }
})
