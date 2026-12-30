/** Records that the member agreed to the text with this version, and whether AI models may see stills of their films. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    await agreeToHighlights(user, family, await readValidatedBody(event, highlightAgreement.parse))
    return sendNoContent(event)
})
