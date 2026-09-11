/**
 * (Re)generate the AI cover for an album via OpenRouter. Runs synchronously;
 * image models typically answer in 10–40s so the client shows a spinner.
 */
export default defineEventHandler(async (event) => {
  const { user, family } = await requireUser(event)
  const id = getRouterParam(event, 'id')!
  await requireAlbumRow(family.id, id)

  await generateAlbumCover(id, family.id, user.id)
  return getAlbum(family.id, id)
})
