import {DurableObject, WorkerEntrypoint} from "cloudflare:workers"
import type {EngineStatus, HighlightService} from "../../web/server/utils/highlights/engine"
import type {GatewayProps} from "./gateway"
import {judgeStills, writeWords} from "./models"

export {StorageGateway} from "./gateway"

export interface Env {
    MEDIA: R2Bucket
    AI?: Ai
    FILM: DurableObjectNamespace<FilmContainer>
}

/** A container nobody asks about any more goes away by itself. */
const IDLE_MS = 3 * 60_000
const START_MS = 60_000

/** One film's container. The app names it after the film, so a film never has two. */
export class FilmContainer extends DurableObject<Env> {
    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env)
        // After a deploy this object starts anew while its container goes on.
        if (ctx.container?.running) ctx.blockConcurrencyWhile(() => this.guard())
    }

    private async guard() {
        const container = this.ctx.container!
        await container.setInactivityTimeout(IDLE_MS)
        // Observed only so that a crash isn't an unhandled error: the app notices that the container is gone.
        this.ctx.waitUntil(container.monitor().catch(() => {}))
    }

    /** Starts the container if needed, limits what it may read and write, and sets when it has to be gone. */
    async start({size, seconds, ...access}: GatewayProps & {size: string; seconds: number}): Promise<void> {
        const container = this.ctx.container!
        await this.ctx.storage.setAlarm(Date.now() + seconds * 1000)
        const {StorageGateway} = this.ctx.exports as unknown as {StorageGateway: (options: {props: GatewayProps}) => Fetcher}
        await container.interceptOutboundHttp("media.r2", StorageGateway({props: access}))
        if (!container.running) {
            container.start({image: container.images.base!, instance: size as "standard-4", enableInternet: false})
            await this.guard()
        }
        const until = Date.now() + START_MS
        while (Date.now() < until) {
            const health = await this.engine("/health").catch(() => null)
            await health?.body?.cancel()
            if (health?.ok) return
            await new Promise((resolve) => setTimeout(resolve, 250))
        }
        await this.stop()
        throw new Error("container did not start")
    }

    private engine(path: string, init?: RequestInit) {
        return this.ctx.container!.getTcpPort(8080).fetch(`http://engine${path}`, {...init, signal: AbortSignal.timeout(20_000)})
    }

    async run(id: string, body: Record<string, unknown>): Promise<void> {
        const response = await this.engine(`/jobs/${id}`, {method: "POST", body: JSON.stringify(body)})
        await response.body?.cancel()
        if (!response.ok) throw new Error(`engine refused an operation (${response.status})`)
    }

    async status(id: string): Promise<EngineStatus> {
        if (!this.ctx.container!.running) return {state: "gone"}
        const response = await this.engine(`/jobs/${id}`).catch(() => null)
        // A container that stopped answering is as good as gone, unless it is only busy: then `running` stays true.
        if (!response) return this.ctx.container!.running ? {state: "running", progress: 0} : {state: "gone"}
        if (response.status === 404) {
            await response.body?.cancel()
            return {state: "gone"}
        }
        if (!response.ok) {
            await response.body?.cancel()
            throw new Error(`engine status failed (${response.status})`)
        }
        return response.json<EngineStatus>()
    }

    async stop(): Promise<void> {
        if (this.ctx.container!.running) await this.ctx.container!.destroy()
        await this.ctx.storage.deleteAlarm()
        await this.ctx.storage.deleteAll()
    }

    /** The film used up its time: a last resort for when the app doesn't stop it. */
    override async alarm(): Promise<void> {
        console.warn("[highlights] a container ran out of time")
        await this.stop()
    }
}

/** What the app can ask for, over a service binding. This Worker has no public address. */
export default class Highlights extends WorkerEntrypoint<Env> implements HighlightService {
    private film(film: string) {
        return this.env.FILM.get(this.env.FILM.idFromName(film))
    }

    override fetch(): Response {
        return new Response("Not found", {status: 404})
    }

    async start(film: string, access: Parameters<HighlightService["start"]>[1]) {
        await this.film(film).start(access)
    }

    async run(film: string, id: string, body: Record<string, unknown>) {
        await this.film(film).run(id, body)
    }

    async status(film: string, id: string): Promise<EngineStatus> {
        return (await this.film(film).status(id)) as EngineStatus
    }

    async stop(film: string) {
        await this.film(film).stop()
    }

    words(request: Parameters<HighlightService["words"]>[0]) {
        return writeWords(this.env, request)
    }

    judge(request: Parameters<HighlightService["judge"]>[0]) {
        return judgeStills(this.env, request)
    }
}
