/** Deletes music the member uploaded. Finished films keep their sound. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    if (getRouterParam(event, "kind") !== "upload") throw createError({statusCode: 404, statusMessage: "Music not found"})
    await deleteMusic(user, family, getRouterParam(event, "id")!)
    return sendNoContent(event)
})
