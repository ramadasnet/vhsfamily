/**
 * (Re)generate the AI cover for an album via the configured AI provider. Runs synchronously;
 * image models typically answer in 10-40s so the client shows a spinner.
 * `body.auto` marks background calls that may only use the included allowance.
 */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const id = getRouterParam(event, "id")!
    await requireAlbumRow(family.id, id)

    const body = (await readBody(event).catch(() => null)) as {auto?: boolean} | null
    await generateAlbumCover(id, family, user.id, {auto: body?.auto === true})
    return getAlbum(family.id, id)
})
