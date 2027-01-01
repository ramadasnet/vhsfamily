import {defaultLocale, negotiateLocale} from "../../../shared/i18n"

/** The wording to agree to, with its version, for the apps: an installed app can't know wording that changed after its release. */
export default defineEventHandler(async (event) => {
    const {family} = await requireUser(event)
    return highlightConsentText(requireCloud(family), negotiateLocale(getRequestHeader(event, "accept-language")) ?? defaultLocale)
})
