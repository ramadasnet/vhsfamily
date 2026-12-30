import {isLocale, localeCookie, matchLocale, negotiateLocale} from "../../../../../shared/i18n"

/** Starts a cloud film of an album. Repeating a request with the same `requestKey` returns the same film. */
export default defineEventHandler(async (event) => {
    const {user, family} = await requireUser(event)
    const request = await readValidatedBody(event, highlightRequest.parse)
    const locale = isLocale(user.locale) ? user.locale : (matchLocale(getCookie(event, localeCookie)) ?? negotiateLocale(getRequestHeader(event, "accept-language")))
    const job = await startHighlight(user, family, getRouterParam(event, "id")!, request, locale)
    setResponseStatus(event, 202)
    return highlightDTO(job)
})
