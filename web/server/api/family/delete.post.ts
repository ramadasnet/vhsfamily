// Nitro's Cloudflare adapter does not forward DELETE request bodies.
export default defineEventHandler(async (event) => {
    const {family} = await requireOwner(event)
    const body = await readBody<{confirmation?: string}>(event)
    if (body?.confirmation !== family.name) throw createError({statusCode: 400, statusMessage: "Family deletion confirmation does not match"})
    await deleteFamily(family, {keepAccounts: true})
    await clearUserSession(event)
    return sendNoContent(event)
})
