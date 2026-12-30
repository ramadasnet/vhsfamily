import {Database, type SQLQueryBindings} from "bun:sqlite"
import {afterAll, beforeEach, expect, spyOn, test} from "bun:test"
import {eq} from "drizzle-orm"
import {drizzle, type AsyncRemoteCallback} from "drizzle-orm/sqlite-proxy"
import {createError, defineEventHandler, type H3Event} from "h3"
import {migrateLocalDb} from "../../server/db/local"
import * as tables from "../../server/db/schema"
import {toInviteDTO} from "../../server/utils/dto"
import {inviteEmailLimits, renderInviteEmail, sendInviteEmail} from "../../server/utils/invite-email"
import * as mail from "../../server/utils/mail"
import type {CreatedInviteDTO} from "../../shared/types"

const sqlite = new Database(":memory:")
sqlite.exec("PRAGMA foreign_keys = ON")
migrateLocalDb(sqlite)
const query: AsyncRemoteCallback = async (sql, params, method) => {
    const statement = sqlite.query(sql)
    if (method === "run") {
        statement.run(...(params as SQLQueryBindings[]))
        return {rows: []}
    }
    const rows = statement.values(...(params as SQLQueryBindings[]))
    return {rows: method === "get" ? rows[0]! : rows}
}
const db = drizzle(query, async () => [], {schema: tables, casing: "snake_case"})

let sent: mail.MailMessage[] = []
/** Null: this server can't send email. */
let send: ((message: mail.MailMessage) => Promise<unknown>) | null
const mailSender = spyOn(mail, "mailSender").mockImplementation(() => send)
const errors = spyOn(console, "error").mockImplementation(() => {})

let user = {id: "ana", name: "Ana", locale: null as string | null}
let family = {id: "silva", name: "Silva", deletingAt: null as Date | null}
const globals = globalThis as Record<string, unknown>
const stubs = {
    publicRuntimeConfig: () => ({mailFrom: "invites@vhs.example"}),
    db, tables, createError, defineEventHandler, toInviteDTO, sendInviteEmail,
    newId: () => crypto.randomUUID(),
    newToken: () => crypto.randomUUID(),
    now: () => new Date(),
    requireUser: async () => ({user, family}),
    readValidatedBody: async (event: H3Event, validate: (body: unknown) => unknown) => validate(event.context.body),
    useRuntimeConfig: () => ({public: {siteUrl: "https://vhs.example/"}}),
    setResponseStatus: () => undefined,
    getCookie: (event: H3Event) => event.context.localeCookie,
    getRequestHeader: (event: H3Event) => event.context.language
}
const originals = Object.fromEntries(Object.keys(stubs).map((key) => [key, globals[key]]))
Object.assign(globals, stubs)
const {default: createInvite} = await import("../../server/api/family/invites/index.post")
const invite = (email?: string, language?: string, localeCookie?: string) => createInvite({context: {body: {email}, language, localeCookie}} as unknown as H3Event) as Promise<CreatedInviteDTO>

afterAll(() => {
    Object.assign(globals, originals)
    for (const spy of [mailSender, errors]) spy.mockRestore()
})

beforeEach(async () => {
    sent = []
    send = async (message) => { sent.push(message) }
    errors.mockClear()
    user = {id: "ana", name: "Ana", locale: null}
    family = {id: "silva", name: "Silva", deletingAt: null}
    await db.delete(tables.inviteEmails)
    await db.delete(tables.families)
    await db.insert(tables.families).values([{id: "silva", name: "Silva"}, {id: "costa", name: "Costa"}])
    await db.insert(tables.users).values([{id: "ana", name: "Ana", familyId: "silva"}, {id: "rui", name: "Rui", familyId: "silva"}, {id: "eva", name: "Eva", familyId: "costa"}])
})

test("an address gets the email, and the link comes back either way", async () => {
    const result = await invite("Mom@Example.com")
    expect(result).toMatchObject({email: "mom@example.com", emailStatus: "sent", emailedAt: expect.any(Number)})
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({to: "mom@example.com", from: {email: "invites@vhs.example"}, subject: "Ana invited you to Silva on VHS Family"})
    expect(sent[0]!.html).toContain(`href="${result.url}"`)
    expect(sent[0]!.text).toContain(result.url)
    const [row] = await db.select().from(tables.familyInvites)
    expect(row!.emailedAt).toBeInstanceOf(Date)

    await expect(invite("not an address")).rejects.toThrow("Enter a valid email address")
    expect(await invite("   ")).toMatchObject({email: null, emailStatus: null, emailedAt: null, url: expect.stringContaining("https://vhs.example/invite/")})
    expect(await invite()).toMatchObject({email: null, emailStatus: null, emailedAt: null, url: expect.stringContaining("https://vhs.example/invite/")})
    expect(sent).toHaveLength(1)

    family.deletingAt = new Date()
    await expect(invite("mom@example.com")).rejects.toThrow("This family is being deleted")
    expect(sent).toHaveLength(1)
})

test("a failed or unavailable email keeps the invite, says so, and logs nothing private", async () => {
    send = async () => { throw Object.assign(new Error("mom@example.com refused"), {code: "E_RECIPIENT_PLAN_RESTRICTED"}) }
    const failed = await invite("mom@example.com")
    expect(failed).toMatchObject({emailStatus: "failed", emailedAt: null})
    expect(errors.mock.calls.flat()).toEqual(["[vhs] Invitation email failed: E_RECIPIENT_PLAN_RESTRICTED"])

    send = null
    expect(await invite("mom@example.com")).toMatchObject({emailStatus: "unavailable", emailedAt: null})
    expect((await db.select().from(tables.familyInvites)).map((row) => row.emailedAt)).toEqual([null, null])

    // The failure didn't use up the address: it works once sending does.
    send = async (message) => { sent.push(message) }
    expect((await invite("mom@example.com")).emailStatus).toBe("sent")
})

test("limits hold per address, user and family, also for parallel requests and revoked invites", async () => {
    const same = await Promise.all([invite("mom@example.com"), invite("mom@example.com"), invite("mom@example.com")])
    expect(same.map((result) => result.emailStatus).sort()).toEqual(["limited", "limited", "sent"])
    await db.delete(tables.familyInvites)
    expect((await invite("mom@example.com")).emailStatus).toBe("limited")

    // Neither does deleting the account: the address still counts what it received today.
    await db.insert(tables.users).values({id: "zoe", name: "Zoe", familyId: "costa"})
    await db.insert(tables.inviteEmails).values({id: "by-zoe", userId: "zoe", recipientHash: (await db.select().from(tables.inviteEmails))[0]!.recipientHash})
    await db.delete(tables.users).where(eq(tables.users.id, "zoe"))
    expect(await db.select().from(tables.inviteEmails)).toHaveLength(2)

    // Another family may write to the same address, up to the daily total.
    user = {id: "eva", name: "Eva", locale: null}
    family = {id: "costa", name: "Costa", deletingAt: null}
    expect((await invite("mom@example.com")).emailStatus).toBe("sent")

    user = {id: "ana", name: "Ana", locale: null}
    family = {id: "silva", name: "Silva", deletingAt: null}
    const byAna = await Promise.all(Array.from({length: inviteEmailLimits.perUser}, (_, i) => invite(`a${i}@example.com`)))
    expect(byAna.filter((result) => result.emailStatus === "sent")).toHaveLength(inviteEmailLimits.perUser - 1)
    user = {id: "rui", name: "Rui", locale: null}
    const byRui = await Promise.all(Array.from({length: inviteEmailLimits.perUser + 1}, (_, i) => invite(`r${i}@example.com`)))
    expect(byRui.filter((result) => result.emailStatus === "sent")).toHaveLength(inviteEmailLimits.perUser)

    // A day later everything is allowed again, and the old rows are gone.
    await db.update(tables.inviteEmails).set({createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000)})
    expect((await invite("mom@example.com")).emailStatus).toBe("sent")
    expect(await db.select().from(tables.inviteEmails)).toHaveLength(1)
})

test("names can't inject markup, headers or links, and the email follows the inviter's language", async () => {
    const hostile = await renderInviteEmail({inviterName: "<img src=x>\r\nBcc: a@b.co", familyName: "Win at https://evil.com/x", url: "https://vhs.example/invite/t", expiresAt: new Date("2027-01-06")}, "en")
    expect(hostile.subject).not.toMatch(/[\r\n]/)
    expect(hostile.html).not.toContain("<img")
    expect(hostile.html + hostile.text + hostile.subject).not.toContain("evil.com")
    expect(hostile.text).toContain("January 6, 2027")

    await invite("mom@example.com", "pt-PT,pt;q=0.9")
    expect(sent[0]!.subject).toBe("Ana convidou você para Silva no VHS Family")
    await db.update(tables.inviteEmails).set({createdAt: new Date(0)})
    await invite("mom@example.com", "en-US", "pt-BR")
    expect(sent[1]!.subject).toBe("Ana convidou você para Silva no VHS Family")
    await db.update(tables.inviteEmails).set({createdAt: new Date(0)})
    user.locale = "en"
    await invite("mom@example.com", "pt-PT", "pt-BR")
    expect(sent[2]!.subject).toContain("invited you")
})
