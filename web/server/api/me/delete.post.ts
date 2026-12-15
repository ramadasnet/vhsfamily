// Nitro's Cloudflare adapter does not forward DELETE request bodies.
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const body = await readBody<{confirmation?: string; deleteFamily?: boolean}>(event)
    if (body?.confirmation !== "DELETE") throw createError({statusCode: 400, statusMessage: "Account deletion confirmation does not match"})
    if (typeof body.deleteFamily !== "boolean") throw createError({statusCode: 400, statusMessage: "Account deletion scope must be confirmed"})
    await deleteOwnAccount(user, family, body.deleteFamily)
    await clearUserSession(event)
    return sendNoContent(event)
})
