import {eq} from "drizzle-orm"
import {defaultLocale, isLocale, messageLoaders, translate, type MessageKey} from "../../../shared/i18n"
import {legalOperator} from "../../../shared/legal"
import {albums, users, type HighlightJob} from "../../db/schema"
import {emailHtml} from "../email-layout"
import {cleanName} from "../invite-email"
import {mailSender} from "../mail"

/** Tells the member who started a film that it is ready. Never throws: the film is there without the email too. */
export async function emailHighlightReady(job: HighlightJob): Promise<void> {
    try {
        const send = mailSender()
        if (!send || !job.requestedById || !job.albumId || !job.expiresAt) return
        const [[user], [album]] = await Promise.all([
            db.select({email: users.email}).from(users).where(eq(users.id, job.requestedById)).limit(1),
            db.select({name: albums.name}).from(albums).where(eq(albums.id, job.albumId)).limit(1)
        ])
        if (!user?.email || !album) return
        const locale = isLocale(job.locale) ? job.locale : defaultLocale
        const messages = await messageLoaders[locale]()
        const params = {album: cleanName(album.name), date: new Intl.DateTimeFormat(locale, {dateStyle: "long", timeZone: "UTC"}).format(job.expiresAt)}
        const text = (key: keyof typeof messages.highlightEmail) => translate(messages, locale, `highlightEmail.${key}` as MessageKey, params)
        const {mailFrom, public: {siteUrl}} = publicRuntimeConfig()
        const url = `${siteUrl.replace(/\/$/, "")}/albums/${job.albumId}`
        await send({
            from: {name: "VHS Family", email: mailFrom}, to: user.email, replyTo: legalOperator.contactEmail, subject: text("subject"),
            text: [text("heading"), text("intro"), `${text("button")}:\n${url}`, text("expires"), text("footer"), "VHS Family"].join("\n\n") + "\n",
            html: emailHtml({locale, title: text("subject"), heading: text("heading"), intro: text("intro"), button: text("button"), url, openLink: text("openLink"), note: text("expires"), footer: text("footer")})
        })
    } catch (error) {
        console.warn(`[highlights] ${job.id} ready email failed: ${(error as {code?: string})?.code ?? (error as Error)?.name}`)
    }
}
