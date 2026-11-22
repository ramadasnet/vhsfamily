export default defineEventHandler(async (event) => {
  const { family } = await requireUser(event)
  return listAlbums(family.id)
})
