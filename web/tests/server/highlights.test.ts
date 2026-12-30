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
import * as films from "../../server/utils/highlights/films"
import {highlightSettings} from "../../server/utils/highlights/settings"
import {stepHighlight} from "../../server/utils/highlights/steps"
import type {AlbumHighlightsResponse, HighlightDTO} from "../../shared/types"
import type {AdminHighlights} from "../../shared/types/admin"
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
const mediaFolder = (film: string) => `families/${sqlite.query<{family_id: string}, [string]>("select family_id from highlight_jobs where id = ?").get(film)?.family_id}/highlights/${film}`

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
async function call<T = HighlightDTO>(route: string, userId: string, params: Record<string, string> = {}, body?: unknown): Promise<T> {
    return await routes[route]!({context: {userId, params, body}} as unknown as H3Event) as T
}
const code = (promise: Promise<unknown>) => promise.then(() => "ok", (error) => error.data?.code ?? error.statusCode)

const globals = globalThis as Record<string, any>
const stubs: Record<string, unknown> = {
    db, tables, createError, ensureFamilyWritable, familyActive, effectivePlan, ...films, ...budget, highlightSettings,
    defineEventHandler: (handler: Handler) => handler,
    now: () => new Date(), newId: () => crypto.randomUUID(),
    publicRuntimeConfig: () => ({highlights: config}),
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
    getRouterParam: (event: H3Event, name: string) => event.context.params![name],
    readValidatedBody: async (event: H3Event, parse: (body: unknown) => unknown) => parse(event.context.body),
    setResponseStatus: () => {}, sendNoContent: () => {}, getCookie: () => undefined, getRequestHeader: () => "pt-BR,pt;q=0.9",
    defaultFamilyName: (name: string) => `${name}'s Family`,
    mediaUrl: (key: string | null) => key && `signed:${key}`,
    mediaKeys: {familyPrefix: (id: string) => `families/${id}/`, highlight: (family: string, job: string) => `families/${family}/highlights/${job}`},
    getVideo: async (_family: string, _user: string, id: string) => (await db.select().from(tables.videos).where(eq(tables.videos.id, id)))[0],
    touchAlbum: async () => {}, deleteBlobs: async (keys: (string | null)[]) => keys.forEach((key) => stored.delete(key!)), cancelCreemSubscription: async () => {},
    blob: {
        list: async ({prefix}: {prefix: string}) => ({blobs: [...stored].filter((key) => key.startsWith(prefix)).map((pathname) => ({pathname}))}),
        del: async (keys: string | string[]) => [keys].flat().forEach((key) => stored.delete(key))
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
const agree = (user: string, ai = true) => call("agree", user, {}, {version: config.consent.version, ai})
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
        remove: await load("highlights/[id]/index.delete"), cancel: await load("highlights/[id]/cancel.post"), edit: await load("highlights/[id]/edit.post"), save: await load("highlights/[id]/save.post"),
        agree: await load("highlights/consent.put"), withdraw: await load("highlights/consent.delete"), removeAlbum: await load("albums/[id]/index.delete"), admin: await load("internal/admin/highlights.get")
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
        expect([...stored].filter((key) => key.includes("/highlights/")).sort()).toEqual([done.filmUrl!, done.posterUrl!].map((url) => url.replace("signed:", "")).sort())
        expect(containers.size).toBe(0)
        const [run] = await ledger()
        expect(run).toMatchObject({kind: "film", counted: true, reserved: 0})
        // Four operations of one processor second each, 1000 + 100 tokens, and next to no container time.
        expect(run!.cost).toBeGreaterThanOrEqual(4 * 20 + 130)
        // The container may read only what each operation needs, and write only in the film's folder.
        const access = calls.filter((item) => item.name === "start").map((item) => item.body)
        expect(access.every(({write}) => write === `families/fam/highlights/${film.id}`)).toBe(true)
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

describe("without AI", () => {
    test("no model is asked when the member didn't agree to it, or when all are off", async () => {
        config.judge.model = "judge-model"
        config.caption.model = "caption-model"
        await agree("owner", false)
        const plain = await finished()
        expect(plain).toMatchObject({state: "ready", title: "Private name", subtitle: "julho de 2024"})
        expect(ops()).toEqual(["analyze", "choose", "render", "stills"])

        await agree("member")
        for (const step of ["judge", "caption", "title"] as const) config[step].model = "off"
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

test("every AI step uses the model from the settings, and the user's own title is kept", async () => {
    Object.assign(config.judge, {model: "judge-model", limit: 40})
    config.caption.model = "caption-model"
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
            expect((await call<AlbumHighlightsResponse>("list", "owner", {id: "album"})).cloud).toEqual({available: false, needsPremium: false, filmsLeft: 0, consent: {version: "", given: false, ai: false}})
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
        expect(stored.has(film.filmUrl!.replace("signed:", ""))).toBe(true)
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
        expect(stored.has(done.filmUrl!.replace("signed:", ""))).toBe(true)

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
        expect(stored.has(retried.filmUrl!.replace("signed:", ""))).toBe(true)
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
