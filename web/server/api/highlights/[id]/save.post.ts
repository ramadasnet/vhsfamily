/** Saves a finished film to its album, where it is a normal video for the whole family. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const job = await requireHighlight(user, family, getRouterParam(event, "id")!)
    return getVideo(family.id, user.id, await saveHighlight(job, user))
})
