/** Changes a finished film (moments, order, words, mood, music) and renders it again. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    const edit = await readValidatedBody(event, highlightEdit.parse)
    const edited = await editHighlight(job, family, edit)
    setResponseStatus(event, 202)
    return highlightDTO(edited)
})
