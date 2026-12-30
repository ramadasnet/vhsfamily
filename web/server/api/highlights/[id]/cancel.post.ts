/** Stops a film in the making. Stopping a re-edit keeps the film as it was. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    return highlightDTO(await cancelHighlight(job))
})
