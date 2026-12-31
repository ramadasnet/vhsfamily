/** Uploads a member's own music: the file itself is the request body, `title` and `rights=true` go in the query. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const {title} = await getValidatedQuery(event, musicUploadQuery.parse)
    const size = await requireMusicRoom(user, family, Number(getRequestHeader(event, "content-length")))
    const stream = getRequestWebStream(event)
    if (!stream) throw createError({statusCode: 400, statusMessage: "Missing request body"})
    const upload = await saveMusic(user, family, title, await readStreamFully(stream, size))
    setResponseStatus(event, 201)
    return upload
})
