import {Database, type SQLQueryBindings} from "bun:sqlite"
import {afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, spyOn, test} from "bun:test"
import {eq} from "drizzle-orm"
import {drizzle} from "drizzle-orm/sqlite-proxy"
import type {H3Event} from "h3"
import {createError} from "h3"
import settings from "../../settings.json"
import {migrateLocalDb} from "../../server/db/local"
import * as tables from "../../server/db/schema"
import {deleteFamily, deleteOwnAccount, ensureFamilyWritable, familyActive} from "../../server/utils/deletion"
import * as budget from "../../server/utils/highlights/budget"
import type {EngineStatus, HighlightMessage, HighlightService} from "../../server/utils/highlights/engine"
import {readAudio} from "../../server/utils/highlights/audio"
import {cloudSettings, requireCloud} from "../../server/utils/highlights/access"
import {highlightConsentText} from "../../server/utils/highlights/consent"
import * as films from "../../server/utils/highlights/films"
import * as music from "../../server/utils/highlights/music"
import {highlightSettings} from "../../server/utils/highlights/settings"
import {stepHighlight} from "../../server/utils/highlights/steps"
import {HIGHLIGHT_TRACKS} from "../../server/utils/highlights/tracks"
import * as mail from "../../server/utils/mail"
import {readStreamFully} from "../../server/utils/streams"
import type {AlbumHighlightsResponse, HighlightConsentText, HighlightDTO, MusicResponse, MusicUploadDTO} from "../../shared/types"
import type {AdminHighlights} from "../../shared/types/admin"
import en from "../../shared/i18n/en"
import ptBR from "../../shared/i18n/pt-BR"
import {effectivePlan, PREMIUM_PROMO_ENDS_AT} from "../../shared/utils/plans"

// The real modules on a real SQLite database, with a fake highlights service, queue, storage and clock.

const sqlite = new Database(":memory:")
sqlite.exec("PRAGMA foreign_keys = ON")
migrateLocalDb(sqlite)
const execute = (sql: string, params: unknown[], method: string) => {
    const statement = sqlite.query(sql)
    const bindings = params as SQLQueryBindings[]
    if (method === "run") {
        statement.run(...bindings)
        return {rows: []}
    }
    const rows = statement.values(...bindings)
    return {rows: method === "get" ? rows[0] as unknown[] : rows}
}
// Like D1: a statement or batch is atomic, and other requests get their turn in between.
const db = drizzle(async (...args) => execute(...args), async (queries) => sqlite.transaction(() => queries.map(({sql, params, method}) => execute(sql, params, method)))(), {schema: tables, casing: "snake_case"})

const START = Date.UTC(2026, 11, 30, 12)
const stored = new Set<string>()
let queue: (HighlightMessage & {at: number})[] = []
let config: typeof settings.highlights
let bound = true

/** What the fake service was asked, and how it misbehaves. */
let calls: {name: string; id?: string; body?: any}[] = []
let answers: (op: string, id: string, attempt: number) => EngineStatus | undefined
let during: ((name: string, id: string) => Promise<unknown> | unknown) | null
let containers: Set<string>
let operations: Map<string, {body: any; write: string; attempt: number}>
let wordsFail = false
let delFailRemaining = 0
let putFails = false
let duringPut: (() => Promise<unknown>) | null = null
let streamed: {key: string; method: string; range?: string}[] = []
const attempts = new Map<string, number>()

const service: HighlightService = {
    async start(film, access) {
        calls.push({name: "start", id: film, body: access})
        await during?.("start", film)
        containers.add(film)
    },
    async run(film, id, body) {
        calls.push({name: String(body.op), id, body})
        attempts.set(film + id, (attempts.get(film + id) ?? 0) + 1)
        operations.set(film + id, {body, write: mediaFolder(film), attempt: attempts.get(film + id)!})
    },
    async status(film, id) {
        const operation = operations.get(film + id)
        if (!operation || !containers.has(film)) return {state: "gone"}
        const {body, attempt} = operation
        await during?.(body.op, id)
        return answers(body.op, id, attempt) ?? {state: "done", cpuSeconds: 1, result: perform(body)}
    },
    async stop(film) {
        calls.push({name: "stop", id: film})
        await during?.("stop", film)
        containers.delete(film)
    },
    async words(request) {
        calls.push({name: `words:${request.want}`, body: request})
        await during?.("words", request.want)
        if (wordsFail) throw new Error("model is overloaded at https://example.com/families/f/secret")
        const usage = {input: 1000, output: 100}
        return request.want === "title" ? {usage, title: "Waves", subtitle: "By the sea"} : {usage, captions: request.stills.map((_, index) => `Caption ${index}`)}
    },
    async judge(request) {
        calls.push({name: "judge", body: request})
        return {usage: {input: 1000, output: 0}, verdicts: request.stills.map((_, index) => index ? {keep: 1, junk: 0} : null)}
    }
}
const mediaFolder = (film: string) => {
    const [jobId, run] = film.split(":")
    const familyId = sqlite.query<{family_id: string}, [string]>("select family_id from highlight_jobs where id = ?").get(jobId!)?.family_id
    return run ? `families/${familyId}/highlights/${jobId}/run-${run}` : `families/${familyId}/highlights/${jobId}`
}

/** The engine's work, in miniature. */
function perform(body: any): unknown {
    if (body.op === "analyze") {
        const moments = body.files.filter((file: any) => !file.key.includes("broken")).map((file: any) => ({source: file.key, kind: file.kind, start: 0, duration: 4, focus: [0.5, 0.5], metrics: {sharp: 1}, hash: "12345678901234567890", recorded_at: null, judged: {}}))
        return {moments, skipped: [], shortlist: moments.map((_: unknown, index: number) => index)}
    }
    if (body.op === "stills") {
        const keys = body.moments.map((_: unknown, index: number) => `${body.output}/still-${index}.jpg`)
        for (const key of keys) stored.add(key)
        return {keys}
    }
    if (body.op === "choose") return {cut: {
        width: 1920, height: 1080, mood: body.mood, title: "", subtitle: "", card: 75, fade: 21, music: null,
        scenes: body.moments.map(({source, kind, start}: any) => ({source, kind, start, frames: 90, focus: [0.5, 0.5], caption: ""}))
    }}
    stored.add(body.output)
    return {video: 30, bytes: 5_000_000}
}

type Handler = (event: H3Event) => Promise<unknown>
const routes: Record<string, Handler> = {}
/** Calls an API route as this user. */
async function call<T = HighlightDTO>(route: string, userId: string, params: Record<string, string> = {}, body?: unknown, extra: {method?: string; headers?: Record<string, string>} = {}): Promise<T> {
    return await routes[route]!({method: extra.method ?? "GET", context: {userId, params, body, headers: extra.headers ?? {}}} as unknown as H3Event) as T
}
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (error) => error.data?.code ?? error.statusCode)

const globals = globalThis as Record<string, any>
const stubs: Record<string, unknown> = {
    db, tables, createError, ensureFamilyWritable, familyActive, effectivePlan, ...films, ...budget, ...music, highlightSettings, requireCloud, highlightConsentText, readStreamFully,
    defineEventHandler: (handler: Handler) => handler,
    now: () => new Date(), newId: () => crypto.randomUUID(),
    cloudSettings, publicRuntimeConfig: () => ({highlights: config, mailFrom: "invites@vhs.example", public: {siteUrl: "https://vhs.example/"}}),
    optionalWorkerBinding: (name: string) => (!bound ? undefined : name === "HIGHLIGHTS" ? service : {send}),
    workerBinding: () => ({send}),
    requireUser: async (event: H3Event) => {
        const [user] = await db.select().from(tables.users).where(eq(tables.users.id, event.context.userId))
        const [family] = await db.select().from(tables.families).where(eq(tables.families.id, user!.familyId))
        return {user, family}
    },
    requireAdmin: async () => {},
    requireAlbumRow: async (familyId: string, id: string) => {
        const [album] = await db.select().from(tables.albums).where(eq(tables.albums.id, id))
        if (album?.familyId !== familyId) throw createError({statusCode: 404})
        return album
    },
    requireVideoRow: async (familyId: string, id: string) => {
        const [video] = await db.select().from(tables.videos).where(eq(tables.videos.id, id))
        if (video?.familyId !== familyId) throw createError({statusCode: 404})
        return video
    },
    assertMethod: (event: H3Event, allowed: string[]) => {
        if (!allowed.includes(event.method)) throw createError({statusCode: 405})
    },
    streamMedia: async (event: H3Event, key: string) => {
        if (!stored.has(key)) throw createError({statusCode: 404, statusMessage: "Not found"})
        const range = (event.context.headers as Record<string, string> | undefined)?.range
        streamed.push({key, method: event.method, range})
        return {key, method: event.method, range}
    },
    getRouterParam: (event: H3Event, name: string) => event.context.params![name],
    readValidatedBody: async (event: H3Event, parse: (body: unknown) => unknown) => parse(event.context.body),
    getValidatedQuery: async (event: H3Event, parse: (query: unknown) => unknown) => parse(event.context.query),
    getRequestWebStream: (event: H3Event) => new Response(event.context.body as Uint8Array<ArrayBuffer>).body,
    setResponseStatus: () => {}, sendNoContent: () => {}, getCookie: () => undefined,
    getRequestHeader: (event: H3Event, name: string) => (event.context.headers as Record<string, string> | undefined)?.[name.toLowerCase()] ?? (name.toLowerCase() === "accept-language" ? "pt-BR,pt;q=0.9" : undefined),
    defaultFamilyName: (name: string) => `${name}'s Family`,
    mediaUrl: (key: string | null) => key && `signed:${key}`,
    mediaKeys: {
        familyPrefix: (id: string) => `families/${id}/`,
        highlight: (family: string, job: string) => `families/${family}/highlights/${job}`,
        highlightRun: (family: string, job: string, run: number) => `families/${family}/highlights/${job}/run-${run}`,
        music: (family: string, id: string, ext: string) => `families/${family}/music/${id}.${ext}`,
        track: (id: string) => `music/${id}.mp3`
    },
    getVideo: async (_family: string, _user: string, id: string) => (await db.select().from(tables.videos).where(eq(tables.videos.id, id)))[0],
    touchAlbum: async () => {}, deleteBlobs: async (keys: (string | null)[]) => keys.forEach((key) => stored.delete(key!)), cancelCreemSubscription: async () => {},
    blob: {
        put: async (key: string) => {
            await duringPut?.()
            stored.add(key)
            if (putFails) throw new Error("R2 answered too late")
        },
        list: async ({prefix}: {prefix: string}) => ({blobs: [...stored].filter((key) => key.startsWith(prefix)).map((pathname) => ({pathname}))}),
        del: async (keys: string | string[]) => {
            if (delFailRemaining > 0) {
                delFailRemaining--
                throw new Error("R2 transient delete failure")
            }
            ;[keys].flat().forEach((key) => stored.delete(key))
        }
    }
}
async function send(message: HighlightMessage, {delaySeconds = 0} = {}) {
    queue.push({...message, at: Date.now() + delaySeconds * 1000})
}
const realTimeout = globalThis.setTimeout
const originals = new Map<string, PropertyDescriptor | undefined>()
let silent: {mockRestore(): void; mock: {calls: unknown[][]}}[] = []
const logged = () => silent.flatMap((spy) => spy.mock.calls.flat()).join("\n")

/** Delivers messages in order until none is left, moving the clock to each. */
async function deliver(most = 5000) {
    while (queue.length && most-- > 0) {
        queue.sort((a, b) => a.at - b.at)
        const message = queue.shift()!
        setSystemTime(Math.max(Date.now(), message.at))
        await stepHighlight(message)
    }
}
const wait = (ms: number) => setSystemTime(Date.now() + ms)
const row = async (id: string) => (await db.select().from(tables.highlightJobs).where(eq(tables.highlightJobs.id, id)))[0]!
const ledger = () => db.select().from(tables.highlightUsage)
const ops = () => calls.filter((item) => !["start", "stop"].includes(item.name)).map((item) => item.name)

let requests = 0
const start = (user = "owner", album = "album", more: Record<string, unknown> = {}) => call("start", user, {id: album}, {requestKey: `request-${++requests}`, mood: "warm", ...more})
const agree = (user: string, ai = true) => call("agree", user, {}, {version: highlightSettings()?.consent.version ?? "", ai})
async function finished(more?: Record<string, unknown>) {
    const film = await start("owner", "album", more)
    await deliver()
    return call("get", "owner", {id: film.id})
}

beforeAll(async () => {
    for (const [key, value] of Object.entries(stubs)) {
        originals.set(key, Object.getOwnPropertyDescriptor(globals, key))
        globals[key] = value
    }
    // Waiting takes no real time: it moves the clock.
    originals.set("setTimeout", Object.getOwnPropertyDescriptor(globals, "setTimeout"))
    globals.setTimeout = ((run: () => void, ms = 0) => realTimeout(() => {
        if (ms) wait(ms)
        run()
    }, 0)) as typeof setTimeout
    const load = async (path: string) => (await import(`../../server/api/${path}`)).default as Handler
    Object.assign(routes, {
        list: await load("albums/[id]/highlights/index.get"), start: await load("albums/[id]/highlights/index.post"), get: await load("highlights/[id]/index.get"),
        media: await load("highlights/[id]/media/[kind]"),
        remove: await load("highlights/[id]/index.delete"), cancel: await load("highlights/[id]/cancel.post"), edit: await load("highlights/[id]/edit.post"), save: await load("highlights/[id]/save.post"),
        offered: await load("highlights/index.get"), consent: await load("highlights/consent.get"), agree: await load("highlights/consent.put"), withdraw: await load("highlights/consent.delete"),
        removeAlbum: await load("albums/[id]/index.delete"), removeVideo: await load("videos/[id]/index.delete"),
        publicMedia: (await import("../../server/routes/media/[...key]")).default as Handler,
        music: await load("music/index.get"), addMusic: await load("music/index.post"), playMusic: await load("music/[kind]/[id]/file"), removeMusic: await load("music/[kind]/[id]/index.delete"),
        admin: await load("internal/admin/highlights.get")
    })
})
afterAll(() => {
    for (const [key, original] of originals) {
        if (original) Object.defineProperty(globals, key, original)
        else delete globals[key]
    }
    setSystemTime()
    sqlite.close()
})
beforeEach(async () => {
    setSystemTime(START)
    config = structuredClone(settings.highlights)
    config.enabled = true
    bound = true
    queue = []
    calls = []
    answers = () => undefined
    during = null
    wordsFail = false
    delFailRemaining = 0
    putFails = false
    duringPut = null
    streamed = []
    containers = new Set()
    operations = new Map()
    attempts.clear()
    stored.clear()
    silent = [spyOn(console, "info"), spyOn(console, "warn"), spyOn(console, "error")].map((spy) => spy.mockImplementation(() => {}))
    await db.delete(tables.families)
    await db.delete(tables.highlightUsage)
    await db.insert(tables.families).values([{id: "fam", name: "Family"}, {id: "other", name: "Other"}])
    await db.insert(tables.users).values([
        {id: "owner", name: "A", role: "owner", familyId: "fam"}, {id: "member", name: "B", role: "member", familyId: "fam"}, {id: "stranger", name: "C", role: "owner", familyId: "other"}
    ])
    for (const [familyId, album, createdById] of [["fam", "album", "owner"], ["fam", "second", "owner"], ["other", "theirs", "stranger"]] as const) {
        await db.insert(tables.albums).values({id: album, familyId, name: "Private name", createdById})
        await db.insert(tables.videos).values(["photo", "video", "broken"].map((name, index) => {
            const objectKey = `families/${familyId}/videos/${album}-${name}`
            stored.add(objectKey)
            return {id: `${album}-${name}`, familyId, albumId: album, title: name, objectKey, uploadedById: createdById, status: "ready" as const, mediaType: name === "photo" ? "photo" as const : "video" as const, width: 1920, height: 1080, recordedAt: new Date(Date.UTC(2024, 6, 1 + index))}
        }))
    }
    for (const user of ["owner", "member", "stranger"]) await agree(user)
})
afterEach(() => silent.forEach((spy) => spy.mockRestore()))

describe("making a film", () => {
    test("goes through every state, writes the words, keeps only the film and its poster, and books the cost", async () => {
        const film = await start()
        expect(film).toMatchObject({state: "queued", progress: 0, portrait: false, filmUrl: null, editsLeft: 0})
        await deliver()
        const done = await call("get", "owner", {id: film.id})
        expect(done).toMatchObject({state: "ready", progress: 1, title: "Waves", subtitle: "By the sea", skipped: 1, error: null, editsLeft: 1, savedVideoId: null})
        expect(done.scenes.map((scene) => scene.mediaId)).toEqual(["album-photo", "album-video"])
        expect(ops()).toEqual(["analyze", "choose", "stills", "words:title", "render", "stills"])
        expect(done.filmUrl).toBe(`/api/highlights/${film.id}/media/film?v=1`)
        expect(done.posterUrl).toBe(`/api/highlights/${film.id}/media/poster?v=1`)
        const savedRow = await row(film.id)
        expect([...stored].filter((key) => key.includes("/highlights/")).sort()).toEqual([savedRow.filmKey!, savedRow.posterKey!].sort())
        expect(containers.size).toBe(0)
        const [run] = await ledger()
        expect(run).toMatchObject({kind: "film", counted: true, reserved: 0})
        // Four operations of one processor second each, 1000 + 100 tokens, and next to no container time.
        expect(run!.cost).toBeGreaterThanOrEqual(4 * 20 + 130)
        // The container may read only what each operation needs, and write only in this run's folder.
        const access = calls.filter((item) => item.name === "start").map((item) => item.body)
        expect(access.every(({write}) => write === `families/fam/highlights/${film.id}/run-1`)).toBe(true)
        expect(access[1].read).toEqual([])
        // Nothing private in the logs.
        expect(logged()).not.toMatch(/Private name|families\/|Waves|signed:/)
    })

    test("measures an album once, and never uses a film as material for the next", async () => {
        config.limit.films = 2
        const first = await finished()
        await call("save", "owner", {id: first.id})
        calls = []
        const second = await finished()
        expect(second.state).toBe("ready")
        expect(ops()).toEqual(["choose", "stills", "words:title", "render", "stills"])
        // A file that couldn't be read gets another chance later.
        await call("remove", "owner", {id: second.id})
        config.limit.films = 3
        wait(2 * 60 * 60_000)
        calls = []
        await finished()
        expect(calls.find((item) => item.name === "analyze")!.body.files).toEqual([{key: "families/fam/videos/album-broken", kind: "video"}])
    })

    test("an album without anything usable fails, and gives the allowance back", async () => {
        answers = (op) => op === "choose" ? {state: "failed", error: "ValueError: no usable moment", cpuSeconds: 1} : undefined
        expect(await finished()).toMatchObject({state: "failed", error: "no_moments"})
        await db.delete(tables.videos).where(eq(tables.videos.albumId, "album"))
        expect(await code(start())).toBe("album_empty")
    })
})

describe("the email about a finished film", () => {
    let sent: mail.MailMessage[]
    let mailSender: {mockRestore(): void}
    let send: () => Promise<unknown>
    beforeEach(async () => {
        sent = []
        send = async () => {}
        mailSender = spyOn(mail, "mailSender").mockImplementation(() => async (message) => {
            sent.push(message)
            await send()
        })
        await db.update(tables.users).set({email: "owner@example.com"}).where(eq(tables.users.id, "owner"))
    })
    afterEach(() => mailSender.mockRestore())

    test("goes to the member who started it, once per version, with the album's name made harmless", async () => {
        await db.update(tables.albums).set({name: "<b>Sea</b> & sun"}).where(eq(tables.albums.id, "album"))
        const film = await finished()
        expect(sent).toHaveLength(1)
        expect(sent[0]).toMatchObject({to: "owner@example.com", from: {email: "invites@vhs.example"}, subject: "Seu filme de <b>Sea</b> & sun está pronto"})
        expect(sent[0]!.html).toContain("https://vhs.example/albums/album")
        expect(sent[0]!.html).not.toContain("<b>Sea")
        expect(sent[0]!.text).toContain("29 de janeiro de 2027")
        await call("edit", "owner", {id: film.id}, {title: "Again"})
        await deliver()
        expect(sent).toHaveLength(2)
    })

    test("isn't sent to a member who left the family while the film was being finished", async () => {
        during = async (name) => {
            if (name === "stop") await db.update(tables.users).set({familyId: "other"}).where(eq(tables.users.id, "owner"))
        }
        const film = await start()
        await deliver()
        expect((await row(film.id)).state).toBe("ready")
        expect(sent).toEqual([])
    })

    test("a film without an address or with a failing mail server is still ready, and nothing private is logged", async () => {
        send = async () => { throw new Error("rejected owner@example.com") }
        expect((await finished()).state).toBe("ready")
        expect(logged()).toContain("ready email failed")
        expect(logged()).not.toMatch(/owner@example|Private name/)
        await db.update(tables.users).set({email: null}).where(eq(tables.users.id, "owner"))
        sent = []
        const film = await start("owner", "second")
        await deliver()
        expect((await call("get", "owner", {id: film.id})).state).toBe("ready")
        expect(sent).toEqual([])
    })
})

describe("without AI", () => {
    test("no model is asked when the member didn't agree to it, or when all are off", async () => {
        config.judge.model = "judge-model"
        config.caption.model = "caption-model"
        await agree("owner", false)
        const plain = await finished()
        expect(plain).toMatchObject({state: "ready", title: "Private name", subtitle: "julho de 2024"})
        expect(ops()).toEqual(["analyze", "choose", "render", "stills"])

        for (const step of ["judge", "caption", "title"] as const) config[step].model = "off"
        await agree("member")
        const film = await start("member")
        await deliver()
        expect((await call("get", "member", {id: film.id})).state).toBe("ready")
        expect(calls.some((item) => item.name.startsWith("words") || item.name === "judge")).toBe(false)
    })

    test("withdrawing consent stops the film before a model sees anything", async () => {
        const film = await start()
        during = async (name) => { if (name === "choose") await call("withdraw", "owner") }
        await deliver()
        expect((await row(film.id)).state).toBe("cancelled")
        expect(calls.some((item) => item.name.startsWith("words"))).toBe(false)
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud).toMatchObject({filmsLeft: 1, consent: {given: false, ai: false}})
        expect(await code(start())).toBe("consent_required")
        // Losing consent right before the AI step still skips the model.
        await agree("owner")
        calls = []
        during = async (name) => { if (name === "choose") await db.delete(tables.highlightConsents) }
        const plain = await finished()
        expect(plain).toMatchObject({state: "ready", title: "Private name"})
        expect(calls.some((item) => item.name.startsWith("words"))).toBe(false)
        // A new wording asks again, and an old one can't be agreed to.
        await agree("owner")
        config.consent.version = "2"
        expect(await code(start())).toBe("consent_required")
        expect(await code(call("agree", "owner", {}, {version: "draft-1", ai: true}))).toBe("consent_outdated")
    })

    test("a model that fails costs the film nothing but its words", async () => {
        wordsFail = true
        expect(await finished()).toMatchObject({state: "ready", title: "Private name"})
        expect(logged()).toContain("title model failed")
        expect(logged()).not.toContain("secret")
    })
})

test("the apps get the wording that belongs to the current version", async () => {
    const read = (language: string) => call<HighlightConsentText>("consent", "owner", {}, undefined, {headers: {"accept-language": language}})
    const words = await read("en-GB,en;q=0.9")
    expect(words).toMatchObject({version: "draft-1+title", people: en.highlights.consent.people, policyUrl: "/privacy", ai: {uses: [en.highlights.consent.aiSteps.title]}})
    expect(words.ai!.details).toContain(en.highlights.consent.aiFacts)
    expect(words.sections[1]!.text).toContain("after 30 days")
    expect(await code(call("agree", "owner", {}, {version: words.version, ai: true}))).toBe("ok")

    // Another AI step changes both; the album's name and dates only go to the models that write.
    Object.assign(config.judge, {model: "judge-model", limit: 40})
    Object.assign(config, {title: {...config.title, model: ""}, draft: {days: 1}})
    const judged = await read("pt-PT")
    expect(judged).toMatchObject({version: "draft-1+judge", people: ptBR.highlights.consent.people, ai: {uses: [ptBR.highlights.consent.aiSteps.judge]}})
    expect(judged.ai!.details).not.toContain(ptBR.highlights.consent.aiFacts)
    expect(judged.sections[1]!.text).toContain("após 1 dia ")

    config.judge.model = ""
    const plain = await read("fr")
    expect(plain).toMatchObject({version: "draft-1", people: en.highlights.consent.people, ai: null})
    expect(JSON.stringify(plain)).not.toMatch(/[{]\w+[}]|highlights\./)
    expect(await code(call("agree", "owner", {}, {version: plain.version, ai: false}))).toBe("ok")

    config.enabled = false
    expect(await code(read("en"))).toBe("highlights_off")
})

test("every AI step uses the model from the settings, and the user's own title is kept", async () => {
    Object.assign(config.judge, {model: "judge-model", limit: 40})
    config.caption.model = "caption-model"
    // Agreeing to AI for titles isn't agreeing to more, so each switched-on step asks again.
    expect(await code(start())).toBe("consent_required")
    expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud.consent).toEqual({version: "draft-1+title+caption+judge", given: false, stored: true, ai: false, steps: ["title", "caption", "judge"]})
    await agree("owner")
    const film = await finished({title: "Our title"})
    expect(film).toMatchObject({state: "ready", title: "Our title"})
    expect(film.scenes.map((scene) => scene.caption)).toEqual(["Caption 0", "Caption 1"])
    expect(ops()).toEqual(["analyze", "choose", "stills", "judge", "choose", "stills", "words:captions", "render", "stills"])
    expect(calls.find((item) => item.name === "judge")!.body.model).toBe("judge-model")
    expect(calls.find((item) => item.name === "words:captions")!.body).toMatchObject({model: "caption-model", language: "Brazilian Portuguese"})
    const chosen = calls.filter((item) => item.name === "choose").at(-1)!.body
    expect(chosen.judgeWeight).toBe(0.5)
    expect(chosen.moments.map((moment: any) => moment.judged)).toEqual([{}, {keep: 1, junk: 0}])
})

describe("failures", () => {
    for (const op of ["analyze", "choose", "stills", "render"]) {
        test(`${op} that fails once, or loses its container, is done again`, async () => {
            answers = (name, _id, attempt) => name === op && attempt === 1 ? {state: "failed", error: "FFmpeg stderr leaked_secret_token /tmp/families/x 'IMG_1.jpg'", cpuSeconds: 1} : undefined
            expect((await finished()).state).toBe("ready")
            expect(logged()).not.toMatch(/IMG_1|families\/|leaked_secret_token/)
            config.limit.films = 2
            await db.delete(tables.mediaAnalysis)
            attempts.clear()
            answers = (name, _id, attempt) => name === op && attempt === 1 ? {state: "gone"} : undefined
            expect((await finished()).state).toBe("ready")
        })
    }

    for (const op of ["analyze", "choose", "render"]) {
        test(`${op} that keeps failing ends the film after three attempts and gives the allowance back, but not the money`, async () => {
            answers = (name) => name === op ? {state: "failed", error: "broken", cpuSeconds: 10} : undefined
            const film = await finished()
            expect(film).toMatchObject({state: "failed", error: "engine", filmUrl: null})
            expect(calls.filter((item) => item.name === op)).toHaveLength(3)
            expect([...stored].some((key) => key.includes("/highlights/"))).toBe(false)
            expect(containers.size).toBe(0)
            const [run] = await ledger()
            expect(run).toMatchObject({counted: false, reserved: 0})
            expect(run!.cost).toBeGreaterThanOrEqual(600)
            expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud.filmsLeft).toBe(1)
        })
    }

    test("a film without a poster is still a film", async () => {
        answers = (_name, id) => id.startsWith("poster") ? {state: "failed", error: "broken", cpuSeconds: 1} : undefined
        expect(await finished()).toMatchObject({state: "ready", posterUrl: null})
    })

    test("media deleted before words stills is left out, and all deleted fails cleanly", async () => {
        const film = await start()
        during = (name) => { if (name === "choose") wait(61_000) }
        await stepHighlight(queue.shift()!)
        during = null
        expect(await row(film.id)).toMatchObject({state: "choosing"})
        expect((await row(film.id)).nextCut!.scenes.map((scene) => scene.mediaId)).toEqual(["album-photo", "album-video"])
        await db.delete(tables.videos).where(eq(tables.videos.id, "album-photo"))
        stored.delete("families/fam/videos/album-photo")
        answers = (op, id) => op === "stills" && id === "words" && calls.at(-1)?.body.moments.some((m: any) => !stored.has(m.source))
            ? {state: "failed", error: "404", cpuSeconds: 1} : undefined
        await deliver()
        const done = await call("get", "owner", {id: film.id})
        expect(done).toMatchObject({state: "ready", title: "Waves"})
        expect(done.scenes.map((scene) => scene.mediaId)).toEqual(["album-video"])
        expect(calls.find((item) => item.name === "stills" && item.id === "words")!.body.moments.map((m: any) => m.source)).toEqual(["families/fam/videos/album-video"])

        // When every chosen item is deleted before words stills, it fails with no_moments and refunds the allowance.
        config.limit.films = 2
        const empty = await start()
        during = (name) => { if (name === "choose") wait(61_000) }
        await stepHighlight(queue.shift()!)
        during = null
        await db.delete(tables.videos).where(eq(tables.videos.id, "album-video"))
        stored.delete("families/fam/videos/album-video")
        await deliver()
        expect(await call("get", "owner", {id: empty.id})).toMatchObject({state: "failed", error: "no_moments"})
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud.filmsLeft).toBe(1)
    })

    test("media deleted mid-words stills recovers on retry, and persistent words stills failure falls back to plain words", async () => {
        const film = await start()
        during = async (name, id) => {
            if (name === "stills" && id === "words" && stored.has("families/fam/videos/album-photo")) {
                await db.delete(tables.videos).where(eq(tables.videos.id, "album-photo"))
                stored.delete("families/fam/videos/album-photo")
            }
        }
        answers = (op, id, attempt) => op === "stills" && id === "words" && attempt === 1 ? {state: "failed", error: "404", cpuSeconds: 1} : undefined
        await deliver()
        const recovered = await call("get", "owner", {id: film.id})
        expect(recovered).toMatchObject({state: "ready", title: "Waves"})
        expect(recovered.scenes.map((scene) => scene.mediaId)).toEqual(["album-video"])

        config.limit.films = 2
        during = null
        answers = (op, id) => op === "stills" && id === "words" ? {state: "failed", error: "404", cpuSeconds: 1} : undefined
        expect(await finished()).toMatchObject({state: "ready", title: "Private name"})
        expect(logged()).toContain("words stills failed")
    })

    test("a lost message is sent again by the sweep, and a repeated one does nothing", async () => {
        const film = await start()
        const [message] = queue
        queue = []
        expect(await films.sweepHighlights()).toEqual({woken: 0, removed: 0})
        wait(5 * 60_000)
        expect((await films.sweepHighlights()).woken).toBe(1)
        await deliver()
        expect((await row(film.id)).state).toBe("ready")
        const before = calls.length
        await stepHighlight(message!)
        expect(calls.slice(before).filter((item) => item.name !== "stop")).toEqual([])
        expect(stored.has((await row(film.id)).filmKey!)).toBe(true)
    })

    test("two deliveries of the same message do the work once", async () => {
        await start()
        const [message] = queue
        queue = []
        await Promise.all([stepHighlight(message!), stepHighlight(message!)])
        await deliver()
        expect(calls.filter((item) => item.name === "render")).toHaveLength(1)
    })

    test("a step that was given up can't change the film any more", async () => {
        const film = await start()
        let raced = false
        during = async (name) => {
            if (name !== "render" || raced) return
            raced = true
            // The sweep woke the film up a second time while this step was still at it.
            const {tick, familyId} = await row(film.id)
            await stepHighlight({jobId: film.id, familyId, tick})
        }
        await deliver()
        expect((await row(film.id)).state).toBe("ready")
        expect(stored.has((await row(film.id)).filmKey!)).toBe(true)
        expect(await ledger()).toHaveLength(1)
    })
})

describe("allowance and money", () => {
    test("parallel requests get one film, and the same request the same one", async () => {
        const results = await Promise.all(Array.from({length: 8}, () => code(start())))
        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        await deliver()
        expect(await code(start())).toBe("highlight_limit")
        expect(await code(start("owner", "second"))).toBe("ok")

        const same = await Promise.all(Array.from({length: 5}, () => start("member", "album", {requestKey: "the-same-request"})))
        expect(new Set(same.map((film) => film.id)).size).toBe(1)
        expect(await ledger()).toHaveLength(3)
        // The next month starts afresh.
        await deliver()
        setSystemTime(Date.UTC(2027, 0, 1, 1))
        expect(await code(start())).toBe("ok")
    })

    test("films per month come from the settings, also given as text", async () => {
        Object.assign(config.limit, {films: "3", concurrent: "1"})
        for (let i = 0; i < 3; i++) expect((await finished()).state).toBe("ready")
        expect(await code(start())).toBe("highlight_limit")
    })

    test("parallel films can't reserve more than the family or the whole service may spend", async () => {
        const albums = Array.from({length: 6}, (_, index) => `extra-${index}`)
        for (const [index, id] of albums.entries()) {
            const familyId = index < 5 ? "fam" : "other"
            const uploader = familyId === "fam" ? "owner" : "stranger"
            await db.insert(tables.albums).values({id, familyId, name: "Extra", createdById: uploader})
            await db.insert(tables.videos).values({id: `${id}-video`, familyId, albumId: id, title: "v", objectKey: `families/${familyId}/videos/${id}`, uploadedById: uploader, status: "ready", mediaType: "video"})
        }
        const results = await Promise.all(albums.slice(0, 5).map((album) => code(start("owner", album))))
        expect(results.toSorted()).toEqual(["highlight_busy", "ok", "ok", "ok", "ok"])
        // Another family has its own share, until the service as a whole is at its limit.
        config.budget.monthly = 2.4
        expect(await code(start("stranger", "extra-5"))).toBe("highlight_busy")
        config.budget.monthly = 2.5
        expect(await code(start("stranger", "extra-5"))).toBe("ok")
        await deliver()
        // Finished films only count for what they really cost.
        expect(await code(start("owner", "album"))).toBe("ok")
        await deliver()
        await db.update(tables.highlightUsage).set({cost: 490_000})
        expect(await code(start("owner", "second"))).toBe("highlight_budget")
        config.budget.monthly = 0
        expect(await code(start("stranger", "theirs"))).toBe("highlight_budget")
    })

    test("a film that takes too long is stopped before it costs more than its limit", async () => {
        config.budget.film = 0.05
        answers = (op) => op === "render" ? {state: "running", progress: 0.1} : undefined
        expect(await finished()).toMatchObject({state: "failed", error: "budget"})
        const [run] = await ledger()
        expect(run!.cost).toBeGreaterThan(45_000)
        expect(run!.cost).toBeLessThanOrEqual(51_000)
        expect(containers.size).toBe(0)
    })

    test("measuring stops at its share of the budget and the film is made of what there is", async () => {
        config.limit.items = 100
        await db.insert(tables.videos).values(Array.from({length: 40}, (_, index) => ({id: `z-${index}`, familyId: "fam", albumId: "album", title: "v", objectKey: `families/fam/videos/z-${index}`, uploadedById: "owner", status: "ready" as const, mediaType: "video" as const})))
        answers = (_op, id) => id === "analyze-album-broken" ? undefined : id.startsWith("analyze") ? {state: "running", progress: 0.5} : undefined
        const film = await finished()
        expect(film.state).toBe("ready")
        expect(film.skipped).toBe(1 + 43 - 24)
        const [run] = await ledger()
        expect(run!.cost).toBeLessThan(0.31 * 1_000_000)
    })

    test("only so many films are made at once, oldest first", async () => {
        config.limit.concurrent = 1
        const first = await start()
        wait(1000)
        const second = await start("member")
        await stepHighlight(queue.pop()!)
        expect((await row(second.id)).state).toBe("queued")
        await deliver()
        expect([(await row(first.id)).state, (await row(second.id)).state]).toEqual(["ready", "ready"])
        const order = calls.filter((item) => item.name === "render").map((item) => item.body.output)
        expect(order[0]).toContain(first.id)
    })
})

describe("who may", () => {
    test("everyone during the launch promo, only paid plans afterwards", async () => {
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud).toMatchObject({available: true, needsPremium: false, filmsLeft: 1})
        const film = await finished()
        setSystemTime(PREMIUM_PROMO_ENDS_AT + 1)
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud).toMatchObject({available: false, needsPremium: true, filmsLeft: 0})
        expect(await code(start())).toBe("premium_required")
        expect(await code(call("edit", "owner", {id: film.id}, {title: "New"}))).toBe("premium_required")
        await db.update(tables.families).set({plan: "premium"}).where(eq(tables.families.id, "fam"))
        expect(await code(start())).toBe("ok")
        // What was made before a plan ended can still be kept.
        await db.update(tables.families).set({plan: "free"}).where(eq(tables.families.id, "fam"))
        await db.update(tables.highlightJobs).set({expiresAt: new Date(Date.now() + 1000)}).where(eq(tables.highlightJobs.id, film.id))
        expect(await code(call("save", "owner", {id: film.id}))).toBe("ok")
    })

    test("a film is only there for the member who started it, until it is saved", async () => {
        const film = await finished()
        for (const user of ["member", "stranger"]) {
            for (const route of ["get", "cancel", "edit", "save", "remove"]) expect(await code(call(route, user, {id: film.id}, {}))).toBe(404)
        }
        expect(await code(start("stranger", "album"))).toBe(404)
        expect(await code(call("list", "stranger", {id: "album"}))).toBe(404)
        expect((await call<AlbumHighlightsResponse>("list", "member", {id: "album"})).films).toEqual([])
        // Nor for someone who has left the family since; the sweep removes it.
        await db.update(tables.users).set({familyId: "other"}).where(eq(tables.users.id, "owner"))
        expect(await code(call("get", "owner", {id: film.id}))).toBe(404)
        await films.sweepHighlights()
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
        expect([...stored].some((key) => key.includes("/highlights/"))).toBe(false)
    })

    test("nothing is possible while the feature is off, set up wrongly or without its service", async () => {
        const off = async () => {
            expect(await code(start())).toBe("highlights_off")
            expect(await code(agree("owner"))).toBe("highlights_off")
            expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud).toEqual({available: false, needsPremium: false, filmsLeft: 0, limits: {films: 0, edits: 0, draftDays: 0}, consent: {version: "", given: false, stored: true, ai: false, steps: []}})
            // The terms and the privacy policy don't mention films either.
            expect(await call<unknown>("offered", "owner")).toEqual({available: false})
            expect(await films.sweepHighlights()).toEqual({woken: 0, removed: 0})
        }
        config.enabled = false
        await off()
        Object.assign(config, {enabled: "true"})
        config.budget.family = "" as unknown as number
        await off()
        config.budget.family = -1
        await off()
        config.budget.family = 2
        config.container.cores = 0
        await off()
        config.container.cores = 1.5
        await off()
        config.container.cores = 4
        bound = false
        await off()
        expect(calls).toEqual([])
        expect(settings.highlights.enabled).toBe(false)
    })
})

describe("re-edit", () => {
    test("changes order, words, mood and moments, once, and replaces the old film only when it worked", async () => {
        const film = await finished()
        const [first, second] = film.scenes
        await expect(call("edit", "owner", {id: film.id}, {})).rejects.toThrow()
        await expect(call("edit", "owner", {id: film.id}, {unknown: true})).rejects.toThrow()
        expect(await code(call("edit", "owner", {id: film.id}, {scenes: [{id: "s9"}]}))).toBe("unknown_scene")
        expect(await code(call("edit", "owner", {id: film.id}, {scenes: [{id: "s1"}, {id: "s1"}]}))).toBe("unknown_scene")
        expect(await code(call("edit", "owner", {id: film.id}, {music: {kind: "track", id: "any"}}))).toBe("music_unavailable")
        calls = []
        const edits = await Promise.all(["A", "B", "C"].map((title) => code(call("edit", "owner", {id: film.id}, {title, mood: "calm", scenes: [{id: second!.id, caption: "Hi"}, {id: first!.id}]}))))
        expect(edits.filter((result) => result === "ok")).toHaveLength(1)
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "queued", title: "Waves", filmUrl: film.filmUrl})
        await deliver()
        const edited = await call("get", "owner", {id: film.id})
        expect(edited).toMatchObject({state: "ready", mood: "calm", editsLeft: 0})
        expect(edited.scenes.map(({id, caption}) => [id, caption])).toEqual([[second!.id, "Hi"], [first!.id, ""]])
        // Nothing is measured, chosen or written again.
        expect(ops()).toEqual(["render", "stills"])
        expect(edited.filmUrl).not.toBe(film.filmUrl)
        expect([...stored].filter((key) => key.includes("/highlights/"))).toHaveLength(2)
        expect(await code(call("edit", "owner", {id: film.id}, {title: "Again"}))).toBe("highlight_limit")
        config.limit.edits = 2
        expect(await code(call("edit", "owner", {id: film.id}, {title: "Again"}))).toBe("ok")
        // Never counts as another film.
        expect((await ledger()).map((run) => run.kind).toSorted()).toEqual(["edit", "edit", "film"])
    })

    test("one that fails or is stopped leaves the film as it was, and can be tried again", async () => {
        const film = await finished()
        answers = (op) => op === "render" ? {state: "failed", error: "broken", cpuSeconds: 1} : undefined
        await call("edit", "owner", {id: film.id}, {title: "New"})
        await deliver()
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "ready", error: "engine", title: "Waves", filmUrl: film.filmUrl, editsLeft: 1})
        await call("edit", "owner", {id: film.id}, {title: "New"})
        expect(await call("cancel", "owner", {id: film.id})).toMatchObject({state: "ready", title: "Waves", filmUrl: film.filmUrl, editsLeft: 1})
        expect(stored.has((await row(film.id)).filmKey!)).toBe(true)
        await deliver()
        expect((await row(film.id)).state).toBe("ready")
    })

    test("skips a moment whose photo was deleted since", async () => {
        const film = await finished()
        await db.delete(tables.videos).where(eq(tables.videos.id, "album-photo"))
        await call("edit", "owner", {id: film.id}, {title: "New"})
        await deliver()
        expect((await call("get", "owner", {id: film.id})).scenes.map((scene) => scene.mediaId)).toEqual(["album-video"])
    })

    test("requires active consent for the current version", async () => {
        const film = await finished()
        await call("withdraw", "owner")
        expect(await code(call("edit", "owner", {id: film.id}, {title: "New"}))).toBe("consent_required")
        expect(await ledger()).toHaveLength(1)
        expect((await row(film.id)).state).toBe("ready")

        await agree("owner")
        config.consent.version = "2"
        expect(await code(call("edit", "owner", {id: film.id}, {title: "New"}))).toBe("consent_required")
        expect(await ledger()).toHaveLength(1)

        await agree("owner")
        expect(await code(call("edit", "owner", {id: film.id}, {title: "New"}))).toBe("ok")
        await deliver()
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "ready", title: "New"})
    })
})

describe("stopping, keeping and deleting", () => {
    for (const op of ["start", "analyze", "choose", "words", "render"]) {
        for (const how of ["cancel", "remove"]) {
            test(`${how} during ${op} leaves no container, file or reservation behind`, async () => {
                const film = await start()
                during = async (name) => {
                    if (name !== op) return
                    during = null
                    await call(how, "owner", {id: film.id})
                }
                await deliver()
                expect((await row(film.id))?.state).toBe(how === "cancel" ? "cancelled" : undefined as never)
                expect(containers.size).toBe(0)
                expect([...stored].some((key) => key.includes("/highlights/"))).toBe(false)
                expect(await ledger()).toMatchObject([{counted: false, reserved: 0}])
                expect(await code(start())).toBe("ok")
            })
        }
    }

    test("saving makes it a normal video, once, which outlives the film", async () => {
        const film = await finished()
        const saved = await Promise.all([1, 2, 3].map(() => call<{id: string; objectKey: string}>("save", "owner", {id: film.id})))
        expect(new Set(saved.map((video) => video.id)).size).toBe(1)
        expect(saved[0]).toMatchObject({title: "Waves", source: "highlights", status: "ready", mediaType: "video", durationSec: 30, sizeBytes: 5_000_000})
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "saved", savedVideoId: saved[0]!.id, editsLeft: 0})
        expect(await code(call("edit", "owner", {id: film.id}, {title: "New"}))).toBe("highlight_not_ready")
        await call("remove", "owner", {id: film.id})
        expect(stored.has(saved[0]!.objectKey)).toBe(true)
        // Deleting a film doesn't give another one.
        expect(await code(start())).toBe("highlight_limit")
    })

    test("an unsaved film expires with its files", async () => {
        const film = await finished()
        wait(29 * 86_400_000)
        expect((await films.sweepHighlights()).removed).toBe(0)
        wait(2 * 86_400_000)
        expect((await films.sweepHighlights()).removed).toBe(1)
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "expired", filmUrl: null, scenes: []})
        expect([...stored].some((key) => key.includes("/highlights/"))).toBe(false)
        expect(await code(call("save", "owner", {id: film.id}))).toBe("highlight_not_ready")
        wait(100 * 86_400_000)
        await films.sweepHighlights()
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
        expect(await ledger()).toEqual([])
    })

    const family = async () => (await db.select().from(tables.families).where(eq(tables.families.id, "fam")))[0]!
    const user = async (id: string) => (await db.select().from(tables.users).where(eq(tables.users.id, id)))[0]!
    const deletions: Record<string, () => Promise<unknown>> = {
        album: () => call("removeAlbum", "member", {id: "album"}),
        family: async () => deleteFamily(await family(), {keepAccounts: true}),
        account: async () => deleteOwnAccount(await user("member"), await family(), false)
    }
    for (const [what, remove] of Object.entries(deletions)) {
        test(`deleting the ${what} removes its films, also one in the making, and keeps the ledger`, async () => {
            const done = await start("member", "album", {title: "Done"})
            await deliver()
            config.limit.films = 2
            const making = await start("member")
            let removeError: unknown
            during = async (name) => {
                if (name !== "render") return
                during = null
                try {
                    await remove()
                } catch (error) {
                    removeError = error
                }
            }
            await deliver()
            if (removeError) throw removeError
            expect(await db.select().from(tables.highlightJobs)).toEqual([])
            expect(containers.size).toBe(0)
            expect([...stored].filter((key) => key.includes(done.id) || key.includes(making.id))).toEqual([])
            expect((await ledger()).map((run) => [run.counted, run.reserved])).toEqual([[true, 0], [false, 0]])
            expect((await db.select().from(tables.mediaAnalysis)).length).toBe(what === "account" ? 3 : 0)
        })
    }

    test("a billing preflight lets an in-flight render finish, while confirmed deletion clears cached work.film", async () => {
        const preflight = await start()
        during = async (name, id) => {
            if (name === "stills" && id.startsWith("poster")) {
                during = null
                await db.update(tables.families).set({deletingAt: new Date(-Date.now())}).where(eq(tables.families.id, "fam"))
            }
        }
        await deliver()
        const done = await call("get", "owner", {id: preflight.id})
        expect(done.state).toBe("ready")
        expect(stored.has((await row(preflight.id)).filmKey!)).toBe(true)

        await db.update(tables.families).set({deletingAt: null}).where(eq(tables.families.id, "fam"))
        config.limit.films = 2
        calls = []
        const confirmed = await start()
        during = async (name, id) => {
            if (name === "stills" && id.startsWith("poster")) {
                during = null
                await db.update(tables.families).set({deletingAt: new Date(Date.now())}).where(eq(tables.families.id, "fam"))
            }
        }
        await stepHighlight(queue.shift()!)
        expect([...stored].filter((key) => key.includes(confirmed.id))).toEqual([])
        expect((await row(confirmed.id)).work).toBeNull()
        expect((await row(confirmed.id)).attempt).toBe(1)

        // If the retry runs after deletion clears, it re-renders instead of marking ready with a deleted file.
        await db.update(tables.families).set({deletingAt: null}).where(eq(tables.families.id, "fam"))
        await deliver()
        const retried = await call("get", "owner", {id: confirmed.id})
        expect(retried.state).toBe("ready")
        expect(stored.has((await row(confirmed.id)).filmKey!)).toBe(true)
        expect(calls.filter((item) => item.name === "render")).toHaveLength(2)
    })
})

test("monitoring shows counts and money, and nothing about a film", async () => {
    const stale = await finished()
    await db.update(tables.highlightJobs).set({state: "failed", error: "engine", updatedAt: new Date(Date.now() - 91 * 86_400_000)}).where(eq(tables.highlightJobs.id, stale.id))
    config.limit.films = 2
    await finished()
    await start("member")
    const seen = await call<AdminHighlights>("admin", "owner")
    expect(seen).toMatchObject({enabled: true, month: "2026-12", states: {ready: 1, queued: 1}, errors: {}, runs: {films: 3, edits: 0, withoutFilm: 0}, oldestSignOfLife: Date.now()})
    expect(seen.cost.reserved).toBe(0.5)
    expect(seen.cost.spent).toBeGreaterThan(0)
    expect(JSON.stringify(seen)).not.toMatch(/fam|album|Private/)
})

describe("review regression guards", () => {
    test("unsaved draft media is private to the requester on both endpoints; saved videos are family-visible", async () => {
        const film = await finished()
        const job = await row(film.id)
        expect(film.filmUrl).toBe(`/api/highlights/${film.id}/media/film?v=1`)
        expect(film.posterUrl).toBe(`/api/highlights/${film.id}/media/poster?v=1`)

        // Requester can stream draft film & poster with GET, HEAD and Range.
        await call("media", "owner", {id: film.id, kind: "film"}, undefined, {method: "GET", headers: {range: "bytes=0-99"}})
        await call("media", "owner", {id: film.id, kind: "film"}, undefined, {method: "HEAD"})
        await call("media", "owner", {id: film.id, kind: "poster"}, undefined, {method: "GET"})
        expect(streamed).toEqual([
            {key: job.filmKey!, method: "GET", range: "bytes=0-99"},
            {key: job.filmKey!, method: "HEAD", range: undefined},
            {key: job.posterKey!, method: "GET", range: undefined}
        ])

        // Another member of the same family and a stranger cannot access draft media via either route.
        expect(await code(call("media", "member", {id: film.id, kind: "film"}))).toBe(404)
        expect(await code(call("media", "member", {id: film.id, kind: "poster"}))).toBe(404)
        expect(await code(call("media", "stranger", {id: film.id, kind: "film"}))).toBe(404)
        expect(await code(call("media", "owner", {id: film.id, kind: "unknown"}))).toBe(404)
        expect(await code(call("publicMedia", "member", {key: job.filmKey!}))).toBe(404)
        expect(await code(call("publicMedia", "member", {key: job.posterKey!}))).toBe(404)
        expect(await code(call("publicMedia", "owner", {key: job.filmKey!}))).toBe(404)
        expect(await code(call("publicMedia", "member", {key: job.filmKey!.replace("/highlights/", "//highlights/")}))).toBe(404)

        // Regular family media continues to stream through /media/.
        streamed = []
        await call("publicMedia", "member", {key: "families/fam/videos/album-video"})
        expect(streamed).toEqual([{key: "families/fam/videos/album-video", method: "GET", range: undefined}])

        // Once saved, any family member can stream the video and its poster through /media/, while strangers cannot.
        const saved = await call<{id: string; objectKey: string; thumbnailKey: string | null}>("save", "owner", {id: film.id})
        streamed = []
        await call("publicMedia", "member", {key: saved.objectKey}, undefined, {method: "GET", headers: {range: "bytes=0-49"}})
        await call("publicMedia", "owner", {key: saved.thumbnailKey!})
        expect(streamed).toEqual([
            {key: saved.objectKey, method: "GET", range: "bytes=0-49"},
            {key: saved.thumbnailKey!, method: "GET", range: undefined}
        ])
        expect(await code(call("publicMedia", "stranger", {key: saved.objectKey}))).toBe(404)
    })

    test("consent withdrawal racing with startHighlight and editHighlight fails atomically", async () => {
        const originalBatch = db.batch.bind(db)
        let injectOnce = true
        const batchSpy = spyOn(db, "batch").mockImplementation((async (queries: any) => {
            if (injectOnce) {
                injectOnce = false
                await db.delete(tables.highlightConsents).where(eq(tables.highlightConsents.userId, "owner"))
            }
            return originalBatch(queries)
        }) as typeof db.batch)
        try {
            expect(await code(start("owner", "album"))).toBe("consent_required")
            expect(await db.select().from(tables.highlightJobs)).toEqual([])
            expect(await ledger()).toEqual([])

            await agree("owner")
            const film = await finished()
            injectOnce = true
            expect(await code(call("edit", "owner", {id: film.id}, {title: "Late"}))).toBe("consent_required")
            expect((await row(film.id)).state).toBe("ready")
            expect((await row(film.id)).run).toBe(1)
            expect(await ledger()).toHaveLength(1)
        } finally {
            batchSpy.mockRestore()
        }
    })

    test("transient R2 delete failures on discard and expiration are retried by sweepHighlights", async () => {
        // Discard with transient R2 failure keeps a hidden tombstone until the next sweep cleans it.
        const discarded = await finished()
        const discardedKey = (await row(discarded.id)).filmKey!
        delFailRemaining = 1
        await call("remove", "owner", {id: discarded.id})
        expect(await code(call("get", "owner", {id: discarded.id}))).toBe(404)
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).films).toEqual([])
        expect(stored.has(discardedKey)).toBe(true)
        expect(await row(discarded.id)).toMatchObject({albumId: null, requestedById: null, cleanupPending: true})
        await films.sweepHighlights()
        expect(stored.has(discardedKey)).toBe(false)
        expect(await row(discarded.id)).toBeUndefined()

        // Expiration with transient R2 failure keeps cleanupPending=true (and resists 90-day purge) until R2 recovers.
        config.limit.films = 2
        const expiring = await finished()
        const expiringKey = (await row(expiring.id)).filmKey!
        wait(31 * 86_400_000)
        delFailRemaining = 1
        expect((await films.sweepHighlights()).removed).toBe(1)
        expect(await row(expiring.id)).toMatchObject({state: "expired", cleanupPending: true})
        expect(stored.has(expiringKey)).toBe(true)

        // Even past 90 days, the job row is not purged while R2 cleanup is still pending.
        wait(95 * 86_400_000)
        delFailRemaining = 1
        await films.sweepHighlights()
        expect(await row(expiring.id)).toMatchObject({state: "expired", cleanupPending: true})
        expect(stored.has(expiringKey)).toBe(true)

        // Once R2 succeeds, the files are deleted and cleanupPending is cleared (then purged on next sweep).
        await films.sweepHighlights()
        expect(stored.has(expiringKey)).toBe(false)
        expect(await row(expiring.id)).toBeUndefined()
    })

    test("Step.ask skips Workers AI calls before invoking them when worst-case cost exceeds remaining film budget", async () => {
        config.budget.film = 0.05
        config.judge.model = "@cf/qwen/judge"
        config.judge.price = {input: 15, output: 15}
        config.title.price = {input: 20, output: 20}
        config.caption.model = "@cf/google/gemma-4-26b-a4b-it"
        config.caption.price = {input: 20, output: 20}
        await agree("owner")
        const film = await finished()
        expect(film.state).toBe("ready")
        // Plain album title fallback used; no AI model was ever invoked.
        expect(film.title).toBe("Private name")
        expect(calls.filter((item) => item.name === "judge" || item.name.startsWith("words:"))).toEqual([])
        const [run] = await ledger()
        expect(run!.cost).toBeLessThanOrEqual(50_000)
    })

    test("cancelled re-edit cleanup and overtaken recover cannot disrupt a newer run", async () => {
        config.limit.edits = 3
        const film = await finished()
        await call("edit", "owner", {id: film.id}, {title: "Edit 2"})
        // Step run 2 until its container is active and has files in run-2/.
        let run2Started = false
        during = async (name, id) => {
            if (name === "render" && !run2Started) {
                run2Started = true
                stored.add(`families/fam/highlights/${film.id}/run-2/temp.jpg`)
            }
        }
        // Claim queued -> enter -> start render-2 (keep running by returning running once).
        let renderPolls = 0
        answers = (op) => op === "render" && renderPolls++ < 10 ? {state: "running", progress: 0.2} : undefined
        await stepHighlight(queue.shift()!)
        expect(containers.has(`${film.id}:2`)).toBe(true)

        // While cancelHighlight is stopping run 2 (after DB already restored state='ready'), start run 3 and spin up its container + files.
        answers = () => undefined
        during = async (name, id) => {
            if (name === "stop" && id === `${film.id}:2`) {
                during = null
                await call("edit", "owner", {id: film.id}, {title: "Edit 3"})
                containers.add(`${film.id}:3`)
                stored.add(`families/fam/highlights/${film.id}/run-3/in-progress.mp4`)
            }
        }
        await call("cancel", "owner", {id: film.id})
        // Run 2's container and folder are gone, while run 3's container and files are untouched.
        expect(containers.has(`${film.id}:2`)).toBe(false)
        expect(containers.has(`${film.id}:3`)).toBe(true)
        expect(stored.has(`families/fam/highlights/${film.id}/run-2/temp.jpg`)).toBe(false)
        expect(stored.has(`families/fam/highlights/${film.id}/run-3/in-progress.mp4`)).toBe(true)
        await deliver()
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "ready", title: "Edit 3"})

        // Overtaken Step.recover() must not stop the active container when its tick is already stale.
        config.limit.films = 2
        const second = await start("owner", "second")
        const activeContainer = `${second.id}:1`
        let failedOnce = false
        answers = (op) => op === "analyze" && !failedOnce ? {state: "failed", error: "transient", cpuSeconds: 1} : undefined
        during = async (name) => {
            if (name === "analyze" && !failedOnce) {
                failedOnce = true
                // Another worker/sweep overtakes this tick while the old step is failing.
                await db.update(tables.highlightJobs).set({tick: 999}).where(eq(tables.highlightJobs.id, second.id))
            }
        }
        calls = []
        await stepHighlight(queue.shift()!)
        // recover() saw Overtaken on save() before calling stop, and settle() kept the active container alive.
        expect(calls.filter((item) => item.name === "stop")).toEqual([])
        expect(containers.has(activeContainer)).toBe(true)
    })

    test("concurrent startHighlight during album deletion leaves no orphaned active job and returns 404 once gone", async () => {
        // Case A: startHighlight runs right before DELETE /api/albums/:id executes its delete batch.
        const originalBatch = db.batch.bind(db)
        let raceOnce = true
        const spyA = spyOn(db, "batch").mockImplementation((async (queries: any) => {
            if (raceOnce) {
                raceOnce = false
                await start("owner", "album")
            }
            return originalBatch(queries)
        }) as typeof db.batch)
        try {
            await call("removeAlbum", "owner", {id: "album"})
        } finally {
            spyA.mockRestore()
        }
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
        expect(containers.size).toBe(0)
        expect(await ledger()).toMatchObject([{counted: false, reserved: 0}])

        // Case B: album is deleted right before startHighlight executes its batch -> clean 404, no 500, no usage row.
        let deleteOnce = true
        const spyB = spyOn(db, "batch").mockImplementation((async (queries: any) => {
            if (deleteOnce) {
                deleteOnce = false
                await db.delete(tables.albums).where(eq(tables.albums.id, "second"))
            }
            return originalBatch(queries)
        }) as typeof db.batch)
        try {
            expect(await code(start("owner", "second"))).toBe(404)
        } finally {
            spyB.mockRestore()
        }
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
        expect(await ledger()).toHaveLength(1)
    })

    test("deleting a saved highlight video removes its highlight job while preserving usage", async () => {
        const film = await finished()
        const saved = await call<{id: string}>("save", "owner", {id: film.id})
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).films).toHaveLength(1)
        await call("removeVideo", "owner", {id: saved.id})
        expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).films).toEqual([])
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
        // Quota stays consumed.
        expect(await code(start())).toBe("highlight_limit")
    })

    test("requestKey idempotency is scoped per album so reusing a key on another album succeeds", async () => {
        const first = await start("owner", "album", {requestKey: "same-key-1234"})
        const second = await start("owner", "second", {requestKey: "same-key-1234"})
        expect(second.id).not.toBe(first.id)
        expect((await start("owner", "album", {requestKey: "same-key-1234"})).id).toBe(first.id)
    })

    test("withdrawFromHighlights ignores already-finished jobs but propagates unexpected cancellation errors", async () => {
        const film = await start()
        const originalBatch = db.batch.bind(db)
        let failOnce = true
        const batchSpy = spyOn(db, "batch").mockImplementation((async (queries: any) => {
            if (failOnce) {
                failOnce = false
                throw new Error("D1 write failed")
            }
            return originalBatch(queries)
        }) as typeof db.batch)
        try {
            await expect(call("withdraw", "owner")).rejects.toThrow("D1 write failed")
            // Job is still active because cancellation failed before updating D1.
            expect((await row(film.id)).state).toBe("queued")
        } finally {
            batchSpy.mockRestore()
        }

        // If a running job finishes concurrently (409 highlight_not_running), withdraw succeeds cleanly.
        await agree("owner")
        const originalCancel = films.cancelHighlight
        await db.update(tables.highlightJobs).set({state: "ready"}).where(eq(tables.highlightJobs.id, film.id))
        expect(await code(originalCancel(await row(film.id)))).toBe("highlight_not_running")
        await expect(call("withdraw", "owner")).resolves.toBeUndefined()
    })

    test("discardHighlights paginates past 500 rows until all matching jobs are removed", async () => {
        const rows = Array.from({length: 505}, (_, index) => ({
            id: `bulk-${index}`, familyId: "fam", albumId: "album", requestedById: "owner",
            requestKey: `bulk-key-${index}`, state: "failed" as const, mood: "warm" as const, seconds: 60
        }))
        for (let i = 0; i < rows.length; i += 100) await db.insert(tables.highlightJobs).values(rows.slice(i, i + 100))
        const removed = await films.discardHighlights(eq(tables.highlightJobs.albumId, "album"))
        expect(removed).toBe(505)
        expect(await db.select().from(tables.highlightJobs)).toEqual([])
    })

    test("skipped count includes eligible album items beyond limit.items", async () => {
        await db.insert(tables.videos).values([
            {id: "album-extra-1", familyId: "fam", albumId: "album", title: "e1", objectKey: "families/fam/videos/album-extra-1", uploadedById: "owner", status: "ready", mediaType: "photo", width: 1920, height: 1080},
            {id: "album-extra-2", familyId: "fam", albumId: "album", title: "e2", objectKey: "families/fam/videos/album-extra-2", uploadedById: "owner", status: "ready", mediaType: "video", width: 1920, height: 1080},
            {id: "album-prev-hl", familyId: "fam", albumId: "album", title: "hl", objectKey: "families/fam/videos/album-prev-hl", uploadedById: "owner", status: "ready", mediaType: "video", source: "highlights", width: 1920, height: 1080}
        ])
        // 5 eligible items sorted by id: album-broken, album-extra-1 (sampled); album-extra-2, album-photo, album-video (3 unsampled).
        // Within sampled: album-broken is unreadable (1) -> total skipped = 3 + 1 = 4.
        config.limit.items = 2
        const done = await finished()
        expect(done.skipped).toBe(4)
    })

    test("watch.sources.highlights is localized in en and pt-BR", () => {
        expect(en.watch.sources.highlights).toBe("Highlights")
        expect(ptBR.watch.sources.highlights).toBe("Destaques")
    })
})

describe("music", () => {
    /** A constant-bitrate MP3 of silence: 128 kbps at 44.1 kHz is 417 bytes per 1152 samples. */
    const mp3 = (seconds: number) => {
        const frames = Math.round((seconds * 44100) / 1152)
        const bytes = new Uint8Array(frames * 417)
        for (let at = 0; at < bytes.length; at += 417) bytes.set([0xff, 0xfb, 0x90, 0x00], at)
        return bytes
    }
    const upload = (bytes: Uint8Array = mp3(20), {user = "owner", rights = "true", title = "Our song.mp3", size = bytes.length} = {}) =>
        routes.addMusic!({method: "POST", context: {userId: user, params: {}, query: {title, rights}, body: bytes, headers: {"content-length": String(size)}}} as unknown as H3Event) as Promise<MusicUploadDTO>
    const files = () => [...stored].filter((key) => key.includes("/music/"))
    const rows = () => db.select().from(tables.musicUploads)
    const rendered = () => calls.filter((item) => item.name === "render").at(-1)!.body.cut

    test("every built-in track has its file, and every file its track", async () => {
        const folder = `${import.meta.dir}/../../../highlights/music`
        const found = await Array.fromAsync(new Bun.Glob("*").scan(folder))
        expect(found.sort()).toEqual(HIGHLIGHT_TRACKS.map((track) => `${track.id}.mp3`).sort())
        for (const track of HIGHLIGHT_TRACKS) {
            const audio = readAudio(new Uint8Array(await Bun.file(`${folder}/${track.id}.mp3`).arrayBuffer()))
            expect(audio?.type).toBe("mp3")
            expect(Math.abs(audio!.seconds - track.seconds)).toBeLessThan(1)
        }
    })

    test("a film gets the chosen track, its own upload or none, and a re-edit can change it", async () => {
        const own = await upload()
        expect(own).toMatchObject({kind: "upload", title: "Our song", seconds: 20, sizeBytes: mp3(20).length})
        const film = await finished({music: {kind: "track", id: "yippee"}})
        expect(film.music).toEqual({kind: "track", id: "yippee"})
        expect(rendered().music).toBe("music/yippee.mp3")
        expect(calls.filter((item) => item.name === "start").at(-1)!.body.read).not.toContain(files()[0])

        config.limit.edits = 2
        await call("edit", "owner", {id: film.id}, {music: {kind: "upload", id: own.id}})
        await deliver()
        expect(rendered().music).toBe(files()[0])
        expect(calls.filter((item) => item.name === "render" || item.name === "start").findLast((item) => item.body.read?.includes(files()[0]!))).toBeDefined()
        await call("edit", "owner", {id: film.id}, {music: null})
        await deliver()
        expect(rendered().music).toBeNull()
        expect((await call("get", "owner", {id: film.id})).music).toBeNull()
    })

    test("music is checked by its content, and nothing refused is kept", async () => {
        config.music.megabytes = 1
        const cases: [string, Promise<unknown>][] = [
            ["music_unreadable", upload(new TextEncoder().encode("#EXTM3U\nhttp://example.com/song.mp3".repeat(100)))],
            ["music_unreadable", upload(new Uint8Array(0))],
            ["music_length", upload(mp3(10))],
            ["music_too_large", upload(mp3(20), {size: 2 * 1024 * 1024})]
        ]
        for (const [expected, attempt] of cases) expect(await code(attempt)).toBe(expected)
        // More than announced, no confirmation of the rights, no name.
        for (const attempt of [upload(mp3(20), {size: 1000}), upload(mp3(20), {rights: "false"}), upload(mp3(20), {title: ".mp3"})]) expect(await attempt.then(() => "ok", () => "refused")).toBe("refused")
        config.music.seconds.max = 30
        expect(await code(upload(mp3(40)))).toBe("music_length")
        expect(files()).toEqual([])
        expect(await rows()).toEqual([])
    })

    test("parallel uploads can't pass the limit", async () => {
        config.music.files = 2
        const results = await Promise.all([1, 2, 3, 4].map(() => code(upload())))
        expect(results.sort()).toEqual(["music_limit", "music_limit", "ok", "ok"])
        expect(files().length).toBe(2)
        expect((await rows()).length).toBe(2)
    })

    test("an upload that fails halfway is cleaned up, also when its file can't be deleted at first", async () => {
        putFails = true
        delFailRemaining = 1
        expect(await upload().then(() => "ok", () => "refused")).toBe("refused")
        expect((await rows()).map((item) => item.userId)).toEqual([null])
        expect(files().length).toBe(1)
        await films.sweepHighlights()
        expect(files()).toEqual([])
        expect(await rows()).toEqual([])
    })

    test("an upload finishing after its family was deleted leaves no file", async () => {
        const [family] = await db.select().from(tables.families).where(eq(tables.families.id, "fam"))
        duringPut = () => deleteFamily(family!, {keepAccounts: true})
        expect(await upload().then(() => "ok", () => "refused")).toBe("refused")
        expect(files()).toEqual([])
        expect(await rows()).toEqual([])
    })

    test("only its owner can hear, choose or delete an upload", async () => {
        const own = await upload()
        const key = files()[0]!
        for (const user of ["member", "stranger"]) {
            expect((await call<MusicResponse>("music", user)).uploads).toEqual([])
            expect(await code(call("playMusic", user, {kind: "upload", id: own.id}))).toBe(404)
            expect(await code(call("removeMusic", user, {kind: "upload", id: own.id}))).toBe(404)
        }
        expect(await code(start("member", "album", {music: {kind: "upload", id: own.id}}))).toBe("music_unavailable")
        expect(await code(call("publicMedia", "owner", {key}))).toBe(404)
        expect((await call<MusicResponse>("music", "owner")).uploads.map((item) => item.url)).toEqual([`/api/music/upload/${own.id}/file`])
        expect(await call<unknown>("playMusic", "owner", {kind: "upload", id: own.id})).toMatchObject({key})
        await call("removeMusic", "owner", {kind: "upload", id: own.id})
        expect(files()).toEqual([])
        expect(await rows()).toEqual([])
    })

    test("without cloud films the app's tracks stay available, but nothing can be uploaded", async () => {
        config.enabled = false
        const list = await call<MusicResponse>("music", "owner")
        expect(list.tracks.length).toBe(10)
        expect(list.upload.available).toBe(false)
        stored.add("music/yippee.mp3")
        expect(await call<unknown>("playMusic", "owner", {kind: "track", id: "yippee"})).toMatchObject({key: "music/yippee.mp3"})
        expect(await code(call("playMusic", "owner", {kind: "track", id: "../families/fam/secret"}))).toBe(404)
        expect(await code(call("removeMusic", "owner", {kind: "track", id: "yippee"}))).toBe(404)
        expect(await code(upload())).toBe("highlights_off")
    })

    test("music deleted while its film is being made is left out", async () => {
        const own = await upload()
        const film = await start("owner", "album", {music: {kind: "upload", id: own.id}})
        during = async (name) => {
            if (name !== "choose") return
            during = null
            await call("removeMusic", "owner", {kind: "upload", id: own.id})
        }
        await deliver()
        expect(await call("get", "owner", {id: film.id})).toMatchObject({state: "ready", music: null})
        expect(rendered().music).toBeNull()
    })

    test("music that can't be played ends the film at once, says so and gives the allowance back", async () => {
        answers = (op) => (op === "render" ? {state: "failed", error: "MediaError: unusable music", cpuSeconds: 1} : undefined)
        const film = await finished({music: {kind: "track", id: "yippee"}})
        expect(film).toMatchObject({state: "failed", error: "music"})
        expect(calls.filter((item) => item.name === "render").length).toBe(1)
        expect((await ledger())[0]).toMatchObject({counted: false, reserved: 0})
    })

    test("uploads go with the account, the family or its membership, also when storage fails at first", async () => {
        const user = async (id: string) => (await db.select().from(tables.users).where(eq(tables.users.id, id)))[0]!
        const family = async () => (await db.select().from(tables.families).where(eq(tables.families.id, "fam")))[0]!
        await upload(mp3(20), {user: "member"})
        const kept = await upload()
        delFailRemaining = 1
        await deleteOwnAccount(await user("member"), await family(), false)
        expect(files().length).toBe(2)
        await films.sweepHighlights()
        expect((await rows()).map((item) => item.id)).toEqual([kept.id])
        expect(files().length).toBe(1)
        await deleteFamily(await family(), {keepAccounts: true})
        expect(files()).toEqual([])
        expect(await rows()).toEqual([])
    })
})
