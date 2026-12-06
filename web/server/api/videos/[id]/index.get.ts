export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const video = await getVideo(family.id, user.id, id)
  // "Up next": other videos of the same album, newest first, excluding this one.
  const related = (await listVideos(family.id, user.id, { albumId: video.albumId })).filter(v => v.id !== id)
  if (video.location && !video.location.name)
    event.waitUntil(backfillMediaCities(family.id, user.locale, { id }).catch(() => {}))
  return { video, related }
})
