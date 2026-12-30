/** The member's cloud films of an album, and whether they can make another one. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    return listHighlights(user, family, getRouterParam(event, "id")!)
})
