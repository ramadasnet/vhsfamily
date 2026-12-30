/** Withdraws the consent. Films being made are stopped. */
export default defineEventHandler(async (event) => {
    const {user} = await requireUser(event)
    await withdrawFromHighlights(user)
    return sendNoContent(event)
})
