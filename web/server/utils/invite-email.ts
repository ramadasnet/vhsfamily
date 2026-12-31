import {createHash} from "node:crypto"
import {eq, lt, sql} from "drizzle-orm"
import {defaultLocale, messageLoaders, translate, type Locale, type MessageKey} from "../../shared/i18n"
import {legalOperator} from "../../shared/legal"
import type {InviteEmailStatus} from "../../shared/types"
import type {FamilyInvite} from "../db/schema"
import {mailSender} from "./mail"
import {emailHtml} from "./email-layout"

const DAY_MS = 24 * 60 * 60 * 1000
/** Invitation emails allowed per day, and how soon a family can email the same address again. */
export const inviteEmailLimits = {perUser: 20, perFamily: 40, perRecipient: 3, repeatMs: 10 * 60 * 1000}

/**
 * Makes a user-chosen name safe for an email a stranger receives: one line without control or
 * direction-changing characters, of limited length, and with nothing mail apps would turn into a link.
 */
export function cleanName(name: string) {
    const line = name
        .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202A-\u202E\u2066-\u2069]+/gu, " ")
        .replace(/:\/\//g, " ")
        .replace(/\.(?=\S)/g, ". ")
        .replace(/\s+/g, " ")
        .trim()
    return [...line].slice(0, 60).join("")
}

/** Builds the subject and the HTML and plain-text bodies of an invitation. */
export async function renderInviteEmail(invite: {inviterName: string; familyName: string; url: string; expiresAt: Date}, locale: Locale) {
    const messages = await messageLoaders[locale]()
    const params = {
        name: cleanName(invite.inviterName) || messages.inviteEmail.someone,
        family: cleanName(invite.familyName) || messages.inviteEmail.aFamily,
        date: new Intl.DateTimeFormat(locale, {dateStyle: "long", timeZone: "UTC"}).format(invite.expiresAt)
    }
    const text = (key: keyof typeof messages.inviteEmail) => translate(messages, locale, `inviteEmail.${key}` as MessageKey, params)
    return {
        subject: text("subject"),
        text: [text("heading"), text("intro"), `${text("button")}:\n${invite.url}`, text("expires"), text("ignore"), "VHS Family"].join("\n\n") + "\n",
        html: emailHtml({locale, title: text("subject"), heading: text("heading"), intro: text("intro"), button: text("button"), url: invite.url, openLink: text("openLink"), note: text("expires"), footer: text("ignore")})
    }
}

/** Counts an email against the sending limits in one statement, so parallel requests can't pass them. Returns its id, or null. */
async function reserveInviteEmail(invite: FamilyInvite & {email: string}) {
    const log = tables.inviteEmails
    const time = Date.now()
    const since = time - DAY_MS
    await db.delete(log).where(lt(log.createdAt, new Date(since)))
    const hash = createHash("sha256").update(invite.email).digest("hex")
    const id = newId()
    const rows = await db.values(sql`
        insert into ${log} (id, user_id, family_id, recipient_hash, created_at)
        select ${id}, ${invite.invitedById}, ${invite.familyId}, ${hash}, ${time}
        where (select count(*) from ${log} where user_id = ${invite.invitedById} and created_at > ${since}) < ${inviteEmailLimits.perUser}
          and (select count(*) from ${log} where family_id = ${invite.familyId} and created_at > ${since}) < ${inviteEmailLimits.perFamily}
          and (select count(*) from ${log} where recipient_hash = ${hash} and created_at > ${since}) < ${inviteEmailLimits.perRecipient}
          and not exists (select 1 from ${log} where recipient_hash = ${hash} and family_id = ${invite.familyId} and created_at > ${time - inviteEmailLimits.repeatMs})
        returning id
    `)
    return rows.length ? id : null
}

/**
 * Emails a saved invite to its address and marks it as emailed. Never throws: the link works without the email,
 * so problems only change the returned status. Logs carry no address, name or token.
 */
export async function sendInviteEmail(invite: FamilyInvite & {email: string}, details: {inviterName: string; familyName: string; url: string}, locale: Locale = defaultLocale): Promise<InviteEmailStatus> {
    let reserved: string | null = null
    try {
        const send = mailSender()
        if (!send) return "unavailable"
        reserved = await reserveInviteEmail(invite)
        if (!reserved) return "limited"
        const message = await renderInviteEmail({...details, expiresAt: invite.expiresAt}, locale)
        await send({from: {name: "VHS Family", email: publicRuntimeConfig().mailFrom}, to: invite.email, replyTo: legalOperator.contactEmail, ...message})
    } catch (error) {
        console.error(`[vhs] Invitation email failed: ${(error as {code?: string})?.code ?? (error as Error)?.name}`)
        // Nothing went out, so a retry shouldn't count twice.
        if (reserved) await db.delete(tables.inviteEmails).where(eq(tables.inviteEmails.id, reserved)).catch(() => {})
        return "failed"
    }
    await db.update(tables.familyInvites).set({emailedAt: now()}).where(eq(tables.familyInvites.id, invite.id)).catch(() => {
        console.error("[vhs] Could not mark an invite as emailed")
    })
    return "sent"
}
