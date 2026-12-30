/** Progress of a cloud film, or the finished one. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    return highlightDTO(job)
})
