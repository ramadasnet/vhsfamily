export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const [album, videos, photos] = await Promise.all([
    getAlbum(family.id, id),
    listVideos(family.id, user.id, { albumId: id }),
    listVideos(family.id, user.id, { albumId: id, mediaType: 'photo' }),
  ])
  if ([...videos, ...photos].some(media => media.location && !media.location.name))
    event.waitUntil(backfillMediaCities(family.id, user.locale, { albumId: id }).catch(() => {}))
  return { album, videos, photos }
})
