/** Future feature: AI generated short video story for an album. */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  return requestAlbumStory(id, family.id, user.id)
})
