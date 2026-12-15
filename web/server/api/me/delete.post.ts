// Nitro's Cloudflare adapter does not forward DELETE request bodies.
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const body = await readBody<{confirmation?: string}>(event)
    if (body?.confirmation !== "DELETE") throw createError({statusCode: 400, statusMessage: "Account deletion confirmation does not match"})
    await deleteOwnAccount(user, family)
    await clearUserSession(event)
    return sendNoContent(event)
})
