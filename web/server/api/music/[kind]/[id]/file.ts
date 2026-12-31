/** Streams a track of the app, or the member's own music, to listen to it or to use it in a film made on the phone. */
export default defineEventHandler(async (event) => {
    assertMethod(event, ["GET", "HEAD"])
    const {user, family} = await requireUser(event)
    const kind = getRouterParam(event, "kind")
    const key = kind === "track" || kind === "upload" ? await highlightMusicKey({kind, id: getRouterParam(event, "id")!}, {userId: user.id, familyId: family.id}) : null
    if (!key) throw createError({statusCode: 404, statusMessage: "Music not found"})
    return streamMedia(event, key)
})
