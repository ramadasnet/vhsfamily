import {and, asc, eq, inArray, ne, notInArray, sql} from "drizzle-orm"
import type {BatchItem} from "drizzle-orm/batch"
import {albums, highlightConsents, highlightJobs as jobs, highlightUsage as usage, mediaAnalysis, videos, type HighlightJob} from "../../db/schema"
import type {HighlightError} from "~~/shared/types"
import {ACTIVE_HIGHLIGHTS as ACTIVE, containerCost, highlightRunId, settleRun, spentOnFilm, spentThisMonth} from "./budget"
import {emailHighlightReady} from "./email"
import type {CutList, EngineMoment, HighlightMessage, HighlightService, ModelUsage, StoredMoment} from "./engine"
import {filmFacts, plainSubtitle} from "./facts"
import {deleteHighlightFiles, stopHighlight} from "./files"
import {highlightMusicKey} from "./music"
import {highlightSettings, modelCost, toMicros, type HighlightSettings} from "./settings"

/**
 * Makes a film step by step. The film's row in D1 holds everything; each queue message wakes it up for one step,
 * which asks the highlights service to do something or looks whether it is done, and sends the message for the next.
 * - Every message carries the film's `tick`. Claiming a step raises it, so a duplicate message does nothing, and a
 *   writer that was overtaken (cancelled, deleted, or given up by the sweep) can't change the film any more.
 * - A container can disappear at any moment: its operation is then done again in a new one, at most three times.
 * - Time is money: container time is counted at every step and the run stops before it costs more than a film may.
 */

/** Raise this when the engine measures differently: every item is then measured again for its next film. */
const ANALYSIS_VERSION = 1
const BATCH = 24
const MAX_ATTEMPTS = 3
const REREAD_MS = 60 * 60_000
/** An active film without a sign of life for this long has lost its message. Longer than any single step takes. */
export const HIGHLIGHT_STALL_MS = 4 * 60_000
/** A step waits this long for the container before it hands over to the next message. */
const PATIENCE_MS = 8_000
const POLL_SECONDS = 5
const WAIT_SECONDS = 15
/** Measuring may use this share of a film's budget; what isn't measured by then is left out. */
const LOOK_SHARE = 0.6
/** Moments kept of a batch: the best ones of long tapes, which have thousands. */
const BATCH_MOMENTS = 1500
/** Most moments sent to the engine at once (about 10 MB). */
const MAX_MOMENTS = 40_000
/** Conservative token bounds per Workers AI call, matching `highlights/src/models.ts` (768px stills, bounded max_tokens). */
const MODEL_PROMPT_TOKENS = 1000
const MODEL_STILL_TOKENS = 1500
const WORDS_MAX_OUTPUT_TOKENS = 1500
const JUDGE_MAX_OUTPUT_TOKENS = 200

/** What the engine says when trying again won't help (`highlights/engine`). */
const ENGINE_ERRORS: [string, HighlightError][] = [["no usable moment", "no_moments"], ["unusable music", "music"]]

/** Someone else moved the film on, or it is gone. */
class Overtaken extends Error {}
/** Trying again won't help. */
class Hopeless extends Error {
    constructor(public code: HighlightError) {
        super(code)
    }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const seconds = (from: Date | null) => (from ? Math.max(0, Date.now() - from.getTime()) / 1000 : 0)

/** Sends the film's next wake-up call. */
export async function wakeHighlight(job: Pick<HighlightJob, "id" | "familyId" | "tick" | "run">, delaySeconds = 0) {
    await workerBinding("HIGHLIGHT_STEPS").send({jobId: job.id, familyId: job.familyId, tick: job.tick, run: job.run}, {delaySeconds})
}

/** One step of a film. One that can't go on is retried, failed, or left to the sweep. */
export async function stepHighlight(message: HighlightMessage): Promise<void> {
    const service = optionalWorkerBinding("HIGHLIGHTS")
    const cfg = highlightSettings()
    // Nothing can be done now; the sweep wakes the film up once the service or the settings are back.
    if (!service || !cfg) return
    const [job] = await db.update(jobs).set({tick: sql`${jobs.tick} + 1`, updatedAt: now()})
        .where(and(eq(jobs.id, message.jobId), eq(jobs.tick, message.tick), inArray(jobs.state, [...ACTIVE]))).returning()
    if (!job) return settle(message)

    const step = new Step(job, service, cfg)
    let delay: number | null = 30
    try {
        delay = await step.go()
    } catch (error) {
        if (error instanceof Overtaken) return settle(message)
        delay = await step.recover(error).catch((again) => {
            if (!(again instanceof Overtaken)) console.error(`[highlights] ${job.id} could not record a failure: ${reason(again)}`)
            return again instanceof Overtaken ? null : 30
        })
        if (delay === null) await settle(message)
    }
    if (delay !== null) await wakeHighlight(job, delay)
}

/** After losing a film: when this run was cancelled, deleted or superseded, removes only what this run started or stored. */
async function settle({jobId, familyId, run}: HighlightMessage) {
    const [job] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1)
    if (job && (ACTIVE as readonly string[]).includes(job.state) && (run === undefined || job.run === run)) return
    const targetRun = run ?? job?.run
    if (targetRun !== undefined) {
        await stopHighlight(highlightRunId({id: jobId, run: targetRun}))
        await deleteHighlightFiles(familyId, jobId, job ? [job.filmKey, job.posterKey] : [], {run: targetRun}).catch(() => {})
    } else {
        await deleteHighlightFiles(familyId, jobId).catch(() => {})
    }
}

class Step {
    /** Micros spent on this film by its other runs, and by this one. */
    private before = 0
    private cost = 0

    constructor(private job: HighlightJob, private service: HighlightService, private cfg: HighlightSettings) {}

    private get containerId() {
        return highlightRunId(this.job)
    }

    private get folder() {
        return mediaKeys.highlightRun(this.job.familyId, this.job.id, this.job.run)
    }

    /** Works for a while and returns the seconds until the next step, or null when the film needs no more. */
    async go(): Promise<number | null> {
        const [spent] = await db.select({own: usage.cost, film: spentOnFilm(this.job.id)}).from(usage).where(eq(usage.id, highlightRunId(this.job))).limit(1)
        if (!spent) throw new Error("run without a booking")
        this.cost = spent.own
        this.before = Number(spent.film) - spent.own
        const until = Date.now() + 60_000
        for (;;) {
            const delay = await this.next()
            if (delay !== 0 || Date.now() > until) return delay
        }
    }

    private next() {
        switch (this.job.state) {
            case "queued": return this.enter()
            case "looking": return this.look()
            case "choosing": return this.choose()
            default: return this.render()
        }
    }

    /** Saves progress and money together, only while this step still owns the film. */
    private async save(patch: Partial<typeof jobs.$inferInsert>, {close, also = []}: {close?: "delivered" | "refunded"; also?: BatchItem<"sqlite">[]} = {}) {
        const mine = eq(jobs.tick, this.job.tick)
        const [, updated] = await db.batch([
            settleRun(this.job, this.cost, mine, close),
            db.update(jobs).set({...patch, updatedAt: now()}).where(and(eq(jobs.id, this.job.id), mine, inArray(jobs.state, [...ACTIVE]))).returning(),
            ...also
        ]) as unknown as [unknown, HighlightJob[]]
        if (!updated.length) throw new Overtaken()
        this.job = updated[0]!
    }

    /** Leaves the line when fewer than `limit.concurrent` films are being made, oldest first. */
    private async enter() {
        const mine = and(eq(jobs.id, this.job.id), eq(jobs.tick, this.job.tick), eq(jobs.state, "queued"))
        const [entered] = await db.update(jobs)
            .set({state: this.job.nextCut ? "rendering" : "looking", progress: 0, attempt: 0, step: null, work: null, updatedAt: now()})
            .where(and(mine, sql`(select count(*) from ${jobs} o where o.state in ('looking', 'choosing', 'rendering')
                or (o.state = 'queued' and (o.updated_at > ${Date.now() - HIGHLIGHT_STALL_MS}) and (o.created_at, o.id) < (${this.job.createdAt.getTime()}, ${this.job.id}))) < ${this.cfg.limit.concurrent}`))
            .returning()
        if (!entered) return WAIT_SECONDS
        this.job = entered
        this.log("started")
        return 0
    }

    // -- Container ------------------------------------------------------------------------------------------------

    /** Counts the container's time up to now. */
    private meter() {
        const {price} = this.cfg.container
        this.cost += toMicros(seconds(this.job.meteredAt) * price.second)
        return {meteredAt: now()}
    }

    /** What the film may have cost by now, assuming the running operation used every processor. */
    private worst() {
        return this.before + this.cost + containerCost(this.job, this.cfg)
    }

    /**
     * Runs one operation in the film's container, which may read only `read`. Returns its result, or null while it is
     * busy. Calling it again with the same id continues the same operation.
     */
    private async operate<T>(id: string, body: () => Promise<{read: string[]} & Record<string, unknown>>, limit: number, progress: (part: number) => number = () => this.job.progress): Promise<T | null> {
        const {container} = this.cfg
        if (this.job.step !== id) {
            const left = (limit - this.worst()) / 1_000_000 / (container.price.second + container.cores * container.price.cpu)
            if (left < 1) throw new Hopeless("budget")
            const {read, ...rest} = await body()
            // Counted from before the start, so a container started by a step that then crashes is paid for too.
            if (!this.job.meteredAt) await this.save({meteredAt: now()})
            await this.service.start(this.containerId, {read, write: this.folder, size: container.size, seconds: Math.ceil(left)})
            await this.service.run(this.containerId, id, rest)
            await this.save({step: id, stepStartedAt: now()})
        }
        const until = Date.now() + PATIENCE_MS
        for (;;) {
            const status = await this.service.status(this.containerId, id)
            if (status.state === "gone") throw new Error("container gone")
            if (status.state !== "running") {
                this.cost += toMicros(status.cpuSeconds * container.price.cpu)
                const metered = this.meter()
                if (status.state === "failed") {
                    await this.save({step: null, stepStartedAt: null, ...metered})
                    // Engine errors may carry ffmpeg output with storage keys, so never pass or log the raw text.
                    const known = ENGINE_ERRORS.find(([text]) => String(status.error).includes(text))
                    throw known ? new Hopeless(known[1]) : new Error("engine operation failed")
                }
                await this.save({step: null, stepStartedAt: null, attempt: 0, ...metered})
                return status.result as T
            }
            if (this.worst() >= limit) throw new Hopeless("budget")
            if (Date.now() > until) {
                await this.save({...this.meter(), progress: progress(status.progress)})
                return null
            }
            await sleep(1000)
        }
    }

    /** Accounts for container time and returns the cleared container fields; call `stopHighlight(this.containerId)` only after `this.save(...)` confirms ownership. */
    private finishContainer() {
        this.cost += containerCost(this.job, this.cfg)
        return {meteredAt: null, step: null, stepStartedAt: null}
    }

    // -- Steps ----------------------------------------------------------------------------------------------------

    private eligible() {
        return and(eq(videos.familyId, this.job.familyId), eq(videos.albumId, this.job.albumId!), eq(videos.status, "ready"), ne(videos.source, "highlights"))
    }

    /** The album's photos and videos, without films made here earlier. */
    private items() {
        return db.select({id: videos.id, key: videos.objectKey, kind: videos.mediaType, recordedAt: videos.recordedAt, version: mediaAnalysis.version,
            measuredAt: mediaAnalysis.createdAt, unreadable: sql<number | null>`${mediaAnalysis.moments} = '[]'`})
            .from(videos).leftJoin(mediaAnalysis, eq(mediaAnalysis.videoId, videos.id))
            .where(this.eligible())
            // Ids are random: when an album has too many items, or measuring all of them costs too much, this is a fair sample.
            .orderBy(asc(videos.id)).limit(this.cfg.limit.items)
    }

    /** Measures every item once. Scores are kept, so the next film of the album starts right away. */
    private async look() {
        const items = await this.items()
        // A file that couldn't be read gets another chance later: the reason may have been storage, not the file.
        const waiting = items.filter((item) => item.version !== ANALYSIS_VERSION || item.unreadable && Date.now() - item.measuredAt!.getTime() > REREAD_MS)
        const limit = toMicros(this.cfg.budget.film) * LOOK_SHARE
        const batch = this.job.work?.batch && this.job.step ? items.filter((item) => this.job.work!.batch!.includes(item.id)) : waiting.slice(0, BATCH)
        if (!waiting.length || this.job.work?.enough) {
            const [total] = await db.select({n: sql<number>`count(*)`}).from(videos).where(this.eligible())
            const unsampled = Math.max(0, Number(total!.n) - items.length)
            const skipped = unsampled + items.filter((item) => item.version !== ANALYSIS_VERSION || item.unreadable).length
            // Whatever is still being measured was deleted from the album.
            const hadStep = !!this.job.step
            const stopped = hadStep ? this.finishContainer() : {}
            await this.save({...stopped, state: "choosing", progress: 0.55, work: null, skipped})
            if (hadStep) await stopHighlight(this.containerId)
            return 0
        }
        if (!this.job.step) await this.save({work: {batch: batch.map((item) => item.id)}})
        const part = (done: number) => 0.55 * (items.length - waiting.length + done * batch.length) / items.length
        type Measured = {moments: (StoredMoment & {source: string})[]; shortlist: number[]}
        let result: Measured | null
        try {
            result = await this.operate<Measured>(this.job.step ?? `analyze-${batch[0]!.id}`, async () => ({
                read: batch.map((item) => item.key),
                op: "analyze",
                judgeLimit: BATCH_MOMENTS, files: batch.map((item) => ({key: item.key, kind: item.kind}))
            }), limit, part)
        } catch (error) {
            if (!(error instanceof Hopeless)) throw error
            if (waiting.length === items.length) throw error
            // Enough was measured to make a film of.
            await this.save({...this.finishContainer(), work: {enough: true}})
            await stopHighlight(this.containerId)
            return 0
        }
        if (!result) return POLL_SECONDS
        const best = new Set(result.shortlist)
        // An unreadable file gets no moments; any other keeps at least its first.
        const rows = batch.map((item) => ({id: item.id, moments: result.moments
            .filter((moment, index, all) => moment.source === item.key && (best.has(index) || all[index - 1]?.source !== item.key))
            .map(({start, duration, focus, metrics, hash}): StoredMoment => ({start, duration, focus, metrics, hash}))}))
        await this.save({progress: part(1), work: null}, {also: rows.map((row) => db.insert(mediaAnalysis)
            // The item may have been deleted meanwhile.
            .select(sql`select ${row.id}, ${ANALYSIS_VERSION}, ${JSON.stringify(row.moments)}, ${Date.now()} where exists (select 1 from ${videos} where id = ${row.id})`)
            .onConflictDoUpdate({target: mediaAnalysis.videoId, set: {version: sql`excluded.version`, moments: sql`excluded.moments`, createdAt: sql`excluded.created_at`}}))})
        return 0
    }

    private async moments(): Promise<EngineMoment[]> {
        const items = new Map((await this.items()).filter((item) => item.version === ANALYSIS_VERSION).map((item) => [item.id, item]))
        const ids = [...items.keys()]
        const picks = Map.groupBy(this.job.work?.picks ?? [], (pick) => pick.source)
        const all: EngineMoment[] = []
        for (let i = 0; i < ids.length; i += 100) {
            const rows = await db.select().from(mediaAnalysis).where(sql`${mediaAnalysis.videoId} in (select value from json_each(${JSON.stringify(ids.slice(i, i + 100))}))`)
            for (const row of rows) {
                const item = items.get(row.videoId)!
                for (const moment of row.moments) {
                    const pick = picks.get(item.key)?.find((pick) => isPick({source: item.key, start: moment.start}, pick))
                    const judged = pick?.keep === undefined ? {} : {keep: pick.keep, junk: pick.junk}
                    all.push({...moment, source: item.key, kind: item.kind, recorded_at: item.recordedAt?.getTime() ?? null, judged})
                }
            }
        }
        // Thins out evenly, so no part of a long tape is favoured.
        const step = Math.ceil(all.length / MAX_MOMENTS)
        return step > 1 ? all.filter((_, index) => index % step === 0) : all
    }

    /** Models may only see stills while the person who started the film still agrees to the current wording. */
    private async mayAskModels() {
        if (!this.job.ai || !this.job.requestedById) return false
        const [consent] = await db.select().from(highlightConsents).where(eq(highlightConsents.userId, this.job.requestedById)).limit(1)
        return !!consent?.ai && consent.version === this.cfg.consent.version
    }

    private modelEstimate(what: "title" | "caption" | "judge", stills: number) {
        const bound = what === "judge"
            ? {input: stills * (MODEL_PROMPT_TOKENS + MODEL_STILL_TOKENS), output: stills * JUDGE_MAX_OUTPUT_TOKENS}
            : {input: MODEL_PROMPT_TOKENS + stills * MODEL_STILL_TOKENS, output: WORDS_MAX_OUTPUT_TOKENS}
        return modelCost(bound, this.cfg[what].price)
    }

    /** Models only improve a film: whatever goes wrong with one, or when the film's budget won't cover it, the film is made without it. */
    private async ask<T extends {usage: ModelUsage}>(what: "title" | "caption" | "judge", stills: number, call: () => Promise<T | null>): Promise<T | null> {
        if (this.worst() + this.modelEstimate(what, stills) > toMicros(this.cfg.budget.film)) {
            console.warn(`[highlights] ${this.job.id} ${what} model skipped: film budget`)
            return null
        }
        const answer = await call().catch((error: unknown) => {
            console.warn(`[highlights] ${this.job.id} ${what} model failed: ${reason(error)}`)
            return null
        })
        if (answer) this.cost += modelCost(answer.usage, this.cfg[what].price)
        return answer
    }

    private stills(id: string, moments: {source: string; kind: string; start: number; duration: number}[]) {
        return this.operate<{keys: string[]}>(id, async () => ({
            read: [...new Set(moments.map((moment) => moment.source))], op: "stills", output: `${this.folder}/${id}`,
            moments: moments.map(({source, kind, start, duration}) => ({source, kind, start, duration}))
        }), toMicros(this.cfg.budget.film))
    }

    /** Lets the engine choose the best of `moments`, as a cut list. */
    private async pick(id: string, moments: EngineMoment[], options: Record<string, unknown>, limit: number) {
        type Chosen = Omit<CutList, "scenes" | "choice"> & {scenes: Omit<CutList["scenes"][number], "id" | "mediaId">[]}
        const result = await this.operate<{cut: Chosen}>(id, async () => ({read: [], op: "choose", title: "", moments, ...options}), limit)
        return result && result.cut
    }

    /** Picks the moments, then lets models judge them and write the title where that is switched on and agreed to. */
    private async choose() {
        const limit = toMicros(this.cfg.budget.film)
        const work = this.job.work ?? {}
        const {judge, title, caption} = this.cfg
        if (!this.job.nextCut) {
            if (judge.model && judge.weight > 0 && !work.judged && await this.mayAskModels()) {
                const moments = await this.moments()
                if (!work.picks) {
                    // A much longer film than asked for: its scenes are the best moments, without near-duplicates. An upbeat scene takes 2.3 s.
                    const long = await this.pick("shortlist", moments, {seconds: judge.limit * 2.3 + 2.5, mood: "upbeat"}, limit)
                    if (!long) return 1
                    await this.save({work: {picks: long.scenes.map(({source, start}) => ({source, start}))}})
                    return 0
                }
                const shown = work.picks.flatMap((pick) => moments.find((moment) => isPick(moment, pick)) ?? [])
                const stills = await this.stills("judge", shown)
                if (!stills) return POLL_SECONDS
                const answer = await this.ask("judge", stills.keys.length, () => this.service.judge({model: judge.model, stills: stills.keys}))
                await this.save({work: {judged: true, picks: shown.map((moment, index) => ({source: moment.source, start: moment.start, ...answer?.verdicts[index]}))}})
                return 0
            }
            const portrait = this.job.portrait
            const chosen = await this.pick("choose", await this.moments(), {seconds: this.job.seconds, mood: this.job.mood, portrait, judgeWeight: work.judged ? judge.weight : 0}, limit)
            if (!chosen) return 1
            const items = new Map((await this.items()).map((item) => [item.key, item]))
            const scenes = chosen.scenes.flatMap((scene, index) => items.has(scene.source) ? [{...scene, id: `s${index + 1}`, mediaId: items.get(scene.source)!.id}] : [])
            if (!scenes.length) throw new Hopeless("no_moments")
            const [album] = await db.select({name: albums.name}).from(albums).where(eq(albums.id, this.job.albumId!)).limit(1)
            const shown = scenes.map((scene) => items.get(scene.source)!)
            await this.save({progress: 0.6, work: null, nextCut: {
                ...chosen, scenes, choice: this.job.music, title: this.job.title ?? album?.name ?? "", subtitle: plainSubtitle(shown, this.job.locale)
            }})
            return 0
        }

        let cut = this.job.nextCut
        const wantsTitle = !!title.model && !this.job.title
        if ((wantsTitle || caption.model) && await this.mayAskModels()) {
            if (this.job.step !== "words") {
                const scenes = await this.presentScenes(cut)
                if (scenes.length !== cut.scenes.length) {
                    cut = {...cut, scenes}
                    await this.save({nextCut: cut})
                }
            }
            let stills: {keys: string[]} | null
            try {
                stills = await this.stills("words", cut.scenes.map((scene) => ({...scene, duration: scene.frames / 30})))
            } catch (error) {
                if (error instanceof Overtaken || error instanceof Hopeless || this.job.attempt + 1 < MAX_ATTEMPTS) throw error
                console.warn(`[highlights] ${this.job.id} words stills failed: ${reason(error)}`)
                const hadStep = !!this.job.step
                const stopped = hadStep ? this.finishContainer() : {}
                await this.save({...stopped, attempt: 0, state: "rendering", progress: 0.65, nextCut: cut})
                if (hadStep) await stopHighlight(this.containerId)
                return 0
            }
            if (!stills) return POLL_SECONDS
            const {facts, language} = await filmFacts(this.job, cut)
            if (wantsTitle) {
                const words = await this.ask("title", stills.keys.length, () => this.service.words({model: title.model, stills: stills.keys, want: "title", facts, language}))
                if (words?.title) Object.assign(cut, {title: words.title, subtitle: words.subtitle || cut.subtitle})
            }
            if (caption.model) {
                const words = await this.ask("caption", stills.keys.length, () => this.service.words({model: caption.model, stills: stills.keys, want: "captions", facts, language}))
                // A missing caption would shift the others to the wrong scene.
                if (words?.captions?.length === cut.scenes.length) cut.scenes.forEach((scene, index) => (scene.caption = words.captions![index]!))
            }
        }
        await this.save({state: "rendering", progress: 0.65, nextCut: cut})
        return 0
    }

    /** Leaves out moments whose photo or video was deleted since they were chosen. */
    private async presentScenes(cut: CutList) {
        const left = await db.select({id: videos.id}).from(videos).where(and(eq(videos.familyId, this.job.familyId), eq(videos.status, "ready"),
            sql`${videos.id} in (select value from json_each(${JSON.stringify(cut.scenes.map((scene) => scene.mediaId))}))`))
        const present = new Set(left.map((video) => video.id))
        const scenes = cut.scenes.filter((scene) => present.has(scene.mediaId))
        if (!scenes.length) throw new Hopeless("no_moments")
        return scenes
    }

    private async render() {
        const first = this.job.run === 1
        const begin = first ? 0.65 : 0
        const film = `${this.folder}/film.mp4`
        const id = `render-${this.job.run}`
        const result = this.job.work?.film ?? await this.operate<{video: number; bytes: number}>(id, async () => {
            const cut = this.job.nextCut!
            const scenes = await this.presentScenes(cut)
            // Music that was deleted since it was chosen is left out, and the film says so.
            const music = cut.choice && await highlightMusicKey(cut.choice, {userId: this.job.requestedById, familyId: this.job.familyId})
            await this.save({nextCut: {...cut, scenes, music, choice: music ? cut.choice : null}})
            return {read: [...new Set(scenes.map((scene) => scene.source)), ...(music ? [music] : [])], op: "render", cut: this.job.nextCut, output: film}
        }, toMicros(this.cfg.budget.film), (part) => begin + (1 - begin) * part)
        if (!result) return POLL_SECONDS
        if (!this.job.work?.film) await this.save({work: {film: {video: result.video, bytes: result.bytes}}})
        // The first second after the title card. A film without a poster is still a film.
        const still = await this.stills(`poster-${this.job.run}`, [{source: film, kind: "video", start: this.job.nextCut!.card / 30, duration: 2}]).catch((error: unknown) => {
            if (error instanceof Overtaken) throw error
            return {keys: []}
        })
        if (!still) return 1
        const poster = still.keys[0] ?? null

        // A family deletion that started before the film was stored won't see it. A billing preflight can roll back and has not listed objects yet.
        try {
            await ensureFamilyWritable(this.job.familyId, async () => {
                await this.save({work: null}).catch(() => {})
                await deleteHighlightFiles(this.job.familyId, this.job.id, [this.job.filmKey, this.job.posterKey], {run: this.job.run})
            }, {allowBillingPreflight: true})
        } catch (error) {
            if (this.job.work) await this.save({work: null})
            throw error
        }
        await this.save({
            ...this.finishContainer(), state: "ready", progress: 1, error: null, cut: this.job.nextCut, nextCut: null, work: null,
            filmKey: film, posterKey: poster, filmBytes: result.bytes, filmSeconds: result.video,
            expiresAt: new Date(Date.now() + this.cfg.draft.days * 86_400_000), cleanupPending: true
        }, {close: "delivered"})
        await stopHighlight(this.containerId)
        try {
            await deleteHighlightFiles(this.job.familyId, this.job.id, [film, poster], {maxRun: this.job.run})
            await db.update(jobs).set({cleanupPending: false}).where(and(eq(jobs.id, this.job.id), eq(jobs.run, this.job.run), eq(jobs.state, "ready")))
        } catch {
            console.warn(`[highlights] ${this.job.id} files left for the sweep`)
        }
        this.log("ready")
        await emailHighlightReady(this.job)
        await this.watchBudget()
        return null
    }

    // -- Failures -------------------------------------------------------------------------------------------------

    /** Starts over with a new container, or gives up. A re-edit that fails leaves the film as it was. */
    async recover(error: unknown): Promise<number | null> {
        const code = error instanceof Hopeless ? error.code : this.job.attempt + 1 >= MAX_ATTEMPTS ? "engine" : null
        console.warn(`[highlights] ${this.job.id} ${this.job.state} ${this.job.step ?? ""} attempt ${this.job.attempt + 1} failed: ${reason(error)}`)
        const stopped = this.finishContainer()
        if (!code) {
            await this.save({...stopped, attempt: this.job.attempt + 1})
            await stopHighlight(this.containerId)
            return 10 * this.job.attempt
        }
        const edit = this.job.run > 1
        await this.save({...stopped, state: edit ? "ready" : "failed", error: code, nextCut: null, work: null, progress: edit ? 1 : this.job.progress, cleanupPending: true}, {close: "refunded"})
        await stopHighlight(this.containerId)
        try {
            await deleteHighlightFiles(this.job.familyId, this.job.id, [this.job.filmKey, this.job.posterKey], {run: this.job.run})
            await db.update(jobs).set({cleanupPending: false}).where(and(eq(jobs.id, this.job.id), eq(jobs.run, this.job.run), notInArray(jobs.state, [...ACTIVE])))
        } catch {
            console.warn(`[highlights] ${this.job.id} files left for the sweep`)
        }
        this.log(`failed (${code})`)
        await this.watchBudget()
        return null
    }

    /** One line in the error log when this run took the month past 80% of the service's budget. */
    private async watchBudget() {
        const spent = await spentThisMonth().catch(() => 0)
        const alert = toMicros(this.cfg.budget.monthly) * 0.8
        if (spent >= alert && spent - this.cost < alert) console.error(`[highlights] 80% of this month's budget of $${this.cfg.budget.monthly} is used`)
    }

    private log(what: string) {
        console.info(`[highlights] ${this.job.id} run ${this.job.run} ${what}, ${Math.round(seconds(this.job.createdAt))} s after the request, $${(this.cost / 1_000_000).toFixed(4)}`)
    }
}

/** The engine rounds the start of a scene to milliseconds. */
const isPick = (moment: {source: string; start: number}, pick: {source: string; start: number}) => moment.source === pick.source && Math.abs(moment.start - pick.start) < 0.002

/** An error for the logs: engine messages can hold storage keys and file names, so anything like a path is cut out. */
function reason(error: unknown) {
    const text = error instanceof Error ? error.message : String(error)
    return text.replace(/\S*[/\\]\S*/g, "…").replace(/(['"]).*?\1/g, "…").replace(/\s+/g, " ").slice(0, 200)
}
