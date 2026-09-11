export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  const [album, videos] = await Promise.all([getAlbum(family.id, id), listVideos(family.id, user.id, { albumId: id })])
  return { album, videos }
})
