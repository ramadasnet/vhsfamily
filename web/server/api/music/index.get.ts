/** Music for films: the app's own tracks and the member's uploads. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    return listMusic(user, family)
})
