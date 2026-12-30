/** Streams an unsaved cloud highlight film or poster to the member who requested it. */
export default defineEventHandler(async (event) => {
    assertMethod(event, ["GET", "HEAD"])
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    const kind = getRouterParam(event, "kind")
    const key = kind === "film" ? job.filmKey : kind === "poster" ? job.posterKey : null
    if (!key) throw createError({statusCode: 404, statusMessage: "Not found"})
    return streamMedia(event, key)
})
